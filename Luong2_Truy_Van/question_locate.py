"""Questions asking where something is ("ở trang nào"): detected by rules, answered from the source rows.
Câu hỏi vị trí ("ở trang nào"): nhận dạng bằng luật, trả lời thẳng từ các hàng nguồn.

Rules work on diacritic-free words and describe forms of asking, never a specific topic.
Luật chạy trên chữ đã bỏ dấu và mô tả cách hỏi, không gắn với chủ đề cụ thể.
"""
import re

from query_helpers import document_words

# The question itself must ask for a place; quoting a page is not asking for one.
# Chính câu hỏi phải hỏi vị trí; nêu số trang không phải là hỏi vị trí.
LOCATE_CUE = re.compile(r"\b(?:o|tai|nam o|thuoc|nam trong) (?:trang|muc|phan|chuong|dieu|khoan) (?:nao|may|bao nhieu)\b"
                        r"|\btrang (?:nao|may|bao nhieu|so may)\b|\b(?:nam|duoc neu|xuat hien|duoc trinh bay) o dau\b")
# The same cue in the original text, cut away to leave the target. / Cùng dấu hiệu trên chữ gốc, cắt đi để còn cụm cần tìm.
CUE_TEXT = re.compile(r"\s*(?:được\s+(?:nêu|trình bày)\s+|xuất hiện\s+|nằm\s+(?:trong\s+)?)?(?:ở|tại|thuộc|trong)?\s*"
                      r"(?:(?:trang|mục|phần|chương|điều|khoản)\s+(?:nào|mấy|bao nhiêu|số mấy)|đâu)\s*", re.I)
SCOPE_LEAD = re.compile(r"^\s*(?:trong|theo|tại)\s+([^,]{3,120}),\s*", re.I)
SCOPE_TAIL = re.compile(r"\s+(?:trong|của|thuộc)\s+((?:chuyên đề|tài liệu|văn bản|kế hoạch|quyết định|nghị quyết|báo cáo|luật|quy định|chỉ thị|thông tư)\b.{2,120})$", re.I)
MIN_WORDS = 3  # Shortest fallback phrase. / Cụm dự phòng ngắn nhất.


def locate_intent(question):
    """Target and scope of a place question, or None. / Cụm cần tìm và phạm vi của câu hỏi vị trí, hoặc None."""
    if not LOCATE_CUE.search(document_words(question)):
        return None
    text = question.strip().rstrip("?.! ")
    context = ""
    lead = SCOPE_LEAD.match(text)
    if lead:
        context, text = lead[1], text[lead.end():]
    parts = CUE_TEXT.split(text, maxsplit=1)
    target = parts[0].strip(" ,;:")
    rest = parts[1].strip(" ,;:") if len(parts) > 1 else ""
    tail = SCOPE_TAIL.search(" " + rest) or SCOPE_TAIL.search(target)
    if tail:
        context = context or tail[1]
        target = target[:tail.start()].strip(" ,;:") if tail.string == target else target
    if len(document_words(target).split()) < 2:
        return None
    return {"intent": "locate", "target": target, "context": context, "search": [], "answer": ""}


def _phrases(intent):
    """Whole target, model keywords taken from it, then shorter and shorter openings.
    Cả cụm, từ khóa của model lấy từ cụm đó, rồi các đoạn mở đầu ngắn dần."""
    target = document_words(intent.get("target", ""))
    words = intent.get("target", "").split()
    found = [(target, intent.get("target", ""))]
    found += [(document_words(s), s) for s in intent.get("search", []) if len(s.split()) >= MIN_WORDS and document_words(s) in target]
    found += [(document_words(" ".join(words[:n])), " ".join(words[:n])) for n in range(len(words) - 1, MIN_WORDS - 1, -1)]
    return list(dict.fromkeys(found))


def locate_answer(kho, scope, intent):
    """Pages where the target appears, read straight from the source rows; None when not found verbatim.
    Trang chứa cụm cần tìm, đọc thẳng từ nguồn; None khi không thấy nguyên văn."""
    if not intent or intent.get("intent") != "locate" or not scope or not hasattr(kho, "lexical"):
        return None
    context = set(document_words(intent.get("context", "")).split())
    rows = kho.lexical(" ".join([intent.get("target", ""), *intent.get("search", [])]), scope, 40)
    found, shown = [], ""
    for words, shown in _phrases(intent):
        found = [row for row in rows if len(words.split()) >= 2 and words in document_words(row["raw"])]
        if found:
            break
    if not found:
        return None

    def rank(row):
        # Documents named by the scope win, then the first occurrence. / Tài liệu khớp phạm vi thắng, rồi lần xuất hiện đầu.
        doc = scope[row["version"]]
        named = len(context & set(document_words(f"{doc.get('name', '')} {doc.get('doc', '')} {row['raw']}").split()))
        return -named, row["version"], row["page"], row["id"]

    best = min(found, key=rank)
    # First match on each page of the chosen document. / Chỗ khớp đầu tiên ở mỗi trang của tài liệu đã chọn.
    pages = {}
    for row in sorted((r for r in found if r["version"] == best["version"]), key=lambda r: (r["page"], r["id"])):
        pages.setdefault(row["page"], row)
    doc = scope[best["version"]]
    name = doc.get("name") or doc.get("doc")
    text = f"Nội dung “{shown}” nằm ở trang {', '.join(str(p) for p in pages)} của tài liệu “{name}”."
    return text, {row["id"]: row for row in pages.values()}
