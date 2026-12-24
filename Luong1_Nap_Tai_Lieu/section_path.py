"""Carry explicit source headings across pages and resumed ingestion. / Giữ tiêu đề nguồn qua trang và khi tiếp tục lượt nạp."""
import re
from .source_fusion import stable_id

LEVELS = (r"phụ lục", r"phần", r"chương", r"mục", r"tiểu mục", r"điều")
DOTTED_ITEM = re.compile(r'^\(\d+\)\.(?!\d)')
ORDINAL = r"(?:nội dung\s+)?thứ\s+(?:nhất|hai|ba|tư|năm|sáu|bảy|tám|chín|mười(?:\s+\w+)?|[ivxlcdm]+|\d+)\b"
MARK = re.compile(
    rf"^(?:\(\d+\)|quan điểm\s+{ORDINAL})(?=\s|[.:,–-]|$)|"
    rf"^(?:(?:{'|'.join(LEVELS)}|khoản|điểm)\s+(?:thứ\s+)?(?:\d+\w*|[ivxlcdm]+|[a-zđ]|nhất|hai|ba|tư|năm)\b[.:]?|"
    rf"phụ lục$|{ORDINAL}[.,:]?|[ivxlcdm]+[.)]|[a-zđ][.)]|\d+(?:\.\d+)*[.)]|\d+(?:\.\d+)+)(?=\s|$)", re.I)


def level(title):
    """Recognize common Vietnamese legal and numbered heading levels. / Nhận diện cấp tiêu đề pháp lý và đánh số tiếng Việt phổ biến."""
    for depth, prefix in enumerate(LEVELS):
        if re.match(prefix+r"\b", title, re.I):
            return depth*10
    if re.match(r"^[IVXLCDM]+[.)](?:\s|$)", title) or re.match(r"nội dung thứ\b",title,re.I):
        return 55
    if re.match(r"^[A-ZĐ][.)]",title): return 51
    numbered = re.match(r"^(\d+(?:\.\d+)*)", title)
    if numbered: return 60 + numbered[1].count(".")
    if re.match(r"khoản\b",title,re.I): return 60
    if re.match(r"(?:điểm\b|[a-zđ][.)])",title): return 75
    if re.match(r'^\(\d+\)',title): return 65
    if re.match(r'^quan điểm\s+'+ORDINAL,title,re.I): return 70
    if re.match(ORDINAL,title,re.I): return 80
    if re.match(r"về\b",title,re.I): return 85
    return 52


def annotate(paragraphs, stack):
    """Advance the same hierarchy for both completed and newly indexed pages. / Cập nhật cùng hệ phân cấp cho trang cũ đã xong và trang mới lập chỉ mục."""
    for paragraph in paragraphs:
        if paragraph.get("kind")=="heading" and paragraph.get("corrections"):
            paragraph["heading"]=paragraph["text"]
        title = (paragraph.get("heading") or "").strip()
        if paragraph.get("block_role") in ("signature","signature_name","recipients","document_title"):
            stack.clear()
        if title:
            depth = level(title)
            while stack and stack[-1][0] >= depth:
                stack.pop()
            stack.append((depth, title, paragraph.get("id") or stable_id(title)))
        paragraph["section_path"] = [item[1] for item in stack]
        paragraph["section_id"] = stack[-1][2] if stack else None
        paragraph["parent_section_id"] = stack[-2][2] if len(stack)>1 else None
