"""Follow the stored structure of a table from one row to the rows that complete it.
Đi theo cấu trúc bảng đã lưu, từ một hàng tới các hàng làm nó đủ nghĩa.

A merged cell is stored once, in the row where it starts. The rows below it record that cell in `inherited_cells` with its
row, page and source region. Only that record proves the relation: a row is never joined because it merely comes next.
Ô gộp chỉ lưu một lần ở hàng nơi nó bắt đầu. Các hàng bên dưới ghi lại ô đó trong `inherited_cells` kèm hàng, trang và vùng
nguồn. Chỉ bản ghi này chứng minh quan hệ: không bao giờ nối hàng chỉ vì nó đứng liền kề.
"""
import json

MAX_SHARING = 6   # Rows below that share a merged cell of one hit. / Số hàng bên dưới cùng dùng ô gộp của một kết quả.
LINK_CHARS = 160  # A shared cell is shown shortened; the full text stays in its own row. / Ô dùng chung chỉ hiện rút gọn; nguyên văn nằm ở hàng của nó.


def region(row):
    """Parsed evidence of a chunk row or an evidence item. / Vùng nguồn đã đọc của một đoạn hoặc mục bằng chứng."""
    value = row.get("evidence") or {}
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            value = {}
    return value if isinstance(value, dict) else {}


def _origins(evidence):
    """Source regions a row was read from. / Các vùng nguồn của một hàng."""
    return {ref.get("candidate_id") for ref in evidence.get("source_refs", ())}


def _rows(kho, version, page, first, last):
    """Table rows of one page between two row numbers. / Các hàng bảng của một trang giữa hai số hàng."""
    return [(cid, json.loads(evidence)) for cid, evidence in kho.db.execute(
        """SELECT id,evidence FROM chunks WHERE version=? AND page=? AND json_extract(evidence,'$.kind')='table_row'
           AND json_extract(evidence,'$.row') BETWEEN ? AND ? ORDER BY id""", (version, page, first, last))]


def owners(kho, row):
    """[(chunk id, cell)] for each cell this row shares with an earlier row. / [(ID đoạn, ô)] cho mỗi ô hàng này dùng chung với hàng trước."""
    evidence, found = region(row), []
    if evidence.get("kind") != "table_row":
        return found
    for cell in evidence.get("inherited_cells", ()):
        if not str(cell.get("text", "")).strip() or cell.get("row") is None or not cell.get("candidate_id"):
            continue
        found += [(cid, cell) for cid, other in _rows(kho, row["version"], cell.get("page", row["page"]), cell["row"], cell["row"])
                  if cell["candidate_id"] in _origins(other) and cid != row["id"]][:1]
    return found


def sharing(kho, row):
    """Rows below that inherit a cell of this row, also on the next page. / Các hàng bên dưới kế thừa ô của hàng này, kể cả sang trang sau."""
    evidence = region(row)
    if evidence.get("kind") != "table_row" or evidence.get("is_header") or evidence.get("row") is None:
        return []
    mine, number, found = _origins(evidence), evidence["row"], []
    reach = max((cell.get("row_end") or 0 for cell in evidence.get("cells", ())), default=0)
    pages = [(row["page"], number + 1, max(reach, number + 1 + MAX_SHARING)), (row["page"] + 1, 0, MAX_SHARING)]
    for page, first, last in pages:
        for cid, other in _rows(kho, row["version"], page, first, last):
            if any(cell.get("row") == number and cell.get("candidate_id") in mine and cell.get("page", page) == row["page"]
                   for cell in other.get("inherited_cells", ())):
                found.append(cid)
    return found[:MAX_SHARING]


def complete_rows(kho, scope, selected, leading):
    """Put beside every selected table row the rows that own its merged cells; for the `leading` hits also the rows sharing theirs.
    Đặt cạnh mỗi hàng bảng đã chọn các hàng giữ ô gộp của nó; với kết quả đầu (`leading`) thêm cả các hàng dùng chung ô của nó."""
    result = {}
    for cid, row in selected.items():
        result.setdefault(cid, row)
        pending, below = [row], sharing(kho, row) if cid in leading else []
        while pending:
            # An owner may itself take another column from a row further up. / Hàng chủ có thể lại lấy cột khác từ hàng cao hơn.
            related = [owner for owner, _ in owners(kho, pending.pop(0))] + below
            extra = kho.chunks([other for other in dict.fromkeys(related) if other not in result], scope)
            found = {other: extra[other] for other in related if other in extra}
            result.update(found)
            pending += found.values()
            below = []
    return result


def links(kho, scope, row):
    """Shared cells of a row as [{id, text}], for the prompt label; only cells of chunks readable in `scope`.
    Các ô dùng chung của một hàng dạng [{id, text}] để làm nhãn trong prompt; chỉ lấy ô của đoạn được đọc trong `scope`."""
    found, held = {}, owners(kho, row)
    readable = kho.chunks([cid for cid, _ in held], scope) if held else {}
    titles = region(row).get("table_header", ())
    for cid, cell in held:
        if cid not in readable:
            continue
        title = " / ".join(h["text"] for h in titles if h["column"] <= cell["column"] < h.get("column_end", h["column"] + 1) and h["text"].strip())
        text = " ".join(str(cell["text"]).split())
        text = text if len(text) <= LINK_CHARS else text[:LINK_CHARS].rsplit(" ", 1)[0] + "…"
        found.setdefault(cid, []).append(f"{title}: {text}" if title else text)
    return [{"id": cid, "text": "; ".join(cells)} for cid, cells in found.items()]


def keep_together(items):
    """Move the rows a table row depends on right after it, so the token budget cannot separate them.
    Đưa các hàng mà một hàng bảng phụ thuộc về ngay sau nó, để ngân sách token không tách rời chúng."""
    by_id, order = {item["id"]: item for item in items}, {}
    for item in items:
        order.update({member["id"]: member for member in with_owners(item, by_id) if member["id"] not in order})
    return list(order.values())


def with_owners(item, by_id):
    """The item followed by every row its cells come from, as far as `by_id` holds them. / Mục và mọi hàng giữ ô của nó, trong phạm vi `by_id` có."""
    group = {item["id"]: item}
    for member in (queue := [item]):
        for link in member.get("row_links", ()):
            if link["id"] in by_id and link["id"] not in group:
                group[link["id"]] = by_id[link["id"]]
                queue.append(by_id[link["id"]])
    return list(group.values())


def unsupported(items, ids):
    """IDs of rows naming a source that is not among `ids`. / ID các hàng dẫn tới nguồn không có trong `ids`."""
    return {item["id"] for item in items if any(link["id"] not in ids for link in item.get("row_links", ()))}


def pack_whole(pack, items, count_tokens, budget):
    """Pack with `pack`, then leave out rows whose merged cells did not fit: a label must never point to a missing source.
    Đóng gói bằng `pack`, rồi bỏ các hàng mà ô gộp không vào đủ: nhãn không bao giờ được trỏ tới nguồn vắng mặt."""
    while True:
        packed = pack(items, count_tokens, budget)
        broken = unsupported(packed[0], set(packed[2]))
        if not broken:
            return packed
        items = [item for item in items if item["id"] not in broken]
