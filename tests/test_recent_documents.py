"""Just-ingested documents kept in RAM / Tài liệu vừa nạp giữ trong RAM."""
from contextlib import closing
from types import SimpleNamespace

from Luong1_Nap_Tai_Lieu.index import connect
from Luong2_Truy_Van import recent_documents
from Luong2_Truy_Van.recent_documents import RecentDocuments
from runtime_support.ram_cache import ByteLRU


def library(tmp_path, status="READY"):
    """Two versions, one passage each / Hai phiên bản, mỗi bản một passage."""
    with closing(connect(tmp_path)) as db, db:
        for v in (1, 2):
            db.execute("INSERT INTO versions(id,doc,name,status) VALUES(?,?,?,?)", (v, f"d{v}", f"{v}.pdf", status))
            db.execute("INSERT INTO chunks(id,version,page,raw,evidence) VALUES(?,?,1,?,'{}')", (v * 10, v, f"Câu {v}"))
            db.execute("INSERT INTO passages(id,version,heading,text) VALUES(?,?,?,?)", (v * 100, v, "Mục", f"Đoạn {v}"))
            db.execute("INSERT INTO passage_members VALUES(?,?,1)", (v * 10, v * 100))
            folder = tmp_path / "versions" / str(v)
            folder.mkdir(parents=True)
            (folder / "manifest.json").write_text("{}", encoding="utf-8")
    return RecentDocuments(tmp_path, ByteLRU())


def test_warm_serves_rows_only_for_allowed_versions(tmp_path):
    docs = library(tmp_path)
    assert docs.warm(1) > 0
    assert docs.lookup("chunks", [10, 20], [1, 2]) == {10: dict(id=10, version=1, page=1, raw="Câu 1", evidence="{}")}
    # Version 1 outside the scope: nothing leaks. / Phiên bản 1 ngoài phạm vi: không lộ dữ liệu.
    assert docs.lookup("chunks", [10], [2]) == {}
    assert docs.lookup("passages", [100], [1])[100]["members"] == [10]
    assert docs.lookup("core", [10]) == {10: 100}


def test_changed_or_unpublished_version_is_not_served(tmp_path):
    docs = library(tmp_path)
    docs.warm(1)
    (tmp_path / "versions" / "1" / "manifest.json").write_text('{"x": 1}', encoding="utf-8")
    assert docs.lookup("chunks", [10], [1]) == {}
    pending = library(tmp_path / "other", status="RUNNING")
    assert pending.warm(1) == 0


def test_query_reads_ram_first_then_sqlite(tmp_path, monkeypatch):
    from Luong2_Truy_Van.kho import Kho

    library(tmp_path)
    calls = []
    monkeypatch.setattr(recent_documents, "from_ram",
                        lambda kind, ids, versions=None: calls.append(list(ids)) or
                        {10: dict(id=10, version=1, page=1, raw="từ RAM", evidence="{}")})
    kho = Kho.__new__(Kho)
    import sqlite3
    kho.db = sqlite3.connect(tmp_path / "index.sqlite3")
    kho.db.row_factory = sqlite3.Row
    rows = kho.chunks([10, 20], {1: {}, 2: {}})
    assert rows[10]["raw"] == "từ RAM" and rows[20]["raw"] == "Câu 2" and calls == [[10, 20]]
    kho.db.close()


def test_worker_falls_back_without_model_process(monkeypatch):
    monkeypatch.delenv("RAG_MODEL_PORT", raising=False)
    assert recent_documents.from_ram("chunks", [1], [1]) == {}
    assert recent_documents.warm_later(1) == 0
