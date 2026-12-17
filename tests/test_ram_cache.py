"""Experimental retrieval RAM cache / Cache RAM truy xuất (thử nghiệm)."""
from runtime_support.ram_cache import MAX_BYTES, ByteLRU, cached_scores, cached_vectors


def test_budget_is_capped_and_oldest_entries_go_first():
    assert ByteLRU(10 * MAX_BYTES).max_bytes == MAX_BYTES
    cache = ByteLRU(300)
    for name in "abc":
        cache.put(name, name, 36)  # 100 bytes each with overhead. / 100 byte mỗi mục kể cả phần phụ.
    assert cache.get("a") == "a"  # "a" is now the newest. / "a" thành mục mới nhất.
    cache.put("d", "d", 36)
    assert cache.get("b") is None and cache.get("a") == "a" and cache.bytes <= 300
    cache.put("huge", "x", 10_000)
    assert cache.get("huge") is None


def test_rerank_scores_computed_once_per_exact_pair():
    cache, calls = ByteLRU(), []

    def compute(pairs):
        calls.append(list(pairs))
        return [len(p) / 100 for _, p in pairs]

    pairs = [("hỏi", "đoạn một"), ("hỏi", "đoạn hai")]
    first = cached_scores(cache, pairs, compute)
    again = cached_scores(cache, pairs + [("hỏi", "đoạn ba mới")], compute)
    assert again[:2] == first and calls[1] == [("hỏi", "đoạn ba mới")]
    # Edited passage text is a different key: never a stale score. / Đoạn đã sửa là khóa khác: không dùng điểm cũ.
    cached_scores(cache, [("hỏi", "đoạn một (sửa)")], compute)
    assert len(calls) == 3


def test_query_vectors_reused_by_model_and_text():
    cache, calls = ByteLRU(), []
    compute = lambda texts: calls.append(texts) or [[1.0, 0.0] for _ in texts]
    assert cached_vectors(cache, "m", ["câu hỏi"], compute) == [[1.0, 0.0]]
    cached_vectors(cache, "m", ["câu hỏi"], compute)
    cached_vectors(cache, "other", ["câu hỏi"], compute)
    assert len(calls) == 2
