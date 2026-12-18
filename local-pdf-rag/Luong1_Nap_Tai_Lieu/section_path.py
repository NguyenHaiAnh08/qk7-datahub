"""Carry explicit source headings across pages and resumed ingestion. / Giữ tiêu đề nguồn qua trang và khi tiếp tục lượt nạp."""
import re


def level(title):
    """Recognize common Vietnamese legal and numbered heading levels. / Nhận diện cấp tiêu đề pháp lý và đánh số tiếng Việt phổ biến."""
    for depth, prefix in enumerate((r"phần\b", r"chương\b", r"mục\b", r"tiểu mục\b", r"điều\b"), 1):
        if re.match(prefix, title, re.I):
            return depth
    if re.match(r"^[IVXLCDM]+[.)]\s", title):
        return 2
    numbered = re.match(r"^(\d+(?:\.\d+)*)[.)]?\s", title)
    return min(8, 3 + numbered[1].count(".")) if numbered else 1


def annotate(paragraphs, stack):
    """Advance the same hierarchy for both completed and newly indexed pages. / Cập nhật cùng hệ phân cấp cho trang cũ đã xong và trang mới lập chỉ mục."""
    for paragraph in paragraphs:
        title = (paragraph.get("heading") or "").strip()[:240]
        if title:
            depth = level(title)
            while stack and stack[-1][0] >= depth:
                stack.pop()
            stack.append((depth, title))
        paragraph["section_path"] = [text for _, text in stack]
