"""Dev option: the LLM reads the question first (kind, meaning, what to find) before retrieval.
Tùy chọn Dev: LLM đọc câu hỏi trước (thể loại, ý nghĩa, nội dung cần tìm) rồi mới truy xuất.

The model never answers here; it only plans. A failed or slow call falls back to the rule-based flow.
Model không trả lời ở bước này, chỉ lập kế hoạch. Gọi lỗi hoặc quá chậm thì quay về luồng theo luật.
"""
import json
import os

from ingestion_services.flow_metrics import report, stage
from query_helpers import document_words
from question_locate import LOCATE_CUE

# The reading JSON is longer than a bare intent; slow CPUs need the room. / JSON phân tích dài hơn ý định đơn thuần; CPU chậm cần thêm thời gian.
TIMEOUT = 75
# Intent → question kinds used by budget and composition. / Ý định → dạng câu hỏi dùng cho ngân sách và cách trình bày.
KINDS = {"list": "list", "count": "numeric", "compare": "compare", "summary": "summary",
         "time": "temporal", "person": "person", "locate": "locate", "fact": "detail",
         "yes_no": "detail", "explain": "detail"}
WORDS = {"type": "array", "items": {"type": "string", "maxLength": 60}, "maxItems": 5}
SCHEMA = {"type": "object", "additionalProperties": False,
          "required": ["wants", "meaning", "document", "section", "target", "context", "search", "expected", "related",
                       "intent", "answer", "verbatim"],
          "properties": {"wants": {"type": "string", "maxLength": 160},
                         "meaning": {"type": "string", "maxLength": 200},
                         "document": {"type": "string", "maxLength": 100},
                         "section": {"type": "string", "maxLength": 100},
                         "target": {"type": "string", "maxLength": 120},
                         "context": {"type": "string", "maxLength": 120},
                         "search": WORDS, "expected": WORDS, "related": WORDS,
                         "intent": {"enum": sorted(KINDS)},
                         "answer": {"type": "string", "maxLength": 200},
                         "verbatim": {"type": "boolean"}}}
SYSTEM = (
    "Bạn đọc câu hỏi về văn bản hành chính tiếng Việt để lập kế hoạch tìm kiếm, KHÔNG trả lời câu hỏi.\n"
    "Đọc kỹ câu hỏi rồi điền:\n"
    "wants: người hỏi thực sự muốn biết điều gì (một câu).\n"
    "meaning: diễn giải ý nghĩa câu hỏi bằng lời của bạn, nêu rõ đối tượng, sự việc, phạm vi.\n"
    "document: loại hoặc tên tài liệu có thể chứa câu trả lời (kế hoạch, nghị định, thông báo, quyết định...).\n"
    "section: phần của tài liệu có thể chứa câu trả lời, ví dụ 'Thành phần tham dự', 'Điều 2. Đối tượng áp dụng'.\n"
    "target: đúng cụm nội dung cần tìm, chép nguyên chữ trong câu hỏi.\n"
    "context: tên tài liệu hoặc chủ đề giới hạn phạm vi (rỗng nếu không có).\n"
    "search: từ khóa lấy từ câu hỏi.\n"
    "expected: từ khóa dự kiến xuất hiện trong câu trả lời.\n"
    "related: từ đồng nghĩa hoặc cách gọi khác thường dùng trong văn bản hành chính.\n"
    "intent: chọn MỘT thể loại: list (liệt kê các ý, các thành phần), count (hỏi số lượng), "
    "locate (hỏi nằm ở trang/mục/phần nào), compare (so sánh), summary (tóm tắt), time (khi nào, thời hạn), "
    "person (ai, một người hoặc đơn vị), yes_no (có/không), explain (vì sao, như thế nào), fact (một dữ kiện khác).\n"
    "Chú ý: 'ở trang nào', 'nằm ở đâu', 'thuộc mục nào' là locate dù câu có nhắc tới một danh sách; "
    "'gồm những ai', 'những ai' là list.\n"
    "answer: một câu mô tả câu trả lời cần có dạng gì, ví dụ 'danh sách các thành phần tham dự hội thi'.\n"
    "verbatim: true chỉ khi người hỏi yêu cầu trích nguyên văn.\n"
    "Trả về JSON.")
# Prompt lines telling the answerer what form to give. / Dòng chỉ dẫn cho bước sinh về dạng câu trả lời.
FORM = {"locate": "Câu hỏi hỏi VỊ TRÍ: chỉ nêu tài liệu và trang nơi nội dung xuất hiện, không liệt kê nội dung.",
        "count": "Câu hỏi hỏi SỐ LƯỢNG: nêu con số trước, chỉ kể tên các ý khi cần để chứng minh.",
        "yes_no": "Câu hỏi CÓ/KHÔNG: trả lời có hoặc không trước, rồi dẫn căn cứ."}


def enabled(kho):
    """Off unless chosen in Dev mode; env RAG_QUESTION_INTENT overrides. / Tắt trừ khi chọn trong Dev mode; biến môi trường ghi đè."""
    flag = os.getenv("RAG_QUESTION_INTENT")
    return flag == "1" if flag in ("0", "1") else bool(getattr(kho, "question_intent", False))


def _ask(question, root, name):
    """One structured call through the answer's own runtime, so both use one server.
    Một lượt gọi có cấu trúc qua đúng runtime của bước trả lời, để cả hai dùng chung một server."""
    from model_services import llama_runtime
    from runtime_support.rag_policy import budget, complex_question

    body = {"messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": question}],
            "temperature": 0, "max_tokens": 420, "stream": False, "cache_prompt": True, "json_schema": SCHEMA,
            "chat_template_kwargs": {"enable_thinking": False}}
    from model_services import generation_usage
    # Its tokens count in the turn's metrics. / Số token của lần gọi này tính vào số đo lượt.
    with llama_runtime.service(root, name, budget(complex_question(question))) as (client, url), \
            generation_usage.call(name) as usage:
        response = client.post(url + "/v1/chat/completions", json=body, timeout=TIMEOUT)
        response.raise_for_status()
        reply = usage.see(response.json())
    return json.loads(reply["choices"][0]["message"].get("content") or "{}")


def understand(question, kho, root=None, name="auto", ask=None):
    """The model's reading of the question, or None. / Cách model hiểu câu hỏi, hoặc None."""
    if not kho or not enabled(kho):
        return None
    with stage("LLM đọc câu hỏi"):
        try:
            intent = ask(question) if ask else _ask(question, root, name)
        except Exception as exc:  # Never block answering / Không bao giờ chặn việc trả lời
            report("Hiểu câu hỏi", {"Lỗi": str(exc)[:200]})
            return None
    if intent.get("intent") not in KINDS:
        return None
    if intent["intent"] == "locate" and not LOCATE_CUE.search(document_words(question)):
        intent["intent"] = "fact"
    for key in ("search", "expected", "related"):
        intent[key] = [s.strip() for s in intent.get(key) or [] if s.strip()]
    report("Hiểu câu hỏi", {"Muốn biết": intent.get("wants"), "Ý nghĩa": intent.get("meaning"), "Tài liệu": intent.get("document"),
                            "Phần": intent.get("section"), "Nội dung cần tìm": intent.get("target"), "Phạm vi": intent.get("context"),
                            "Từ khóa câu hỏi": intent["search"], "Từ khóa trả lời": intent["expected"],
                            "Từ khóa liên quan": intent["related"], "Thể loại": intent["intent"],
                            "Dạng trả lời": intent.get("answer"), "Trích nguyên văn": bool(intent.get("verbatim"))})
    return intent


def kinds_for(intent, kinds):
    """Rule kinds, led by the model's intent; locate and yes/no replace them. / Dạng theo luật, ý định của model đứng đầu; locate và có/không thay thế hẳn."""
    if not intent:
        return kinds
    kind = KINDS[intent["intent"]]
    if intent["intent"] in ("locate", "yes_no"):
        return (kind,)
    return (kind, *(k for k in kinds if k != kind)) if kind != "detail" else kinds


def search_text(question, intent):
    """Question widened with the target and keywords. / Câu hỏi mở rộng bằng nội dung cần tìm và từ khóa."""
    if not intent:
        return question
    # Question words first: lexical search keeps the first 50 words. / Từ của câu hỏi đứng trước: tìm từ khóa giữ 50 từ đầu.
    words, extra = document_words(question), []
    for term in (intent.get("target"), intent.get("section"), *intent.get("search", []), *intent.get("expected", []),
                 *intent.get("related", [])):
        folded = document_words(term or "")
        if folded and folded not in words:
            words += " " + folded
            extra.append(term)
    return " ".join([question, *extra])


def form_rules(intent):
    """Extra prompt guidance for the answer form. / Chỉ dẫn thêm về dạng câu trả lời."""
    if not intent:
        return ""
    lines = [FORM.get(intent["intent"], ""), f"Người hỏi muốn biết: {intent['wants']}" if intent.get("wants") else "",
             f"Ý nghĩa câu hỏi: {intent['meaning']}" if intent.get("meaning") else "",
             f"Yêu cầu của câu hỏi: {intent['answer']}" if intent.get("answer") else "",
             "Người hỏi yêu cầu trích nguyên văn: chép đúng chữ của nguồn." if intent.get("verbatim") else ""]
    return "\n".join(line for line in lines if line)
