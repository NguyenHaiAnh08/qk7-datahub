"""Binary + rescore vector index / Chỉ mục vector nhị phân + chấm lại."""
import numpy as np
import pytest

from storage.binary_index import Searcher, paths, write
from Luong2_Truy_Van.resident_indexes import search


def _vectors(n=400, d=64, seed=3):
    """Clustered unit vectors like sentence embeddings / Vector đơn vị theo cụm giống embedding câu."""
    rng = np.random.default_rng(seed)
    centres = rng.normal(size=(20, d))
    x = centres[rng.integers(0, 20, n)] + rng.normal(scale=.6, size=(n, d))
    return (x / np.linalg.norm(x, axis=1, keepdims=True)).astype("float32")


def test_rescore_matches_exact_search_and_scores(tmp_path):
    """Top hits and scores equal exact float32 inner product. / Kết quả và điểm trùng tích vô hướng float32 chính xác."""
    x = _vectors()
    ids = np.arange(10, 10 + 2 * len(x), 2)
    write(tmp_path, "vectors.faiss", ids, x)
    searcher = Searcher(*paths(tmp_path, "vectors.faiss"))
    assert searcher.d == x.shape[1] and paths(tmp_path, "vectors.faiss")[0].stat().st_size < x.nbytes / 8 + 2048
    overlap = []
    for q in x[:40] + 0.05:
        q = (q / np.linalg.norm(q))[None, :].astype("float32")
        scores, found = searcher.search(q, 10)
        exact = ids[np.argsort(-(x @ q[0]))[:10]]
        overlap.append(len(set(found[0]) & set(exact)) / 10)
        rows = np.searchsorted(ids, found[0])
        assert np.allclose(scores[0], x[rows] @ q[0], atol=1e-5)  # Scores are exact, not Hamming / Điểm là chính xác, không phải Hamming.
        assert list(scores[0]) == sorted(scores[0], reverse=True)
    assert np.mean(overlap) >= .9


def test_registry_uses_binary_index_and_keeps_legacy_graphs(tmp_path):
    """New versions search the binary index; old HNSW versions still work. / Bản mới tìm bằng chỉ mục nhị phân; bản HNSW cũ vẫn chạy."""
    import faiss
    x = _vectors(n=50, d=32)
    new, old = tmp_path / "versions/1", tmp_path / "versions/2"
    new.mkdir(parents=True); old.mkdir(parents=True)
    (new / "vectors.faiss").write_bytes(b"stale")  # Replaced by the binary write / Bị thay bởi lần ghi nhị phân.
    write(new, "vectors.faiss", np.arange(1, 51), x)
    assert not (new / "vectors.faiss").exists()
    graph = faiss.IndexIDMap2(faiss.IndexHNSWFlat(32, 8, faiss.METRIC_INNER_PRODUCT))
    graph.add_with_ids(x, np.arange(101, 151))
    faiss.write_index(graph, str(old / "vectors.faiss"))
    hits, failed = search(tmp_path, [1, 2], x[:1], 4)
    assert failed == 0 and {hits[0][1], hits[1][1]} == {1, 101}
    # Passage graph missing in both forms: skipped, not an error. / Thiếu đồ thị passage: bỏ qua, không lỗi.
    assert search(tmp_path, [1, 2], x[:1], 4, "passages.faiss") == ([], 0)


def test_write_rejects_unsorted_ids(tmp_path):
    with pytest.raises(ValueError):
        write(tmp_path, "vectors.faiss", [3, 2], _vectors(n=2, d=16))
