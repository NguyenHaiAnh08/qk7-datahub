"""A table row proves the merged cell it inherits (its province), never a neighbour's, and a bare repeat of the asked
subject answers no "thuộc tỉnh nào".
Hàng bảng chứng minh ô gộp nó kế thừa (tỉnh của nó), không bao giờ ô của hàng bên cạnh; lặp lại đúng đối tượng được
hỏi không trả lời "thuộc tỉnh nào"."""
import json
import sys
import types
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Luong2_Truy_Van"))

import claim_verification  # noqa: E402
from query_helpers import Citations  # noqa: E402
from query_plan import field_covered, field_types  # noqa: E402
from row_cells import Pages, labels, lent_cells  # noqa: E402

HEADER = [{"text": "TỈNH, THÀNH PHỐ", "verified": True}, {"text": "XÃ, PHƯỜNG", "verified": True}]


def row(raw, table, group, cells, page=5, header=HEADER):
    """A stored table row with its inherited merged cells. / Hàng bảng đã lưu kèm ô gộp kế thừa."""
    evidence = {"table_id": table, "group_key": group, "inherited_cells": cells, "table_header": header}
    return {"version": 1, "page": page, "raw": raw, "evidence": json.dumps(evidence, ensure_ascii=False)}


def cell(text, **extra):
    return {"text": text, "verified": True, **extra}


ROWS = {
    19: row("| 1. Xã Mường Lèo 2. Xã Chiềng Sơ", "T1", "8", [cell("8. SƠN LA")], page=6),
    21: row("| 1. Xã Mường Nhé 2. Xã Sín Thầu", "T1", "9", [cell("9. ĐIỆN BIÊN")], page=6),
    22: row("| 3. Xã Mường Lèo 4. Xã Nà Hỳ", "T1", "10", [cell("10. LAI CHÂU")], page=6),
    30: row("| 1. Xã Mường Lèo 2. Xã Quang Chiểu", "T1", "8", [cell("8. SƠN LA", verified=False)], page=7),
    31: row("| 1. Xã Mường Lèo 2. Xã Pa Thơm", "T1", "8", [cell("8. SƠN LA", unresolved_words=["LA"])], page=7),
    104: row("Thiết bị mã hóa vô tuyến | 8526.91.10", "T2", "a", [cell("Nhóm 1")], page=9,
             header=[cell("Tên sản phẩm"), cell("Mã số HS")]),
    107: row("Sản phẩm bảo mật dữ liệu lưu giữ | 8471.80.90", "T2", "b", [cell("Nhóm 2")], page=9,
             header=[cell("Tên sản phẩm"), cell("Mã số HS")]),
}
PROVINCE = "Xã Mường Lèo thuộc tỉnh nào?"


def verify(text, ids, question=PROVINCE, rows=None):
    """verify_lines on one claim citing `ids` with their whole rows as quotes; the text the user would read, or None.
    Chạy verify_lines cho một ý dẫn `ids`, trích nguyên hàng; trả chữ người dùng sẽ đọc, hoặc None."""
    rows = rows or ROWS

    class Kho:
        db = types.SimpleNamespace(execute=lambda *a: [])
        snapshot = staticmethod(lambda wanted: ({1: {"name": "bang.pdf", "doc": "bang"}}, rows))
    line = json.dumps({"text": text, "sources": [{"id": cid, "quote": rows[cid]["raw"]} for cid in ids]},
                      ensure_ascii=False)
    _, claims, _, _ = claim_verification.verify_lines(
        Kho(), [line], list(rows), set(rows), a=types.SimpleNamespace(image=None), q=question, mode="search",
        overview=False, purpose_ids=[], parts=(question,), kinds=("detail",),
        editor=types.SimpleNamespace(judge=lambda doubts: set(doubts), reword=lambda q, quotes, brief=False: {}))
    return claims[0][0] if claims[0] else None


def test_a_row_lends_only_its_own_verified_merged_cell():
    assert lent_cells([19], ROWS) == {19: ["8. SƠN LA"]}
    # Unsure cells (not verified, unresolved words) lend nothing. / Ô chưa chắc không cho mượn.
    assert lent_cells([30, 31], ROWS) == {}
    # Rows of two groups cited together never lend: neither label is proven for both.
    # Hai hàng khác nhóm cùng được dẫn thì không cho mượn: không nhãn nào được chứng minh cho cả hai.
    assert lent_cells([19, 21], ROWS) == {}
    # Another table does not block, and lends only its own. / Bảng khác không chặn, và chỉ cho mượn của nó.
    assert lent_cells([19, 104], ROWS) == {19: ["8. SƠN LA"], 104: ["Nhóm 1"]}
    # Column labels read the question; they are never lent as values. / Nhãn cột chỉ để đọc câu hỏi.
    assert labels(ROWS[104]) == ["Tên sản phẩm", "Mã số HS"]
    assert "Mã số HS" not in sum(lent_cells([104, 107], ROWS).values(), [])


def test_the_inherited_province_answers_the_commune_row():
    kept = verify("Xã Mường Lèo thuộc tỉnh Sơn La.", [19])
    assert kept and "Sơn La" in kept


@pytest.mark.parametrize("text, ids", [
    ("Xã Mường Lèo thuộc tỉnh Điện Biên.", [19]),       # A neighbour's province. / Tỉnh của hàng bên cạnh.
    ("Xã Mường Lèo thuộc tỉnh Lai Châu.", [19]),
    ("Xã Mường Lèo thuộc tỉnh Sơn La.", [19, 21]),      # Two groups in one claim. / Hai nhóm trong một ý.
    ("Xã Mường Lèo thuộc tỉnh Điện Biên.", [19, 21]),
    ("Xã Chiềng Sơ thuộc tỉnh Điện Biên.", [21]),       # Commune from another province's row. / Xã của hàng tỉnh khác.
    ("Xã Mường Lèo thuộc tỉnh Sơn La.", [30]),          # Unverified cell. / Ô chưa xác minh.
    ("Xã Mường Lèo thuộc tỉnh Sơn La.", [31]),          # Unresolved words. / Ô còn chữ chưa giải.
])
def test_a_province_the_cited_row_does_not_inherit_is_dropped(text, ids):
    assert (verify(text, ids) or "").find(text.rstrip(".")) < 0


def test_the_hs_code_of_another_row_is_dropped():
    question = "Sản phẩm bảo mật dữ liệu lưu giữ có những mã số HS nào?"
    assert "8526.91.10" not in (verify("Sản phẩm bảo mật dữ liệu lưu giữ có mã số HS 8526.91.10.", [107],
                                       question) or "")


def test_a_bare_repeat_of_the_asked_commune_answers_no_province():
    assert field_types("Xã Buôn Đôn thuộc tỉnh nào?") == ("place",)
    assert field_types("Huyện Mường Lát có bao nhiêu xã?") == ("numeric",)
    # "Cơ quan nào" asks for a body, not a district. / "Cơ quan nào" hỏi cơ quan, không hỏi quận.
    assert "place" not in field_types("Cơ quan nào chủ trì hội nghị?")
    for bare in ("Xã Buôn Đôn.", "4. Xã Buôn Đôn", "Xã Buôn Đôn thuộc tỉnh."):
        assert not field_covered("place", bare, "Xã Buôn Đôn thuộc tỉnh nào?")
    for named in ("Xã Buôn Đôn thuộc tỉnh Đắk Lắk.", "Thuộc Đắk Lắk.", "4. Xã Buôn Đôn | 17. ĐẮK LẮK"):
        assert field_covered("place", named, "Xã Buôn Đôn thuộc tỉnh nào?")
    # The verbatim quote that stands in for a rejected sentence is no answer either.
    # Trích nguyên văn thay cho câu bị loại cũng không phải câu trả lời.
    rows = {36: row("4. Xã Buôn Đôn", "T9", "17", [cell("17. ĐẮK LẮK", verified=False)])}
    assert verify("Xã Buôn Đôn thuộc tỉnh Lâm Đồng.", [36], "Xã Buôn Đôn thuộc tỉnh nào?", rows) is None


def test_the_source_list_names_the_merged_cell_of_the_row():
    citations = Citations()
    citations.prose("Xã Mường Lèo thuộc tỉnh Sơn La. [19]",
                    {"19": (("document", 1), "bang.pdf", Pages([6], ["8. SƠN LA"]))}, [19])
    assert "trang 6 · đoạn 19 · ô gộp của hàng: 8. SƠN LA" in citations.bibliography()


# A digital PDF's conference schedule: the time and speaker cells are merged over two topic rows and come straight from
# the text layer ('pdf-table'), so ingestion never doubted them and left no `verified` mark.
# Lịch hội nghị của PDF số: ô giờ và ô người trình bày gộp qua hai hàng chuyên đề, lấy thẳng từ lớp chữ ('pdf-table'),
# nên lớp nạp chưa từng nghi và không ghi dấu `verified`.
TABLE = "C1"
QUANG = "Đồng chí Lương Tam Quang Ủy viên Bộ Chính trị, Bộ trưởng Bộ Công an"
TUC = "Đồng chí Phạm Gia Túc Ủy viên Bộ Chính trị, Phó Thủ tướng Thường trực Chính phủ"
ENVIRONMENT = "Chuyên đề “Kết luận về bảo vệ môi trường và chủ động ứng phó với biến đổi khí hậu trong thời kỳ mới”"
SECURITY = "Chuyên đề “Nghị quyết về Chiến lược An ninh quốc gia”"
SPEAKER = "Ai trình bày chuyên đề Kết luận về bảo vệ môi trường và chủ động ứng phó với biến đổi khí hậu?"


def schedule_row(raw, group, texts, engines=("pdf-table",), candidate=TABLE, **extra):
    """A child row of the schedule: its refs by engine and its merged cells as ingestion stores them (no `verified`).
    Hàng con của lịch: nguồn theo engine và ô gộp đúng như lớp nạp lưu (không có `verified`)."""
    refs = [{"page": 1, "candidate_id": TABLE, "column": 1, "engine": engine} for engine in engines]
    cells = [{"text": text, "page": 1, "row": 6, "column": column, "candidate_id": candidate, **extra}
             for column, text in enumerate(texts)]
    evidence = {"table_id": "T-lich", "group_key": group, "inherited_cells": cells, "source_refs": refs}
    return {"version": 1, "page": 1, "raw": raw, "evidence": json.dumps(evidence, ensure_ascii=False)}


SCHEDULE = {
    39: schedule_row(SECURITY, "08h45 - 09h25 (40 phút)", ["08h45 - 09h25 (40 phút)", QUANG]),
    41: schedule_row(ENVIRONMENT, "09h25 - 10h00 (35 phút)", ["09h25 - 10h00 (35 phút)", TUC]),
}


def test_an_exact_pdf_table_lends_its_merged_cells():
    assert lent_cells([41], SCHEDULE) == {41: ["09h25 - 10h00 (35 phút)", TUC]}
    kept = verify(f"Đồng chí Phạm Gia Túc trình bày {ENVIRONMENT}.", [41], SPEAKER, SCHEDULE)
    assert kept and "Phạm Gia Túc" in kept


@pytest.mark.parametrize("unsure", [
    schedule_row(ENVIRONMENT, "g", ["09h25", TUC], engines=("table-grid",)),        # Unreviewed scan. / Bản quét chưa duyệt.
    schedule_row(ENVIRONMENT, "g", ["09h25", TUC], unresolved_words=["Túc"]),       # Unresolved words. / Còn chữ chưa giải.
    schedule_row(ENVIRONMENT, "g", ["09h25", TUC], candidate="C0"),                 # Another table's cell. / Ô bảng khác.
    schedule_row(ENVIRONMENT, "g", ["09h25", TUC], engines=("pdf-table", "ocr2docx")),  # Mixed sources. / Nguồn trộn.
    schedule_row(ENVIRONMENT, "g", ["09h25", TUC], engines=()),                     # No source at all. / Không có nguồn.
])
def test_a_merged_cell_not_read_exactly_lends_nothing(unsure):
    rows = {41: unsure}
    assert lent_cells([41], rows) == {}
    assert "Phạm Gia Túc" not in (verify(f"Đồng chí Phạm Gia Túc trình bày {ENVIRONMENT}.", [41], SPEAKER, rows) or "")


@pytest.mark.parametrize("ids", [[41], [41, 39]])
def test_the_speaker_of_another_group_is_never_lent(ids):
    # Lương Tam Quang's cell belongs to the security group, never to the environment row.
    # Ô Lương Tam Quang thuộc nhóm an ninh, không bao giờ là của hàng môi trường.
    shown = verify(f"Đồng chí Lương Tam Quang trình bày {ENVIRONMENT}.", ids, SPEAKER, SCHEDULE) or ""
    assert "Lương Tam Quang trình bày" not in shown
