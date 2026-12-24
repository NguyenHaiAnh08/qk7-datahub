"""Classify a question's form to steer selection and prose; size the output by the answer material.
Phân loại dạng câu hỏi để điều chỉnh chọn câu và cách viết; định cỡ đầu ra theo chất liệu trả lời.

Rules work on diacritic-free words and describe forms of asking, never a specific topic.
Luật chạy trên chữ đã bỏ dấu và mô tả cách hỏi, không bao giờ gắn với một chủ đề cụ thể.
"""
import re

from query_helpers import document_words

# Ordered by priority: the first matching kind decides the budget.
# Xếp theo độ ưu tiên: dạng khớp đầu tiên quyết định ngân sách.
PATTERNS = (
    ("summary", r"\b(?:tom tat|tom luoc|tong quan|khai quat|noi dung chinh|y chinh|noi dung co ban)\b"),
    ("compare", r"\b(?:so sanh|doi chieu|khac nhau|giong nhau|khac biet|diem chung|so voi)\b"),
    ("numeric", r"\b(?:bao nhieu|so luong|may (?:nhom|noi dung|diem|muc|chuyen de|nhiem vu|giai phap|quan diem|khoan|dieu)|ty le|phan tram|chi tieu|muc tieu cu the|dat bao nhieu)\b|%"),
    ("temporal", r"\b(?:khi nao|bao gio|luc nao|thoi gian|thoi han|thoi diem|ngay nao|nam nao|thang nao|gio nao|may gio|den nam|giai doan|ky han|tu ngay|han chot)\b"),
    ("person", r"\b(?:ai|nguoi nao|dong chi nao|do ai|nguoi phu trach|chu tri|bao cao vien|trinh bay boi|ky boi|ky ten)\b"),
    ("table", r"\b(?:bang|danh sach|lich|chuong trinh|khung gio|thu tu|stt|phu trach|thanh phan)\b"),
    ("section", r"\b(?:muc [ivx\d]+|phan [ivx\d]+|dieu \d+|chuong [ivx\d]+|khoan \d+|quan diem thu|nhiem vu thu|giai phap thu|de muc|tai muc|tai phan)\b"),
    ("list", r"\b(?:nhung (?:gi|viec|noi dung|diem|nhiem vu|giai phap|yeu cau)|cac (?:nhiem vu|giai phap|noi dung|quan diem|muc tieu|yeu cau|diem|nhom|truong hop|hanh vi)|gom nhung|bao gom|liet ke|nhung ai|thanh phan tham (?:du|gia)|ke ten|nhom|nhiem vu|giai phap|quan diem)\b"
             # A plural subject asked with "là gì" expects several items. / Chủ ngữ số nhiều hỏi "là gì" cần nhiều ý.
             r"|^(?:nhung|cac) .*\bla (?:gi|nhung gi)\b"
             # "Sáu yêu cầu …", "3 nhóm …": a counted group. / Một nhóm có đếm số lượng.
             r"|^(?:hai|ba|bon|nam|sau|bay|tam|chin|muoi|\d{1,2}) (?:yeu cau|diem|noi dung|nhiem vu|giai phap|quan diem"
             r"|nhom|muc tieu|bien phap|van de|linh vuc|hanh vi|truong hop|dot pha|dinh huong)\b"),
)
STOP = set("la gi nao the cua ve va cac nhung trong co duoc khong bao nhieu nhu sao ra hay cho toi biet".split())

# Output follows the answer material: each source token answered yields its own sentence plus a verbatim quote.
# Đầu ra theo chất liệu trả lời: mỗi token nguồn được trả lời sinh ra câu viết lại và trích dẫn nguyên văn.
BASE_OUTPUT = 120        # Framing and JSON overhead. / Phần khung và cú pháp JSON.
# The model stops by itself; a floor below one sentence plus three whole quotes only cuts answers off.
# Model tự dừng khi xong; mức sàn thấp hơn một câu kèm ba trích dẫn trọn vẹn chỉ làm cụt câu trả lời.
MIN_OUTPUT = 900
PER_SOURCE_TOKEN = 2.0   # Rewritten text plus verbatim quote per material token. / Câu viết lại cộng trích nguyên văn cho mỗi token chất liệu.
PER_PART = 100           # Extra tokens per extra question part. / Token thêm cho mỗi vế hỏi thêm.
FALLBACK_ITEMS = 4       # Material when no item is marked. / Chất liệu khi không mục nào được đánh dấu.
# Kinds answered as several points. / Các dạng trả lời thành nhiều ý.
LISTING = {"summary", "list", "section", "compare"}
LONG_OUTPUT = 1200       # Highest normal ceiling; above it the cap is lifted. / Trần thường cao nhất; vượt ngưỡng thì bỏ trần.
FULL_CONTEXT = 8192      # Shared server context, used when the cap is lifted. / Ngữ cảnh server dùng chung, dùng khi bỏ trần.
LONG_CONTEXT = 6144      # Context that leaves room for evidence beside a long answer. / Ngữ cảnh đủ chỗ cho bằng chứng khi trả lời dài.


def classify(question):
    """Kinds in priority order; detail or vague when nothing matches. / Các dạng theo ưu tiên; detail hoặc vague khi không khớp."""
    words = document_words(question)
    kinds = tuple(kind for kind, pattern in PATTERNS if re.search(pattern, words))
    if kinds:
        return kinds
    # Very few content words means the question is underspecified. / Quá ít từ nội dung nghĩa là câu hỏi chưa rõ.
    content = [w for w in words.split() if w not in STOP]
    return ("vague",) if len(content) <= 2 else ("detail",)


def adapt_budget(policy, items, parts, count_tokens, listing=False):
    """Policy with output sized by the answer material (items marked focus) and parts; long answers get a larger context.
    Chính sách với đầu ra theo chất liệu trả lời (các mục focus) và số vế; câu trả lời dài được ngữ cảnh lớn hơn."""
    from dataclasses import fields, replace

    # A listing answer covers every evidence item, not only the marked ones. / Câu trả lời liệt kê phủ mọi đoạn bằng chứng, không chỉ đoạn được đánh dấu.
    material = list(items) if listing else [item for item in items if item.get("focus")] or list(items)[:FALLBACK_ITEMS]
    tokens = sum(count_tokens(str(item.get("text", ""))) for item in material)
    output = round(BASE_OUTPUT + PER_SOURCE_TOKEN * tokens) + PER_PART * max(0, parts - 1)
    if output > LONG_OUTPUT and "unlimited" in {f.name for f in fields(policy)}:
        # Material too long for the ceiling: lift it so the whole answer is written; keep half the context for evidence.
        # Chất liệu vượt trần: bỏ trần để viết hết câu trả lời; giữ nửa ngữ cảnh cho bằng chứng.
        return replace(policy, output=min(output, FULL_CONTEXT // 2), context=FULL_CONTEXT, unlimited=True)
    output = max(MIN_OUTPUT, min(LONG_OUTPUT, output))
    context = max(policy.context, LONG_CONTEXT) if output > 700 else policy.context
    return replace(policy, output=output, context=context)
