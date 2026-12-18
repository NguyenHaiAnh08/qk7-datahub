"""Exercise the report's temporal, conversational and field-ranking requirements. / Kiểm tra yêu cầu thời gian, hội thoại và xếp hạng trường trong báo cáo."""
from contextlib import closing
from datetime import date
import json
import sqlite3

from test_flow2 import sample_pages, sample_store
from Luong1_Nap_Tai_Lieu.index import connect
from query_plan import QueryPlan


def test_vietnamese_calendar_date_is_a_temporal_filter():
    """Only explicit legal validity questions may narrow the corpus. / Chỉ câu hỏi hiệu lực pháp lý rõ ràng mới được thu hẹp kho."""
    assert QueryPlan.build("Văn bản còn hiệu lực ngày 2/3/2026?", "auto").as_of == date(2026, 3, 2)
    assert QueryPlan.build("Hạn nộp là ngày 2/3/2026?", "auto").as_of is None


def test_effective_inventory_uses_the_same_scope_as_search(sample_store):
    """Unknown validity dates must be excluded equally from counts and retrieval. / Ngày hiệu lực chưa biết phải bị loại giống nhau ở đếm và truy xuất."""
    store, _ = sample_store
    store.args.as_of = date(2026, 3, 2)
    try:
        # The PDF fixtures have no reviewer-confirmed effective date. / PDF fixture không có ngày hiệu lực được người rà soát xác nhận.
        assert store.inventory() == list(store.scope().values()) == []
    finally:
        store.args.as_of = None


def test_session_rechecks_evidence_and_expires(sample_store):
    """Rehydrate a named person only from visible sources in an unexpired session. / Chỉ khôi phục tên người từ nguồn còn quyền xem trong phiên chưa hết hạn."""
    from session_context import remember, recall, session_question

    store, ids = sample_store
    cid = ids["Chuong trinh hoi nghi.pdf", 2]
    with closing(sqlite3.connect(":memory:")) as db:
        remember(db, "alice", "Ai phát biểu chỉ đạo?", "Đồng chí Tô Lâm [1]", [cid], now=100)
        last = recall(db, "alice", now=101)
        assert last and recall(db, "bob", now=101) is None
        query = "Ông ấy phát biểu khi nào?"
        assert "Tô Lâm" in session_question(query, last, store, store.scope())
        assert session_question(query, last, store, {}) == query
        assert recall(db, "alice", now=100 + 86400) is None


def test_heading_breaks_an_equal_body_match(sample_store):
    """Prefer a matching heading when two chunks have identical body text. / Ưu tiên tiêu đề khớp khi hai đoạn có cùng nội dung."""
    store, _ = sample_store
    with closing(connect(store.root)) as db, db:
        version = next(iter(store.scope()))
        for heading in ("Kinh phí", "Thời hạn giải quyết"):
            raw = "Cơ quan quyết định thời hạn."
            cid = db.execute("INSERT INTO chunks(version,page,raw,normalized,evidence) VALUES(?,1,?,?,?)",
                             (version, raw, raw, json.dumps({"heading": heading}))).lastrowid
            db.execute("INSERT INTO search(rowid,normalized) VALUES(?,?)", (cid, raw))
    assert store.lexical("thời hạn giải quyết", store.scope(), 1)[0]["id"] == cid


def test_field_index_migrates_then_tracks_edits_and_deletes(tmp_path):
    """A migrated FTS row must follow edits and deletion of its source. / Hàng FTS sau nâng cấp phải cập nhật theo sửa/xóa nguồn."""
    from Luong1_Nap_Tai_Lieu.index import SCHEMA_KEY

    with closing(connect(tmp_path)) as db, db:
        db.execute("INSERT INTO versions(id,doc,name,metadata) VALUES(1,'a','legacy','{}')")
        db.execute("INSERT INTO chunks(id,version,raw,evidence) VALUES(5,1,'old body','{}')")
        db.execute("DROP TABLE search_fields")
        db.execute("DELETE FROM database_state WHERE key=?", (SCHEMA_KEY,))
    with closing(connect(tmp_path)) as db, db:
        assert tuple(db.execute("SELECT rowid,body FROM search_fields").fetchone()) == (5, "old body")
        db.execute("UPDATE versions SET name='renamed' WHERE id=1")
        db.execute("UPDATE chunks SET normalized='new body' WHERE id=5")
        row = db.execute("SELECT body,title FROM search_fields WHERE search_fields MATCH 'renamed'").fetchone()
        assert row[0] == "new body"
        db.execute("DELETE FROM chunks WHERE id=5")
        assert db.execute("SELECT count(*) FROM search_fields").fetchone()[0] == 0


def test_heading_paths_continue_across_pages_and_close_siblings():
    """Retain the chapter while an article changes on the next page. / Giữ cấp chương khi điều thay đổi ở trang tiếp theo."""
    from Luong1_Nap_Tai_Lieu.section_path import annotate
    from evidence_renderer import make_record

    stack = []
    annotate([{"heading": "Chương I"}, {"heading": "Điều 1"}], stack)
    page = [{}, {"heading": "Điều 2"}, {"heading": "Chương II"}]
    annotate(page, stack)
    assert [p["section_path"] for p in page] == [["Chương I", "Điều 1"], ["Chương I", "Điều 2"], ["Chương II"]]
    record = make_record({"id": 7, "text": "Raw"}, dict(id=7, **page[0]))
    assert record["text"] == "Raw" and record["duong_dan_de_muc"] == ["Chương I", "Điều 1"]


def test_expired_repealing_document_does_not_reinstate_predecessor():
    """Check document scope before, during and after the repealing instrument. / Kiểm tra phạm vi tài liệu trước, trong và sau hiệu lực văn bản bãi bỏ."""
    from Luong2_Truy_Van.document_registry import apply_replacements

    old = {"verification_status": "verified", "effective_from": "2024-01-01", "scope": "all"}
    notice = dict(old, effective_from="2025-01-01", effective_to="2025-12-31",
                  relation_type="repeals", target_document_id="a")
    scope = {1: {"doc": "a", "metadata": json.dumps(old)}, 2: {"doc": "b", "metadata": json.dumps(notice)}}
    assert set(apply_replacements(scope, date(2024, 12, 31))) == {1}
    assert set(apply_replacements(scope, date(2025, 6, 1))) == {2}
    assert not apply_replacements(scope, date(2026, 1, 1))
