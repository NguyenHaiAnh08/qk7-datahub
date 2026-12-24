"""Markers that open a listed point, one style per list level.
Các dấu mở đầu một ý liệt kê, mỗi kiểu ứng với một cấp danh sách."""
import re

# Ordered so the most specific style wins. / Xếp theo thứ tự để kiểu cụ thể nhất được chọn.
MARKERS = (
    ("ordinal", re.compile(r"^\s*(?:\w+\s+){0,3}th[ứu]\s+(?:nhất|hai|ba|tư|năm|sáu|bảy|tám|chín|mười)\b", re.I)),
    # "Một là, … Sáu là, …" / Kiểu đếm bằng lời.
    ("spoken", re.compile(r"^\s*(?:một|hai|ba|bốn|tư|năm|sáu|bảy|tám|chín|mười)\s+là\b", re.I)),
    ("paren", re.compile(r"^\s*\(\d{1,2}\)")),
    ("number", re.compile(r"^\s*\d{1,2}[.)]\s")),
    ("alpha", re.compile(r"^\s*[a-zđ][.)]\s", re.I)),
    ("dash", re.compile(r"^\s*[-–+•*]\s")),
)
TERMINAL = (".", ";", ":", "!", "?", "…")


def marker(raw):
    """Marker style of a line, or None. / Kiểu đánh dấu của dòng, hoặc None."""
    return next((name for name, pattern in MARKERS if pattern.match(raw)), None)


def split_marker(text):
    """(marker, rest) of a listed point; the marker is "" when there is none. / (dấu mở đầu, phần còn lại) của một ý; dấu rỗng khi không có."""
    found = next((match for _, pattern in MARKERS if (match := pattern.match(text))), None)
    end = found.end() if found else 0
    end += len(re.match(r"[\s,.:–-]*", text[end:]).group()) if found else 0
    return text[:end], text[end:]


def heading_like(raw):
    """A short title line without closing punctuation (e.g. "1. Về 5 nhóm quan điểm chỉ đạo").
    Dòng tiêu đề ngắn không có dấu kết câu (ví dụ "1. Về 5 nhóm quan điểm chỉ đạo")."""
    text = raw.strip()
    return bool(text) and len(text) <= 160 and not text.endswith(TERMINAL)
