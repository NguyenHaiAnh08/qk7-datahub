"""Quote the relevant points of a table row too long for the evidence budget, instead of dropping the whole row.
Trích các ý liên quan của hàng bảng dài quá ngân sách bằng chứng, thay vì bỏ cả hàng.

The excerpt is one unbroken stretch of the stored text, so the chunk ID and every quote stay checkable; the other cells of
the row are repeated as a label that says which row the points belong to.
Phần trích là một dải liền của chữ đã lưu nên ID đoạn và mọi trích dẫn vẫn kiểm tra được; các ô khác của hàng được nhắc lại
trong nhãn để biết các ý thuộc hàng nào.
"""
import re

from query_helpers import content_terms, document_words
from table_relations import region

EXCERPT_BYTES = 1500  # About 500 budget units; `_pack` counts UTF-8 bytes / 3. / Khoảng 500 đơn vị ngân sách; `_pack` tính byte UTF-8 / 3.
KEY_CHARS = 80        # Shown of each other cell. / Số ký tự hiện của mỗi ô khác.
# A point starts at a list mark or after a finished clause. / Một ý bắt đầu ở dấu liệt kê hoặc sau một mệnh đề đã hết.
POINT = re.compile(r"(?<=[.;:!?])\s+|\n+|\s+(?=(?:[-–+•]|\d{1,2}[.)]|[a-zđ]\))\s)")


def _points(raw, start, end):
    """Spans of the points between two offsets. / Vị trí các ý giữa hai mốc."""
    cuts = [start, *(start + m.end() for m in POINT.finditer(raw[start:end])), end]
    return [(a, b) for a, b in zip(cuts, cuts[1:]) if raw[a:b].strip()]


def _cells(row):
    """(start, end, cell) of each printed cell in the row text. / Vị trí từng ô in trong chữ của hàng."""
    spans, offset = [], 0
    for cell in region(row).get("cells", ()):
        text = str(cell.get("text", ""))
        if row["raw"][offset:offset + len(text)] != text:
            return []   # Older rows were joined another way. / Hàng cũ ghép theo cách khác.
        spans.append((offset, offset + len(text), cell))
        offset += len(text) + 3
    return spans


def _title(evidence, cell):
    """Column title printed above a cell. / Tiêu đề cột in phía trên ô."""
    return next((h["text"].strip() for h in evidence.get("table_header", ())
                 if h["column"] <= cell["column"] < h.get("column_end", h["column"] + 1)), "")


def _asked_cell(row, spans, question):
    """Span of the long cell to quote: the one whose column the question names, else the longest.
    Vị trí ô dài cần trích: ô ở cột mà câu hỏi nêu tên, không có thì ô dài nhất."""
    evidence, asked = region(row), set(document_words(question).split())    # Short codes such as HS count. / Tính cả ký hiệu ngắn như HS.
    words = {i: set(document_words(_title(evidence, cell)).split()) for i, (_, _, cell) in enumerate(spans) if cell}
    # Words of the row key or of another column title name no column. / Từ có trong khóa hàng hoặc tiêu đề cột khác không chỉ ra cột nào.
    key = set(document_words(" ".join(row["raw"][a:b] for a, b, _ in spans if b - a <= KEY_CHARS)).split())
    def named(i):
        return len(asked & words.get(i, set()) - key - set().union(*(w for j, w in words.items() if j != i)))
    best = max(range(len(spans)), key=lambda i: (spans[i][1] - spans[i][0] > KEY_CHARS and named(i), spans[i][1] - spans[i][0]))
    return spans[best]


def excerpt(row, question):
    """Offsets of the best stretch of the asked or longest cell, or None when the row is short enough. / Vị trí dải tốt nhất của ô được hỏi hoặc dài nhất, hoặc None khi hàng đủ ngắn."""
    raw = row["raw"]
    if region(row).get("kind") != "table_row" or len(raw.encode("utf-8")) <= EXCERPT_BYTES:
        return None
    spans = _cells(row) or [(0, len(raw), None)]
    start, end, _ = _asked_cell(row, spans, question)
    points, terms = _points(raw, start, end), content_terms(question)
    if not points:
        return None
    size = lambda a, b: len(raw[points[a][0]:points[b][1]].encode("utf-8"))
    hits = [len(terms & set(document_words(raw[a:b]).split())) for a, b in points]
    first = last = max(range(len(points)), key=lambda i: (hits[i], -i))
    while True:
        # Grow towards the neighbour that answers more, following text first on a tie. / Mở về phía ý kề khớp nhiều hơn, bằng nhau thì lấy ý sau.
        sides = [(hits[last + 1], 1)] if last + 1 < len(points) and size(first, last + 1) <= EXCERPT_BYTES else []
        sides += [(hits[first - 1], 0)] if first and size(first - 1, last) <= EXCERPT_BYTES else []
        if not sides:
            break
        first, last = (first, last + 1) if max(sides)[1] else (first - 1, last)
    a, b = points[first][0], points[last][1]
    while b > a and raw[b - 1].isspace():
        b -= 1
    return a, b


def row_key(row, span):
    """Label naming the row an excerpt comes from: its other cells under their column titles. / Nhãn cho biết phần trích thuộc hàng nào: các ô khác kèm tiêu đề cột."""
    evidence, parts = region(row), []
    held = [cell for start, end, cell in _cells(row) if not (start <= span[0] < end)]
    for cell in sorted([*held, *evidence.get("inherited_cells", ())], key=lambda cell: cell["column"]):
        text = " ".join(str(cell.get("text", "")).split())
        if text:
            title = _title(evidence, cell)
            short = text if len(text) <= KEY_CHARS else text[:KEY_CHARS].rsplit(" ", 1)[0] + "…"
            parts.append(f"{title}: {short}" if title else short)
    return "; ".join(parts)
