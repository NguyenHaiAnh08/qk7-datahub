"""Lists in a document: a lead-in ending with ':' (or a section heading) and the points that follow it.
Shared by answer verification and retries; reads the store's chunks only.
Danh sách trong tài liệu: câu dẫn kết thúc bằng ':' (hoặc tiêu đề mục) và các ý theo sau.
Dùng chung cho kiểm chứng câu trả lời và lượt hỏi lại; chỉ đọc bảng chunks của kho.

The first marker style met is the top level; lines with other markers or none belong to the point above them.
Kiểu đánh dấu gặp đầu tiên là cấp trên cùng; dòng có kiểu khác hoặc không dấu thuộc về ý phía trên.
"""
import re

from claim_support import TERMINAL, continues
from list_markers import heading_like, marker
from section_evidence import noise

POINT_LIMIT = 40   # Chunks read after a lead-in. / Số đoạn đọc sau câu dẫn.
# Words that take a quantity ("đạt", "là", "chiếm"): a line ending on one waits for its value on the next line.
# Từ đòi một lượng theo sau ("đạt", "là", "chiếm"): dòng kết thúc bằng từ này chờ giá trị ở dòng sau.
VALUE_WORDS = {"đạt", "là", "khoảng", "chiếm", "còn", "trên", "dưới", "bằng", "tăng", "giảm", "lên", "xuống", "mức",
               "thiểu", "đa", "nhất"}
VALUE_START = re.compile(r"\d[\d.,]*\s*%")


def joins(left, right):
    """Whether `right` finishes the sentence `left` leaves open: a lower-case run-on, or a figure ("10%") after a word
    that takes one ("đạt"). Never across a new marker, a table cell, a title or a finished sentence.
    `right` có viết tiếp câu `left` bỏ dở không: phần chữ thường nối tiếp, hoặc số liệu ("10%") sau từ đòi số liệu
    ("đạt"). Không bao giờ qua dấu mục mới, ô bảng, dòng tiêu đề hay câu đã kết thúc."""
    left, right = left.strip(), right.strip()
    if marker(right):
        return False
    if continues(left, right):
        return True
    words = left.split()
    return (bool(words) and bool(VALUE_START.match(right)) and "|" not in left + right
            and not left.endswith(TERMINAL) and words[-1] in VALUE_WORDS)


def following(kho, lead, lead_raw):
    """Content lines after a lead-in: its own section, else the next one without its heading.
    Các dòng nội dung sau câu dẫn: trong mục của nó, nếu không thì mục kế tiếp bỏ dòng tiêu đề."""
    rows = list(kho.db.execute(
        "SELECT id, raw, json_extract(evidence, '$.section_path') FROM chunks WHERE version="
        "(SELECT version FROM chunks WHERE id=?) AND id>? ORDER BY id LIMIT ?", (lead, lead, POINT_LIMIT)))
    path = kho.db.execute("SELECT json_extract(evidence, '$.section_path') FROM chunks WHERE id=?", (lead,)).fetchone()[0]
    own = [row for row in rows[:next((i for i, row in enumerate(rows) if row[2] != path), len(rows))] if not noise(row[1])]
    if own or not rows or not lead_raw.rstrip().endswith(":"):
        # A heading's points lie in its own section only. / Các ý của tiêu đề chỉ nằm trong mục của nó.
        return [(cid, raw) for cid, raw, _ in own]
    run = rows[:next((i for i, row in enumerate(rows) if row[2] != rows[0][2]), len(rows))]
    if heading_like(run[0][1]):
        run = run[1:]   # The new section's heading line. / Dòng tiêu đề của mục mới.
    return [(cid, raw) for cid, raw, _ in run if not noise(raw)]


def points(kho, lead, lead_raw, prompt):
    """Top-level points after a lead-in, each a list of (id, raw); only those whose opening reached the prompt.
    Các ý cấp trên cùng sau câu dẫn, mỗi ý là danh sách (id, raw); chỉ giữ ý có dòng mở đầu trong prompt."""
    lines = following(kho, lead, lead_raw)
    top = next((marker(raw) for _, raw in lines if marker(raw)), None)
    groups = []
    for cid, raw in lines:
        style = marker(raw)
        # A lower-case run-on may cross a page header; a figure joins only the very next line.
        # Phần chữ thường nối tiếp có thể vượt dòng đầu trang; số liệu chỉ nối với đúng dòng kế tiếp.
        left = groups[-1][-1] if groups else None
        if left and not style and (continues(left[1], raw) or cid == left[0] + 1 and joins(left[1], raw)):
            groups[-1].append((cid, raw))   # The rest of a sentence cut by a line break. / Phần còn lại của câu bị ngắt dòng.
        elif style == top:
            groups.append([(cid, raw)])
        elif groups and style and raw.rstrip().endswith(":"):
            break   # Another list starts. / Một danh sách khác bắt đầu.
        elif groups:
            groups[-1].append((cid, raw))
    return [group for group in groups if group[0][0] in prompt]


def leads(kho, prompt):
    """Prompt lines that announce a list: ending with ':' or a section's heading line.
    Các dòng trong prompt báo trước một danh sách: kết thúc bằng ':' hoặc là dòng tiêu đề của mục."""
    rows = list(kho.db.execute(
        "SELECT c.id, c.raw, json_extract(c.evidence, '$.section_path'), (SELECT json_extract(p.evidence, '$.section_path') "
        "FROM chunks p WHERE p.version=c.version AND p.id<c.id ORDER BY p.id DESC LIMIT 1) FROM chunks c "
        f"WHERE c.id IN ({','.join('?' * len(prompt))}) ORDER BY c.id", list(prompt)))
    return [(cid, raw) for cid, raw, path, before in rows
            if raw.rstrip().endswith(":") or (path not in (None, "[]") and path != before and heading_like(raw))]


def lists(kho, prompt_ids):
    """{lead-in id: ids of its points' lines in the prompt} for every lead-in in the prompt that ends with ':' and has
    points there; {} without a readable store. A point carries its lead-in's subject ("phải hướng đến ba yêu cầu:").
    {mã câu dẫn: mã các dòng thuộc ý của nó trong prompt} cho mọi câu dẫn trong prompt kết thúc bằng ':' và có ý ở đó;
    {} khi không đọc được kho. Một ý mang theo chủ đề của câu dẫn ("phải hướng đến ba yêu cầu:")."""
    prompt = set(prompt_ids)
    if not prompt or not hasattr(kho, "db"):
        return {}
    found, every = {}, leads(kho, prompt)
    for lead, raw in every:
        if not raw.rstrip().endswith(":"):
            continue
        groups = points(kho, lead, raw, prompt)
        top = marker(groups[0][0][1]) if groups else None
        # Another lead-in without this list's marker opens a new list: the points stop there. A point that is itself a
        # lead-in ("Thứ hai, gồm:") stays. / Câu dẫn khác không mang dấu của danh sách này mở danh sách mới: các ý dừng ở
        # đó. Ý vốn là câu dẫn ("Thứ hai, gồm:") vẫn giữ.
        stop = min((cid for cid, text in every if cid > lead and text.rstrip().endswith(":") and marker(text) != top),
                   default=None)
        ids = [cid for group in groups for cid, _ in group if cid in prompt and (stop is None or cid < stop)]
        if ids:
            found[lead] = ids
    return found
