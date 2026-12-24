"""Context check of OCR readings by the shared qwen3.5:4b Q4 server (experimental, off by default).
Kiểm tra bản đọc OCR theo ngữ cảnh bằng server qwen3.5:4b Q4 dùng chung (thử nghiệm, mặc định tắt).

This model reads text only, never the picture, so its answer proves nothing: it is attached to the card as a suggestion
and the card stays open for a person.
Model này chỉ đọc chữ, không nhìn ảnh, nên câu trả lời không chứng minh được gì: nó chỉ gắn vào thẻ như một gợi ý và
thẻ vẫn chờ người duyệt.
"""
import json
import re
import unicodedata


SYSTEM = ("Bạn là người soát lỗi nhận dạng chữ (OCR) cho văn bản hành chính tiếng Việt. "
          "Nhiệm vụ: trong các bản đọc của CÙNG MỘT dòng/khối, chọn bản đúng nguyên văn với tài liệu gốc "
          "(đúng chính tả, đủ dấu tiếng Việt, đúng chữ số, đúng viết hoa). Dựa vào ngữ cảnh trước và sau. "
          "Hãy viết lại dòng này đúng nguyên văn vào trường text (sửa lỗi dấu, chính tả do OCR nếu có). "
          "Chỉ đặt certain=true khi chắc chắn text không còn lỗi.")
SCHEMA = {"type": "object", "properties": {"text": {"type": "string"}, "certain": {"type": "boolean"}},
          "required": ["text", "certain"]}
# Plain prose only: odd symbols usually mean OCR debris. / Chỉ chữ thường; ký tự lạ thường là rác OCR.
PLAIN = re.compile(r"[\w\s,.;:()/%\"'“”‘’–+-]+")
MAX_CANDIDATES, MAX_TEXT, TIMEOUT = 5, 400, 180


def normal(text):
    """NFC with single spaces / Chuẩn NFC, gộp khoảng trắng."""
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", text or "")).strip()


def candidates(review):
    """Best reading per distinct text, highest score first / Bản đọc tốt nhất cho mỗi nội dung, điểm cao trước."""
    best = {}
    for reading in review.get("readings", []) + review.get("retry_readings", []):
        text = normal(reading.get("text"))
        if text and len(text) <= MAX_TEXT and reading.get("score", 0) >= best.get(text, {}).get("score", -1):
            best[text] = reading
    return dict(sorted(best.items(), key=lambda item: -item[1].get("score", 0))[:MAX_CANDIDATES])


def context(regions, owner, side):
    """Two neighbouring lines before (-1) or after (+1) / Hai dòng kề trước (-1) hoặc sau (+1)."""
    places = [i for i, region in enumerate(regions) if region.get("owner_id") == owner]
    if not places:
        return ""
    i = places[0] if side < 0 else places[-1]
    near = regions[max(0, i - 2):i] if side < 0 else regions[i + 1:i + 3]
    return " / ".join(normal(r.get("text"))[:160] for r in near if normal(r.get("text")))


def prompt(regions, review, texts):
    """User message for one card / Nội dung gửi model cho một thẻ."""
    owner = review.get("owner_id")
    return (f"Ngữ cảnh trước: {context(regions, owner, -1) or '(không có)'}\n"
            f"Ngữ cảnh sau: {context(regions, owner, 1) or '(không có)'}\n"
            "Các bản đọc:\n" + "\n".join(f"{i}. {text}" for i, text in enumerate(texts, 1)))


def decide(reply, texts):
    """Return the accepted text or None / Trả nội dung được chấp nhận, hoặc None.

    The model cannot see the image, so readings that disagree on digits stay
    with people; short picks (e.g. "TRƯỞNG" vs "TUQ. BỘ TRƯỞNG") are refused.
    Model không nhìn ảnh nên bản đọc lệch chữ số vẫn để người xác minh; bản
    ngắn bất thường so với bản khác bị từ chối.
    """
    reply = reply or {}
    text = normal(reply.get("text"))
    if not reply.get("certain") or text not in texts or not PLAIN.fullmatch(text):
        return None
    # A lone letter in brackets, e.g. "(Í)", is a stamp or seal misread. / Một chữ trong ngoặc như "(Í)" là con dấu đọc nhầm.
    if re.search(r"\(\w\)", text):
        return None
    if len({"".join(re.findall(r"\d", t)) for t in texts}) != 1:
        return None
    if len(text) < 4 or len(text) < .7 * max(len(t) for t in texts):
        return None
    return text


def ask_model(system, user):
    """One structured call to the shared verifier slot / Một lượt gọi có cấu trúc tới suất xác minh dùng chung."""
    from language_core.llm_client import request_model
    answer = request_model("/api/generate", {"model": "verifier", "system": system, "prompt": user, "format": SCHEMA,
                                             "options": {"temperature": 0, "num_predict": 300}}, timeout=TIMEOUT)
    return json.loads(answer["response"])


def review_page(regions, reviews, page, *, ask=ask_model, check=lambda: None):
    """Attach the reading the model prefers to pending cards; returns how many got a hint. Cards stay pending.
    Gắn bản đọc model thấy hợp lý vào thẻ chờ; trả về số thẻ có gợi ý. Thẻ vẫn chờ người duyệt."""
    from language_core.llm_client import ModelUnavailable
    checked = accepted = 0
    for review in reviews:
        if review.get("status") != "PENDING":
            continue
        members = [r for r in regions if r.get("owner_id") == review.get("owner_id")]
        # Tables need a valid cell grid, which text alone cannot prove. / Bảng cần lưới ô hợp lệ, chữ không chứng minh được.
        if not members or any(r.get("kind") == "table" for r in members):
            continue
        found = candidates(review)
        if not found:
            continue
        check()
        try:
            reply = ask(SYSTEM, prompt(regions, review, list(found)))
        except (ModelUnavailable, RuntimeError, ValueError, KeyError):
            # No model now: leave the rest to people. / Chưa có model: phần còn lại để người xác minh.
            break
        checked += 1
        text = decide(reply, list(found))
        if text:
            # The model never saw the image, so its pick is a hint for the person, not a decision.
            # Model không nhìn thấy ảnh nên lựa chọn chỉ là gợi ý cho người duyệt, không phải quyết định.
            review["machine_suggestion"] = {"text": text, "engine": found[text]["engine"], "by": "llm_context"}
            accepted += 1
    if checked:
        from ingestion_services.flow_metrics import report
        report("LLM source review", {"page": page, "checked": checked, "suggested": accepted})
    return accepted
