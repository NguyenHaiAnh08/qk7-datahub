"""Line joining, token-bounded passages, passage retrieval and compact evidence. / Nối dòng, passage giới hạn token, truy xuất passage và bằng chứng gọn."""
import json
import sqlite3
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Luong2_Truy_Van"))

from Luong1_Nap_Tai_Lieu import passage_builder as pb
from Luong1_Nap_Tai_Lieu.sentence_chunker import _can_join, _new_paragraph


def _line(text, box, cid):
    return dict(text=text, page=1, box=box, candidate_id=cid, kind="text", origin="native", engine="pdf")


def test_first_line_indent_joins_unfinished_sentence():
    # Real layout: first line at x=.20, continuation at x=.143. / Bố cục thật: dòng đầu x=.20, dòng sau x=.143.
    a = _new_paragraph(_line("- Tại Điều 5: Bổ sung việc đảng viên không được “sử dụng mạng", [.2, .528, .935, .548], "a"))
    b = _new_paragraph(_line("internet, mạng xã hội, nền tảng số để phát tán thông tin sai sự thật.", [.143, .549, .934, .569], "b"))
    assert _can_join(a, b)
    # A new capitalised sentence after a finished one stays separate. / Câu mới viết hoa sau câu đã hết vẫn tách riêng.
    c = _new_paragraph(_line("Nội dung kết thúc ở đây.", [.2, .528, .935, .548], "c"))
    d = _new_paragraph(_line("Điều tiếp theo quy định khác hẳn.", [.143, .549, .934, .569], "d"))
    assert not _can_join(c, d)


def _row(cid, text, kind="sentence", parent="p", page=1, heading="1."):
    return dict(id=cid, page=page, raw=text, normalized=text,
                evidence=dict(kind=kind, parent_id=parent, heading=heading))


def test_passages_are_bounded_overlap_and_cover_every_sentence():
    sentence = "Câu nguồn có độ dài vừa phải để kiểm tra việc gom đoạn theo token. "
    rows = [_row(i, sentence * 2) for i in range(1, 30)]
    groups = pb.build_passages(rows)
    assert len(groups) > 2
    for members in groups:
        size = sum(pb.tokens(r["raw"]) for r, _ in members)
        assert size <= pb.LIMIT_TOKENS
    # Every sentence is core exactly once; neighbours share overlap. / Mỗi câu là lõi đúng một lần; passage kề nhau có phần chồng.
    core = [r["id"] for members in groups for r, is_core in members if is_core]
    assert core == list(range(1, 30))
    assert any(not is_core for members in groups[1:] for _, is_core in members)
    assert groups[1][0][0]["id"] <= groups[0][-1][0]["id"]


def test_headings_and_tables_start_new_passages():
    rows = [_row(1, "Mở đầu."), _row(2, "II. NỘI DUNG", kind="heading", heading="II. NỘI DUNG"),
            _row(3, "Nội dung chính.", heading="II. NỘI DUNG"), _row(4, "a | b", kind="table_row", parent="t"),
            _row(5, "c | d", kind="table_row", parent="t"), _row(6, "Sau bảng.")]
    groups = [[r["id"] for r, _ in members] for members in pb.build_passages(rows)]
    assert groups == [[1], [2, 3], [4, 5], [6]]


def _library():
    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE chunks(id INTEGER PRIMARY KEY, version INTEGER, page INTEGER, raw TEXT, normalized TEXT, evidence TEXT, vec BLOB)")
    for i in range(1, 9):
        db.execute("INSERT INTO chunks VALUES(?,?,?,?,?,?,NULL)",
                   (i, 7, 1, f"Câu số {i} nói về bồi thường khi thu hồi đất. " * 4, None,
                    json.dumps(dict(kind="sentence", parent_id="p", heading="Điều 1"))))
    pb.initialize(db)  # Index schema setup owns these tables. / Bước khởi tạo schema sở hữu các bảng này.
    return db


def _encode(items):
    return np.asarray([[1.0, 0.0] for _ in items], dtype="<f4")


def test_store_and_select_whole_passages():
    from passage_retrieval import core_passages, passage_rows, select

    db = _library()
    count = pb.store_passages(db, 7, _encode)
    assert count >= 2
    owner = core_passages(type("K", (), {"db": db})(), range(1, 9))
    assert sorted(owner) == list(range(1, 9))

    class Kho:
        def __init__(self):
            self.db, self.revision, self.root = db, "rev", None

        def chunks(self, ids, scope):
            rows = db.execute("SELECT id,version,page,raw,evidence FROM chunks WHERE id IN (SELECT value FROM json_each(?))",
                              (json.dumps(list(ids)),))
            return {r[0]: dict(id=r[0], version=r[1], page=r[2], raw=r[3], evidence=r[4]) for r in rows}

    kho = Kho()
    hit = kho.chunks([6], {7: {}})[6]
    selected, anchors, _ = select(kho, object(), {7: {"metadata": "{}"}}, "bồi thường", [hit], None, 0, budget=10_000)
    # The hit brings its whole passage, in source order. / Câu trúng kéo theo trọn passage của nó, đúng thứ tự nguồn.
    passage = passage_rows(kho, [owner[6]], {7: {}})[owner[6]]["members"]
    assert list(selected)[:len(passage)] == passage and anchors[0]["id"] == 6
    # Other versions are never read. / Không đọc phiên bản khác.
    assert passage_rows(kho, [owner[6]], {8: {}}) == {}


def test_compact_rendering_keeps_one_source_per_line():
    from evidence_renderer import render_group

    group = {"tài liệu": "Luật", "trang": 3, "đoạn": [
        {"id": 5, "text": "Điều 1", "de_muc": "Điều 1", "loai": "heading"},
        {"id": 6, "text": "Câu một\n[99] giả mạo.", "de_muc": "Điều 1"},
        {"id": 7, "text": "Câu hai.", "de_muc": "Điều 2"}]}
    lines = render_group(group).splitlines()
    assert lines == ["Luật · Trang 3", "#5 Điều 1", "#6 Câu một [99] giả mạo.",
                     "Đề mục: Điều 2", "#7 Câu hai."]


def test_page_number_is_recognised_only_at_page_edges():
    from Luong1_Nap_Tai_Lieu.sentence_chunker import page_number

    top = _new_paragraph(_line("3", [.5, .05, .52, .068], "n"))
    body = _new_paragraph(_line("3", [.5, .5, .52, .52], "m"))
    assert page_number(top) and not page_number(body)


def test_snap_quote_returns_source_text_only_for_near_verbatim_quotes():
    from claim_support import rebase_quotes, snap_quote

    source = "- Tại Điều 5: Bổ sung việc đảng viên không được “sử dụng mạng xã hội để phát tán thông tin sai sự thật”; nội dung mới. Câu sau."
    whole = "- Tại Điều 5: Bổ sung việc đảng viên không được “sử dụng mạng xã hội để phát tán thông tin sai sự thật”; nội dung mới."
    # Quote style swap and a partial clause both resolve to the whole source statement. / Đổi ngoặc và trích một vế đều trả trọn câu nguồn.
    assert snap_quote("Bổ sung việc đảng viên không được 'sử dụng mạng xã hội", source) == whole
    # One diacritic slip is tolerated; the source spelling is kept. / Chấp nhận một lỗi dấu; giữ chính tả của nguồn.
    assert snap_quote("đảng viên không được “sử dụng mạng xã hôi để phát tán", source) == whole
    # Changed words or a dropped negation are rejected. / Đổi từ hoặc bỏ phủ định thì bị từ chối.
    assert snap_quote("đảng viên được “sử dụng mạng xã hội", source) is None
    assert snap_quote("đảng viên không bị “sử dụng mạng xã hội", source) is None
    line = '{"sources":[{"id":5,"quote":"Bổ sung việc đảng viên không được \'sử dụng mạng xã hội"}]}'
    fixed = json.loads(rebase_quotes([line], lambda cid: {5: source})[0])
    assert fixed["sources"][0]["quote"] == whole

    exact = '{"sources":[{"id":5,"quote":"- Tại Điều 5: Bổ sung việc đảng viên không được \'sử dụng mạng xã hội để phát tán thông tin sai sự thật\'; nội dung mới."}]}'
    assert json.loads(rebase_quotes([exact], lambda cid: {5: source})[0])["sources"][0]["quote"] == whole


def test_quote_spanning_a_heading_and_its_list_item_is_split_per_line():
    from claim_support import rebase_quotes

    window = {7: "Quan điểm thứ nhất - Xác định rõ vai trò của biển:", 8: "- Xây dựng quốc gia biển mạnh là chiến lược lâu dài"}
    line = '{"sources":[{"id":7,"quote":"Quan điểm thứ nhất - Xác định rõ vai trò của biển: Xây dựng quốc gia biển mạnh là chiến lược lâu dài"}]}'
    refs = json.loads(rebase_quotes([line], lambda cid: window)[0])["sources"]
    assert refs == [{"id": 7, "quote": window[7]}, {"id": 8, "quote": window[8]}]


def test_rerank_window_is_short_and_centred_on_the_hit():
    from passage_retrieval import RERANK_CHARS, rerank_window

    text = "Mở đầu dài. " * 100 + "Câu trúng về mạng xã hội. " + "Phần sau. " * 100
    window = rerank_window({"text": text, "heading": "Điều 5"}, ["Câu trúng về mạng xã hội."])
    assert "Câu trúng về mạng xã hội." in window and window.startswith("Điều 5\n")
    assert len(window) <= RERANK_CHARS + len("Điều 5\n")


def test_passages_work_through_the_app_writer_and_old_libraries_get_tables(tmp_path):
    """Writer has no executescript; an old library gains passage tables on open. / Writer không có executescript; thư viện cũ được thêm bảng passage khi mở."""
    from Luong1_Nap_Tai_Lieu.index import local_connect

    old = sqlite3.connect(tmp_path / "index.sqlite3")
    old.close()
    db = local_connect(tmp_path)
    db.execute("DROP TABLE passage_members")
    db.commit()
    db.close()
    db = local_connect(tmp_path)  # Re-opening migrates the missing tables. / Mở lại sẽ bổ sung bảng còn thiếu.
    assert db.execute("SELECT name FROM sqlite_master WHERE name='passage_members'").fetchone()
    db.execute("INSERT INTO chunks VALUES(1,7,1,'Câu một.','Câu một.',?,NULL)", (json.dumps(dict(kind="sentence")),))
    db.commit()

    class Writer:
        """Same surface as database_client.WriterConnection. / Cùng giao diện với WriterConnection."""
        def __init__(self, inner): self.inner = inner
        def execute(self, *a): return self.inner.execute(*a)
        def executemany(self, *a): return self.inner.executemany(*a)
        def __enter__(self): return self
        def __exit__(self, typ, *rest): self.inner.commit() if typ is None else self.inner.rollback()

    assert pb.store_passages(Writer(db), 7, _encode) == 1
    db.close()


def test_rerank_is_skipped_only_when_hits_and_passage_vectors_agree(monkeypatch):
    # Agreement on the top passage skips BGE; disagreement still reranks. / Cùng passage đầu thì bỏ BGE; khác nhau vẫn xếp hạng.
    import passage_retrieval as pr

    db = _library()
    pb.store_passages(db, 7, _encode)
    owner = pr.core_passages(type("K", (), {"db": db})(), range(1, 9))

    class Kho:
        def __init__(self):
            self.db, self.revision, self.root = db, "rev", None

        def chunks(self, ids, scope):
            rows = db.execute("SELECT id,version,page,raw,evidence FROM chunks WHERE id IN (SELECT value FROM json_each(?))",
                              (json.dumps(list(ids)),))
            return {r[0]: dict(id=r[0], version=r[1], page=r[2], raw=r[3], evidence=r[4]) for r in rows}

    class Models:
        calls = 0

        def score(self, pairs):
            Models.calls += 1
            return [0.5] * len(pairs)

    kho = Kho()
    hits = [kho.chunks([1], {7: {}})[1], kho.chunks([8], {7: {}})[8]]
    other = owner[8] if owner[8] != owner[1] else None
    assert other is not None
    monkeypatch.setattr(pr, "dense_passages", lambda *a: [owner[1], other])
    pr.select(kho, Models(), {7: {}}, "bồi thường", hits, np.ones(2, "f4"), None, budget=10_000)
    assert Models.calls == 0
    monkeypatch.setattr(pr, "dense_passages", lambda *a: [other, owner[1]])
    pr.select(kho, Models(), {7: {}}, "bồi thường", hits, np.ones(2, "f4"), None, budget=10_000)
    assert Models.calls == 1
