"""Rank fusion in Kho.search: BM25 + HNSW + source hints. / Hợp nhất thứ hạng trong Kho.search: BM25, HNSW và gợi ý nguồn.

Replaces the RRF checks of the retired test_core.py. / Thay cho phần kiểm RRF của test_core.py đã ngừng dùng.
"""
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Luong2_Truy_Van"))
sys.path.insert(0, str(ROOT))

from Luong2_Truy_Van import kho as kho_module  # noqa: E402
from Luong2_Truy_Van.kho import Kho  # noqa: E402

VECTOR = np.zeros((1, 4), dtype="float32")
SCOPE = {1: {"metadata": '{"embedding":"current"}'}}


def store(monkeypatch, dense):
    """A Kho with a fake chunk table and a dense channel returning `dense` as (score, id) pairs. / Kho giả với bảng đoạn và kênh dense trả `dense` dạng (điểm, id)."""
    kho = Kho.__new__(Kho)
    kho.revision, kho.root = "current", None
    kho.chunks = lambda ids, scope: {cid: {"id": cid} for cid in ids}
    monkeypatch.setattr(kho_module, "available", lambda: False)
    monkeypatch.setattr(kho_module, "dense_search", lambda *args: (dense, 0))
    return kho


def ids(rows):
    return [row["id"] for row in rows]


def test_chunk_found_by_both_channels_beats_a_single_channel_winner(monkeypatch):
    kho = store(monkeypatch, [(.9, 7), (.8, 5)])
    # 1 tops BM25 only; 5 is second in both channels. / 1 đứng đầu BM25; 5 đứng thứ hai ở cả hai kênh.
    assert ids(kho.search("q", SCOPE, VECTOR, [], lexical=[{"id": 1}, {"id": 5}], limit=8))[0] == 5


def test_hints_only_fill_after_fused_results_and_do_not_repeat(monkeypatch):
    kho = store(monkeypatch, [(.9, 2)])
    # 1 and 2 tie at rank 1 in their own channel, so BM25 order decides; hint 2 is not repeated. / 1 và 2 cùng hạng 1 ở kênh riêng nên thứ tự BM25 quyết định; gợi ý 2 không lặp lại.
    assert ids(kho.search("q", SCOPE, VECTOR, [9, 2], lexical=[{"id": 1}], limit=8)) == [1, 2, 9]


def test_limit_applies_after_hints(monkeypatch):
    kho = store(monkeypatch, [])
    assert len(kho.search("q", SCOPE, VECTOR, [7, 8, 9], lexical=[{"id": 1}, {"id": 2}], limit=3)) == 3


def test_dense_failure_marks_result_incomplete_but_keeps_lexical(monkeypatch):
    kho = store(monkeypatch, [])

    def broken(*args):
        raise RuntimeError("index missing")

    monkeypatch.setattr(kho_module, "dense_search", broken)
    assert ids(kho.search("q", SCOPE, VECTOR, [], lexical=[{"id": 4}])) == [4]
    assert kho.dense_incomplete


def test_versions_built_by_another_encoder_are_not_searched(monkeypatch):
    called = []
    kho = store(monkeypatch, [])
    monkeypatch.setattr(kho_module, "dense_search", lambda root, versions, *args: called.append(versions) or ([], 0))
    kho.search("q", {1: {"metadata": '{"embedding":"old"}'}}, VECTOR, [], lexical=[{"id": 6}])
    assert called == [] and kho.dense_incomplete


def test_approximate_search_runs_only_when_asked_and_only_for_unknown_words():
    """Exact hits pass through untouched while every word is known; a damaged word opens the approximate channel.
    Kết quả chính xác giữ nguyên khi mọi chữ đều có trong kho; chữ hỏng mới mở kênh gần đúng."""
    from retrieval_store import library

    kho = library([("a.pdf", ["doc"], [(1, "Kế hoạch đào tạo cán bộ", None), (2, "Báo cáo tài chính", None)])])
    scope, calls = kho.scope(), []
    trigram = kho.trigram
    kho.trigram = lambda *args: calls.append(args) or trigram(*args)
    look = lambda q, fuzzy: ids(kho.search(q, scope, None, [], limit=8, fuzzy=fuzzy))
    assert look("kế hoạch đào tạo", True) == look("kế hoạch đào tạo", False) == [1] and not calls
    assert look("kxxhoach dqotqo", False) == [] and not calls
    look("kxxhoach dqotqo", True)
    assert len(calls) == 1


def test_an_exact_hit_past_the_limit_returns_when_the_vector_channel_agrees(monkeypatch):
    """The candidate limit must not hide a page both channels know. / Giới hạn ứng viên không được giấu trang mà cả hai kênh đều biết."""
    from retrieval_store import library

    kho = library([("a.pdf", ["doc"], [(n, "Báo cáo tài chính " + "bổ sung " * n, None) for n in range(1, 8)])])
    kho.vector_scope = lambda scope, fingerprint: {1: {"metadata": '{"embedding":"current"}'}}
    monkeypatch.setattr(kho_module, "available", lambda: False)
    ranked = ids(kho.lexical("báo cáo tài chính", kho.scope(), 7))
    past = ranked[4]
    monkeypatch.setattr(kho_module, "dense_search", lambda *args: ([(.9, 99), (.8, past)], 0))
    exact = kho.lexical("báo cáo tài chính", kho.scope(), 3)
    assert past not in ids(exact)
    assert ids(kho.search("báo cáo tài chính", kho.scope(), VECTOR, [], lexical=exact, limit=3, fuzzy=True))[0] == past
    # Rows of another question never leak in. / Kết quả của câu khác không lẫn vào.
    kho.lexical("bổ sung", kho.scope(), 3)
    assert ids(kho.search("báo cáo tài chính", kho.scope(), VECTOR, [], lexical=exact, limit=3, fuzzy=True))[0] != past


def test_trigram_index_tolerates_ocr_typo_and_d_bar(tmp_path):
    """The trigram table matches a one-character OCR error and folds đ to d. / Bảng trigram khớp lỗi OCR một ký tự và đổi đ thành d."""
    import sqlite3

    from Luong1_Nap_Tai_Lieu.search_fields import initialize_trigram

    db = sqlite3.connect(tmp_path / "t.sqlite3")
    db.executescript("""CREATE TABLE versions(id INTEGER PRIMARY KEY,name,metadata);
        CREATE TABLE chunks(id INTEGER PRIMARY KEY,version,normalized,raw,evidence);
        INSERT INTO versions VALUES(1,'doc','{}');
        INSERT INTO chunks VALUES(1,1,'Kế hoạch đào tạo cán bộ','Kế hoạch đào tạo cán bộ',''),
                                 (2,1,'Báo cáo tài chính','Báo cáo tài chính','');""")
    initialize_trigram(db)
    if not db.execute("SELECT 1 FROM sqlite_master WHERE name='search_trigram'").fetchone():
        return  # SQLite < 3.45: feature disabled by design. / SQLite cũ: tính năng tắt theo thiết kế.
    hit = lambda text: [r[0] for r in db.execute("SELECT rowid FROM search_trigram WHERE search_trigram MATCH ?", (text,))]
    assert hit('"dao"') == [1]
    assert hit('"tai"') == [2] and hit('"chi"') == [2]
    db.execute("UPDATE chunks SET normalized='Quyết định mới' WHERE id=2")
    assert hit('"tai"') == [] and hit('"qui"') == [] and hit('"quy"') == [2]
