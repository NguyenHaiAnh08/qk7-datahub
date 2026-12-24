"""Regress partial grounded answers when generation lacks citations. / Hồi quy cho phần thông tin trả được khi model không sinh đủ dẫn chứng."""
import json
import sys
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Luong2_Truy_Van"))
sys.path.insert(0, str(ROOT))

import hoi
from models_local import Models


def test_prose_stream_preserves_lines_and_citations(monkeypatch):
    monkeypatch.setattr(Models, "_chunks", lambda *args: iter(["The figure is ", "123 [7]\nNext", " [8]"]))
    assert list(Models(None, None, "dev").stream("", None)) == ["The figure is 123 [7]", "Next [8]"]
    monkeypatch.setattr(Models, "_chunks", lambda *args: iter(["Nguồn [1]\nKết quả [S7", "]"]))
    assert list(Models(None, None, "dev").stream("", None, [7])) == ["Nguồn ［1］", "Kết quả [7]"]


def test_rejects_citation_stubs_and_source_listing():
    snapshot = ({1: {"name": "test.pdf"}}, {7: {"version": 1, "page": 2, "raw": "1. Hình thức tổ chức"}})
    for line in ("(Nguồn: [7])", "[7] Hình thức tổ chức", "1. Hình thức tổ chức [7]"):
        assert hoi.verified_prose(line, object(), None, [7], snapshot) is None


def test_rejects_numbers_not_in_the_cited_source():
    snapshot = ({1: {"name": "test.pdf"}}, {7: {"version": 1, "page": 2, "raw": "Có 125 đại biểu tham dự"}})
    assert hoi.verified_prose("Có 125 đại biểu tham dự [7]", object(), None, [7], snapshot)
    assert not hoi.verified_prose("Có 126 đại biểu [7]", object(), None, [7], snapshot)


def test_a_no_information_claim_is_not_replaced_by_its_quotes():
    """An abstention citing unrelated passages publishes nothing, so the answer says nothing was found.
    Câu "không có thông tin" dẫn đoạn không liên quan thì không công bố gì, để câu trả lời báo chưa tìm thấy."""
    raw = "1. Mục đích: Tổ chức kho tài liệu PDF nội bộ để tìm kiếm và tra cứu thông tin."
    snapshot = ({1: {"name": "test.pdf"}}, {7: {"version": 1, "page": 1, "raw": raw}})
    claim = json.dumps({"text": "Tài liệu không có thông tin về mức phụ cấp đi công tác nước ngoài.",
                        "sources": [{"id": 7, "quote": raw}]}, ensure_ascii=False)
    assert hoi.verified_prose(claim, object(), None, [7], snapshot) is None
    # A wrong figure still falls back to the faithful quote. / Số sai vẫn được thay bằng nguyên văn đúng nguồn.
    wrong = json.dumps({"text": "Có 126 đại biểu tham dự.", "sources": [{"id": 7, "quote": raw}]}, ensure_ascii=False)
    published = hoi.verified_prose(wrong, object(), None, [7], snapshot)
    assert published and raw in published[0]


def test_adaptive_profiles_and_offline_endpoint(monkeypatch):
    import pytest
    from runtime_support import rag_policy

    for profile in ("cpu", "light", "balanced"):
        monkeypatch.setattr(rag_policy, "hardware", lambda: profile)
        simple = rag_policy.budget()
        complex_turn = rag_policy.budget(True)
        assert simple.rerank == 0 and simple.evidence < complex_turn.evidence
        assert ("num_gpu" in simple.options()) == (profile == "cpu")
        assert complex_turn.rerank == (12 if profile == "balanced" else 0)


def test_search_keeps_fts_results_if_vector_versions_are_incompatible():
    import numpy as np

    kho = hoi.Kho.__new__(hoi.Kho)
    kho.revision = "current"
    row = {"id": 3}
    kho.chunks = lambda ids, scope: {3: row} if 3 in ids else {}
    known = {1: {"metadata": '{"embedding":"old"}'}}
    assert kho.search("abc", known, np.zeros((1, 4), dtype="float32"), [], lexical=[row]) == [row]


def test_direct_facts_join_ocr_lines_and_preserve_the_responsible_unit():
    import sqlite3

    with sqlite3.connect(":memory:") as db:
        db.execute("CREATE TABLE chunks(id,version,page,raw)")
        db.executemany("INSERT INTO chunks VALUES(?,1,?,?)", [
            (1, 2, "1. Hình thức tổ chức"),
            (2, 2, "- Hội nghị trực tiếp kết hợp trực tuyến toàn quốc (điểm cầu chính tại phòng họp"),
            (3, 2, "A, tòa nhà B, số 0] đường C, Hà Nội). Phát trực tiếp trên các kênh, sóng"),
            (4, 2, "của Đài A và các nền tảng số."),
            (5, 6, "1. Ban Tổ chức"),
            (6, 6, "- Chỉ đạo Đài A phát trực tiếp"),
            (7, 6, "trên kênh, sóng và các nền tảng số."),
        ])
        store = SimpleNamespace(db=db, chunks=lambda ids, scope: dict.fromkeys(ids))
        pages = [{"version": 1, "page": page} for page in (2, 6)]
        place, = hoi.direct_facts(store, {1: {}}, pages, "Hình thức nào và điểm cầu chính ở đâu?")
        channels, lead = hoi.direct_facts(store, {1: {}}, pages, "Kênh nào và đơn vị nào chỉ đạo phát trực tiếp?")
        # Preserve the OCR source, never silently delete a suspected address error.
        # Giữ nguyên nguồn OCR, không tự xóa số nhà nghi lỗi.
        assert place[1] == [2, 3] and "số 0]" in place[0] and "đường C" in place[0]
        assert channels[1] == [3, 4] and "Đài A và các nền tảng số." in channels[0]
        assert lead[1] == [5, 6] and "Ban Tổ chức được giao chỉ đạo" in lead[0]


def test_named_document_uses_unique_title_number_or_key():
    docs = {
        1: {"doc":"bien-ban-17", "name":"Biên bản nghiệm thu.pdf", "metadata":'{"number":"17/QĐ"}'},
        2: {"doc":"de-an-2", "name":"Đề án đào tạo.pdf"},
        3: {"doc":"chuyen-de", "name":"1. Chuyen de ve doi moi mo hinh phat trien Viet Nam.pdf"},
    }
    assert hoi.named_document("Tóm tắt Biên bản nghiệm thu", docs) == "bien-ban-17"
    assert hoi.named_document("Nội dung tổng quát của 17/QĐ", docs) == "bien-ban-17"
    assert hoi.named_document("Đối chiếu Đề án đào tạo và bien-ban-17", docs) is None
    assert hoi.named_document("Tóm tắt nội dung", docs) is None
    question = "Tài liệu Chuyen de doi moi mo hinh phat trien Viet Nam có nội dung gì?"
    assert hoi.named_document(question, docs) == "chuyen-de"
    assert hoi.asks_about_named_file(question)
    assert not hoi.asks_about_named_file("Tài liệu trong kho có nội dung gì?")


def test_inventory_matches_status_and_access(tmp_path):
    from contextlib import closing
    from Luong1_Nap_Tai_Lieu.index import connect

    config = tmp_path / "config.json"
    config.write_text('{"data":".","embedding":"test","embedding_revision":"test"}')
    with closing(connect(tmp_path)) as db, db:
        db.executemany("INSERT INTO versions(doc,name,acl,metadata,status) VALUES(?,?,?,?,?)", [
            ("draft", "draft.pdf", '["a"]', '{}', "READY"),
            ("draft", "draft.pdf", '["a"]', '{}', "QUEUED"),
            ("report", "report.pdf", '["a"]', '{}', "READY"),
            ("scan", "scan.png", '["a"]', '{}', "RUNNING"),
            ("failed", "failed.pdf", '["a"]', '{}', "FAILED"),
            ("hidden", "hidden.pdf", '["b"]', '{}', "QUEUED"),
        ])
    store = hoi.Kho(config, SimpleNamespace(acl=["a"], doc=None, date=None, number=None))
    with closing(store.db):
        rows = store.inventory()
    assert hoi.inventory_answer("Có bao nhiêu tài liệu?", rows).startswith("Có 4 tài liệu")
    pending = hoi.inventory_answer("Có bao nhiêu tài liệu chưa READY?", rows)
    assert pending.startswith("Có 3 tài liệu chưa READY") and "hidden" not in pending and "report" not in pending
    assert hoi.inventory_answer("Có bao nhiêu tệp PDF READY?", rows).startswith("Có 1 tài liệu READY (PDF)")
    assert "- failed · xử lý thất bại" in hoi.inventory_answer("Liệt kê tài liệu bị lỗi", rows)
    assert "scan" in hoi.inventory_answer("Đếm văn bản đang được xử lý", rows)
    assert not hoi.re.search(hoi.DOCUMENT_QUERY, "Tài liệu này có bao nhiêu chương?")


def test_partial_and_fallback(monkeypatch, tmp_path, capsys):
    text = "Folio code 123."
    item = dict(id=7, version=1, page=1, text=text)
    sources = {7: dict(id=7, version=1, page=1, raw=text, evidence="{}")}
    scope = {1: {"doc":"Folio", "metadata":"{}"}}

    class Store:
        embedding = "test"
        gguf_embedding = None

        def __init__(self, *args):
            pass

        def scope(self):
            return scope

        def chunks(self, ids, allowed):
            return {cid:sources[cid] for cid in ids if cid in sources and allowed}

    lines = ["Folio code 123. [7]", "[THIẾU]"]
    class Model:
        def __init__(self, *args, **kwargs):
            pass

        def vector(self, q):
            import numpy as np
            return np.ones((1, 4))

        def token_count(self, text):
            return len(text.split())

        def stream(self, *args):
            yield from lines

    score = {7:.9}
    monkeypatch.setattr(hoi, "Models", Model)
    monkeypatch.setattr(hoi, "Kho", Store)
    monkeypatch.setattr(hoi, "gather", lambda *args, **kwargs: ([item], score))
    monkeypatch.setenv("RAG_FLOW_HISTORY", str(tmp_path/"history.db"))
    args = SimpleNamespace(question="Folio code and year?", mode="search", image=None, date=None,
                           number=None, config=tmp_path/"settings", open=None, doc=None, user="u",
                           session="s", acl=["a"], rules=None, model="m", models=tmp_path, profile="dev")
    hoi.execute(args)
    partial = capsys.readouterr().out
    assert "Về nội dung đồng chí hỏi: “Folio code and year”, tôi tìm được trong tài liệu như sau:\n\nFolio code 123. [1]" in partial and "Thông tin tìm được mới trả lời một phần" not in partial
    assert "Tài liệu đã dùng\n[1] Folio · phiên bản 1 · trang 1 · đoạn 7" in partial
    lines.clear()
    hoi.execute(args)
    assert "chưa tìm thấy đủ bằng chứng" in capsys.readouterr().out
    score[7] = .02
    hoi.execute(args)
    assert text not in capsys.readouterr().out

    # Use the full retrieval budget to place both claims in one prompt. / Một lượt tìm dùng đủ ngân sách để đưa cả hai ý vào cùng prompt.
    year = "Recorded in 2025"
    sources[8] = dict(id=8, version=1, page=2, raw=year, evidence="{}")
    searches = []
    def supplement(*args, **kwargs):
        searches.append(args[5])
        return [item, dict(id=8, version=1, page=2, text=year),
                dict(id=99, version=2, page=1, text="Đoạn đã mất quyền")], {7:.9, 8:.9, 99:.9}

    prompts = []

    def stream(self, prompt, image, ids):
        prompts.append(prompt)
        assert set(ids) == {7, 8} and "Đoạn đã mất quyền" not in prompt
        assert text in prompt and year in prompt
        yield "Folio code 123. [7]"
        yield "Folio code 123. [7]"
        yield "# I. Nội dung"
        yield "## Mục trống"
        yield "## Năm ghi nhận"
        yield "### Kinh phí đã tăng gấp đôi"
        yield "  - Recorded in 2025 [8]"
        yield "Unsupported attribution 2025 [7]"
        yield "Dòng ngoài nguồn cần bỏ khỏi câu trả lời."

    monkeypatch.setattr(hoi, "gather", supplement)
    monkeypatch.setattr(Model, "stream", stream)
    hoi.execute(args)
    full = capsys.readouterr().out
    assert "tôi tìm được trong tài liệu như sau:\n\nFolio code 123. [1]" in full
    assert len(prompts) == 1
    assert searches == [8] and full.casefold().count("folio code 123") == 1
    assert "# I. Nội dung\n## Năm ghi nhận\n  - Recorded in 2025 [2]" in full
    assert "Mục trống" not in full
    assert "Kinh phí đã tăng gấp đôi" not in full
    assert "Dòng ngoài nguồn" not in full
    assert "[1] Folio · phiên bản 1 · trang 1 · đoạn 7" in full
    assert "[2] Folio · phiên bản 1 · trang 2 · đoạn 8" in full
    assert "Unsupported attribution" not in full and "Thông tin tìm được mới trả lời một phần" not in full
    assert "[7]" not in full and "[8]" not in full
    assert hoi.verified_prose("Wrong source [88]. Correct source [7]", Store(), None, [7]) is None

    # Empty token-limited generation must fall back using the complete section. / Model có thể hết token mà không trả văn bản. Phần dự phòng phải dùng đủ đề mục.
    purpose = ["Tổ chức hội nghị", "Thống nhất cao về nhận thức và hành động.",
               "Cụ thể hóa nghị quyết thành kế hoạch thực hiện."]
    section = []
    for cid, value in enumerate(purpose, 20):
        sources[cid] = dict(id=cid, version=1, page=1, raw=value, evidence="{}")
        section.append(dict(id=cid, version=1, page=1, text=value))
    section[0]["purpose_ids"] = [20, 21, 22]
    monkeypatch.setattr(hoi, "gather", lambda *a, **k: ([item, *section], {7:.99,20:.9}))
    monkeypatch.setattr(Model, "stream", lambda *a: iter(()))
    args.question = "Mục đích của việc tổ chức hội nghị là gì?"
    hoi.execute(args)
    fallback = capsys.readouterr().out
    assert purpose[1] in fallback and purpose[2] in fallback
    assert "Trích nguồn:" not in fallback and "một phần" not in fallback


def test_verify_rejects_wrong_time_and_accepts_equal_notation():
    source = {7: {"version":1, "page":2, "raw":"Từ 09h45 ngày 29/7/2026"}}
    snapshot = {1: {"doc":"143-KH.pdf"}}, source
    assert hoi.verified_prose("Từ 09:45 ngày 29 tháng 7 năm 2026 [7]", object(), None, [7], snapshot)
    assert not hoi.verified_prose("Lúc 10h00 ngày 29/7/2026 [7]", object(), None, [7], snapshot)
    assert not hoi.verified_prose("Lúc 09h45 ngày 28/7/2026 [7]", object(), None, [7], snapshot)


def test_prompt_groups_pages_in_order_and_preserves_distinct_source_ids():
    rows = [
        {"id":7, "page":3, "text":"Phần tiếp theo"},
        {"id":5, "page":2, "text":"Khung giờ"},
        {"id":6, "page":2, "text":"Khung  giờ"},
        {"id":4, "page":2, "text":"Chương trình"},
    ]
    _, context, ids = hoi.prompt_evidence(
        [dict(row, doc="143-KH.pdf", version=1) for row in rows], len, 500)
    assert ids == [4, 5, 6, 7]
    assert [group["trang"] for group in context] == [2, 3]


def test_agenda_links_keep_cross_page_topics_and_stop_at_gaps():
    groups = [
        {"tài liệu":"a.pdf", "trang":2, "đoạn":[
            {"id":10, "text":"- Từ 09h45 - 10h20 (35 phút)"},
            {"id":11, "text":"+ Chuyên đề 6 Luật đất đai"},
        ]},
        {"tài liệu":"a.pdf", "trang":3, "đoạn":[
            {"id":12, "text":"3"}, {"id":13, "text":"+ Chuyên đề 7 Bảo vệ môi trường"},
            {"id":18, "text":"+ Chuyên đề 9 Không liên tiếp"},
        ]},
    ]
    assert hoi.agenda_links(groups) == {10: [11, 13]}


def test_purpose_heading_expands_beyond_neighbor_radius():
    import sqlite3
    from contextlib import closing
    from evidence import purpose_section

    with closing(sqlite3.connect(":memory:")) as db:
        db.execute("CREATE TABLE chunks(id, version, page, raw)")
        texts = ["Tên hội nghị", "1. Mục đích", "Tổ chức hội nghị", "nhằm thống nhất nhận thức",
                 "và hành động", "cụ thể hóa thành kế hoạch", "tăng trách nhiệm thực hiện", "2. Yêu cầu"]
        db.executemany("INSERT INTO chunks VALUES(?,1,1,?)", enumerate(texts, 1))
        store = SimpleNamespace(db=db)
        ranked = [{"id":3, "version":1, "page":1}]
        assert purpose_section(store, ranked, "Mục đích tổ chức là gì?") == [3, 4, 5, 6, 7]
        assert purpose_section(store, ranked, "Hội nghị diễn ra khi nào?") == []
