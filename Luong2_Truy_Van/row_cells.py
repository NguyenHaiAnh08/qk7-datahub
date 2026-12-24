"""Merged cells a table row inherits (the province of a commune row, a page later) as source text of that row only.
Ô gộp mà một hàng bảng kế thừa (tỉnh của hàng xã, kể cả sang trang sau) là chữ nguồn của riêng hàng đó.

Only cells the ingestion layer stored on the row itself count, verified or read from the row's own exact PDF table;
nothing is inferred here. A column label helps read the question ("Mã số HS"), never proves a value.
Chỉ tính ô lớp nạp đã lưu trên chính hàng, đã xác minh hoặc đọc từ bảng chữ gốc PDF của chính hàng; ở đây không suy thêm. Nhãn cột giúp hiểu câu hỏi ("Mã số HS"),
không bao giờ chứng minh một giá trị.
"""
import json


class Pages(tuple):
    """A source's pages, carrying the merged cells its row borrowed so the source list can show them.
    Các trang của nguồn, kèm ô gộp hàng đó mượn để danh mục nguồn hiện ra cho người dùng kiểm."""
    cells = ()

    def __new__(cls, pages, cells=()):
        made = super().__new__(cls, pages)
        made.cells = tuple(cells)
        return made


def _evidence(row):
    try:
        evidence = json.loads(row.get("evidence") or "{}")
    except (TypeError, ValueError):
        return {}
    return evidence if isinstance(evidence, dict) else {}


def _exact(evidence):
    """Candidates of a row read wholly from the PDF's own text layer ('pdf-table': every word a visible native line),
    or none when any of its sources came another way. Ingestion marks `verified` only where a doubt was resolved, so
    such cells, never doubted, carry no mark.
    Ứng viên của hàng đọc trọn từ lớp chữ của PDF ('pdf-table': mọi từ là dòng chữ gốc nhìn thấy), hoặc rỗng khi có
    nguồn nào đến đường khác. Lớp nạp chỉ ghi `verified` nơi đã giải một chỗ nghi, nên ô này chưa từng bị nghi không có dấu."""
    refs = evidence.get("source_refs") or ()
    if refs and all(isinstance(ref, dict) and ref.get("engine") == "pdf-table" and ref.get("candidate_id") for ref in refs):
        return {ref["candidate_id"] for ref in refs}
    return set()


def _texts(cells, exact=()):
    # A cell left unsure (neither verified nor from the row's own exact table, or with unresolved words) lends nothing.
    # Ô chưa chắc (chưa xác minh và không thuộc bảng chữ gốc của chính hàng, hoặc còn chữ chưa giải) không cho mượn gì.
    return [cell["text"].strip() for cell in cells or () if isinstance(cell, dict)
            and (cell.get("verified") is True or cell.get("candidate_id") in exact)
            and not cell.get("unresolved_words") and isinstance(cell.get("text"), str) and cell["text"].strip()]


def labels(row):
    """Column labels of the row's table. / Nhãn cột của bảng chứa hàng."""
    return _texts(_evidence(row).get("table_header"))


def lent_cells(ids, rows):
    """{id: inherited cell texts} the cited rows may use as their own words. A row lends only while every other cited
    row of its table stands in the same group, so two rows of different groups (two provinces) never prove each
    other's label. / {mã: chữ ô kế thừa} các hàng được dẫn được dùng như chữ của mình. Hàng chỉ cho mượn khi mọi hàng
    được dẫn khác cùng bảng thuộc cùng nhóm, nên hai hàng khác nhóm (hai tỉnh) không chứng minh nhãn của nhau."""
    known = [cid for cid in dict.fromkeys(ids) if cid in rows]
    marks = {cid: (_evidence(rows[cid]).get("table_id"), _evidence(rows[cid]).get("group_key")) for cid in known}
    out = {}
    for cid in known:
        evidence = _evidence(rows[cid])
        texts = _texts(evidence.get("inherited_cells"), _exact(evidence))
        table, group = marks[cid]
        if texts and table and group and all(marks[other] == (table, group)
                                              for other in known if other != cid and marks[other][0] == table):
            out[cid] = texts
    return out


def tables(ids, rows):
    """Table ids of the cited rows. / Mã bảng của các hàng được dẫn."""
    return {table for cid in ids if cid in rows for table in [_evidence(rows[cid]).get("table_id")] if table}


def table_of(row):
    return _evidence(row).get("table_id")
