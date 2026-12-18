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

TIMEOUT = 40
# Intent → question kinds used by budget and composition. / Ý định → dạng câu hỏi dùng cho ngân sách và cách trình bày.
KINDS = {"list": "list", "count": "numeric", "compare": "compare", "summary": "summary",
         "time": "temporal", "person": "person", "locate": "locate", "fact": "detail",
         "yes_no": "detail", "explain": "detail"}
SCHEMA = {"type": "object", "additionalProperties": False, "required": ["intent", "meaning", "target", "context", "search", "answer"],
          "properties": {"intent": {"enum": sorted(KINDS)},
                         "meaning": {"type": "string", "maxLength": 200},
                         "target": {"type": "string", "maxLength": 120},
                         "context": {"type": "string", "maxLength": 120},
                         "search": {"type": "array", "items": {"type": "string", "maxLength": 80}, "maxItems": 3},
                         "answer": {"type": "string", "maxLength": 200}}}
SYSTEM = (
    "Bạn phân tích câu hỏi về tài liệu hành chính tiếng Việt, KHÔNG trả lời câu hỏi.\n"
    "intent: list (liệt kê các ý), count (hỏi số lượng), locate (hỏi nằm ở trang/mục/phần nào), compare, summary, "
    "time (khi nào, thời hạn), person (ai), yes_no (có/không), explain (vì sao, như thế nào), fact (một dữ kiện khác).\n"
    "Chú ý: 'ở trang nào', 'nằm ở đâu', 'thuộc mục nào' là locate dù câu có nhắc tới một danh sách.\n"
    "meaning: một câu nêu ý nghĩa câu hỏi, người hỏi thực sự muốn biết điều gì.\n"
    "target: đúng cụm nội dung cần tìm, chép nguyên chữ trong câu hỏi.\n"
    "context: tên tài liệu hoặc chủ đề giới hạn phạm vi (rỗng nếu không có).\n"
    "search: tối đa 3 cụm từ khóa có thể xuất hiện nguyên văn trong tài liệu.\n"
    "answer: một câu mô tả câu trả lời cần có dạng gì, ví dụ 'số trang chứa phần 5 nhóm quan điểm chỉ đạo'.\n"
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
            "temperature": 0, "max_tokens": 200, "stream": False, "cache_prompt": True, "json_schema": SCHEMA,
            "chat_template_kwargs": {"enable_thinking": False}}
    with llama_runtime.service(root, name, budget(complex_question(question))) as (client, url):
        response = client.post(url + "/v1/chat/completions", json=body, timeout=TIMEOUT)
    response.raise_for_status()
    return json.loads(response.json()["choices"][0]["message"].get("content") or "{}")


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
    intent["search"] = [s.strip() for s in intent.get("search") or [] if s.strip()]
    report("Hiểu câu hỏi", {"Ý định": intent["intent"], "Ý nghĩa": intent.get("meaning"), "Nội dung cần tìm": intent.get("target"),
                            "Phạm vi": intent.get("context"), "Từ khóa": intent["search"], "Dạng trả lời": intent.get("answer")})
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
    extra = [t for t in (intent.get("target"), *intent["search"]) if t and document_words(t) not in document_words(question)]
    return " ".join([question, *extra])


def form_rules(intent):
    """Extra prompt guidance for the answer form. / Chỉ dẫn thêm về dạng câu trả lời."""
    if not intent:
        return ""
    lines = [FORM.get(intent["intent"], ""), f"Ý nghĩa câu hỏi: {intent['meaning']}" if intent.get("meaning") else "",
             f"Yêu cầu của câu hỏi: {intent['answer']}" if intent.get("answer") else ""]
    return "\n".join(line for line in lines if line)
