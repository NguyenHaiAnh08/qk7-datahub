"""Resolve an explicitly named row and column without flattening table context. / Lấy đúng hàng/cột được hỏi, không làm phẳng ngữ cảnh bảng."""
import json
import re
from decimal import Decimal, InvalidOperation

from query_helpers import document_words


def measurement(value):
    """Parse one signed Vietnamese decimal with an explicit unit. / Đọc một số thập phân Việt có dấu và đơn vị rõ ràng."""
    match = re.fullmatch(r"([+−-]?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?)\s*([A-Za-zÀ-ỹĐđ%₫][^\d]*)",
                         value.strip())
    if not match:
        return None
    try:
        number = Decimal(match[1].replace("−", "-").replace(".", "").replace(",", "."))
        unit = match[2].strip()
        if number.is_finite() and unit:
            return number, unit
    except InvalidOperation:
        pass
    return None


def table_fact(kho, scope, items, question):
    """Return a cell only when one row and one column identify the answer. / Chỉ trả ô khi đúng một hàng và một cột xác định đáp án."""
    query = f" {document_words(question)} "
    difference = bool(re.search(r"\b(?:chenh lech|hon bao nhieu|kem bao nhieu)\b", query))
    comparison = re.search(r"\b(?:so sanh|doi chieu|tong cong|lon hon|nho hon)\b", query)
    if len(scope) != 1 or (comparison and not difference):
        return []
    selections = {}
    for item in items:
        if not item.get("evidence"):
            continue
        metadata = json.loads(item["evidence"])
        headers = metadata.get("table_header") or ()
        cells = metadata.get("cells") or ()
        if metadata.get("kind") != "table_row" or len(headers) < 2 or len(cells) < 2:
            continue
        first = cells[0]["text"].strip()
        subject = document_words(first)
        if not subject or f" {subject} " not in query or metadata["row"] == headers[0]["row"]:
            continue
        columns = [cell for cell in headers[1:] if document_words(cell["text"])
                   and f" {document_words(cell['text'])} " in query]
        if len(columns) != 1:
            continue
        column, = columns
        values = [cell["text"] for cell in cells[1:] if cell["column"] == column["column"]]
        if len(values) != 1 or not values[0].strip() or values[0] not in item.get("raw", item.get("text", "")):
            continue
        year = re.findall(r"\b(?:19|20)\d{2}\b", query)
        if year and not all(f" {value} " in f" {document_words(first + ' ' + column['text'])} " for value in year):
            continue
        header = kho.db.execute("""SELECT id, raw FROM chunks WHERE version=?
                                  AND json_extract(evidence,'$.parent_id')=?
                                  AND json_extract(evidence,'$.row')=?""",
                                (item["version"], metadata["parent_id"], headers[0]["row"])).fetchall()
        if len(header) != 1 or column["text"] not in header[0][1]:
            continue
        sources = [item["id"], header[0][0]]
        selections[item["id"]] = (f"{first} · {column['text']}: {values[0].strip()}.",
                                   sources, (first, column["text"], values[0]))
    if difference and len(selections) == 2:
        left, right = sorted(selections.values(), key=lambda item: query.find(" " + document_words(item[2][0]) + " "))
        a, b = measurement(left[2][2]), measurement(right[2][2])
        # The same header chunk binds the two observations to one table and data period. / Cùng đoạn tiêu đề ràng buộc hai quan sát vào một bảng và kỳ dữ liệu.
        if not a or not b or a[1].casefold() != b[1].casefold() or left[1][1] != right[1][1] or left[2][1] != right[2][1]:
            return []
        amount = format(abs(a[0] - b[0]), "f").replace(".", ",")
        result = (f"Chênh lệch {left[2][1]} giữa {left[2][0]} và {right[2][0]} là {amount} {a[1]}.",
                  [left[1][0], right[1][0], left[1][1]], (left[2], right[2], amount, a[1]))
    elif not difference and len(selections) == 1:
        result, = selections.values()
    else:
        return []
    return [result] if set(kho.chunks(result[1], scope)) == set(result[1]) else []
