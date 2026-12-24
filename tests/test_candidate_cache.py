"""The cached candidate list must not change the evidence. / Danh sách ứng viên trong cache không được làm đổi bằng chứng."""
from types import SimpleNamespace

import pytest

from retrieval_store import library

ROWS = [dict(raw=text) for text in (
    "Kế hoạch bảo dưỡng tàu cá ban hành năm 2031, có số hiệu 77/KH-CC.",
    "Kế hoạch bảo dưỡng tàu cá do Chi cục Thủy sản chủ trì.",
    "Bao bì của lưới đánh cá phải khô ráo.")]
MORE = [dict(raw=f"Kế hoạch bảo dưỡng tàu cá đợt {n} do tổ {n} thực hiện.") for n in range(1, 6)]
MARKED, PLAIN = "Kế hoạch bảo dưỡng tàu cá ban hành năm 2031?", "Ke hoach bao duong tau ca ban hanh nam 2031?"


def harbour(*others):
    return library([("a.pdf", ["doc"], [(n, row["raw"], None) for n, row in enumerate(ROWS + MORE, 1)]), *others])


class Cache(dict):
    def get(self, tier, key):
        return super().get((tier, key))

    def put(self, tier, key, value):
        self[tier, key] = value


def ask(kho, question, cache, *, dense, reading):
    """One retrieval through the real `gather`; returns the evidence and what the prompt packer would get.
    Một lượt truy xuất qua `gather` thật; trả bằng chứng và phần bộ đóng gói prompt sẽ nhận."""
    import part_retrieval
    from evidence import gather
    from evidence_plan import plan_evidence

    scored = set()

    def score(pairs):
        scored.update(text for text, _ in pairs)
        return [1.0 / place for place, _ in enumerate(pairs, 1)]

    def vector(text):
        reading.add(text)
        raise RuntimeError("no index here")    # The keyword route goes on. / Tuyến từ khóa vẫn chạy tiếp.

    found, relevance = {}, {}
    part_retrieval.retrieve_parts(
        [question], [question], kho=kho, models=SimpleNamespace(vector=vector, score=score, reranking=True),
        a=SimpleNamespace(doc="", rules=False), q=question, plan=SimpleNamespace(comparison=False), intent=None, scope=kho.scope(),
        mode="search", overview=False, complex_query=dense, policy=SimpleNamespace(candidates=8, evidence=500, rerank=0, profile="thử"),
        prefix="t", cache=cache, evidence_by_part=found, relevance=relevance, facts=[], gather=gather)
    assert scored <= {question}
    items = list(found[question].values())
    return items, relevance, plan_evidence(kho, items, ["fact"], question)


@pytest.mark.parametrize("question", [MARKED, PLAIN])
def test_a_cached_list_gives_the_same_evidence(question, monkeypatch):
    import part_retrieval
    hits = []
    monkeypatch.setattr(part_retrieval, "report", lambda name, data: hits.append(data["Tầng"]) if name == "Cache RAG" else None)
    kho, cache, first, second = harbour(), Cache(), set(), set()
    fresh = ask(kho, question, cache, dense=False, reading=first)
    assert [tier for tier, _ in cache] == [3]    # One document and clear words: this route is the one cached. / Một tài liệu, chữ rõ: đúng tuyến có lưu.
    again = ask(kho, question, cache, dense=False, reading=second)
    assert again == fresh and second == first == set() and hits == ["L3"]
    # The vector route never starts from a list made without vectors. / Tuyến có vector không dùng lại danh sách lập khi không có vector.
    alone, reused = ask(harbour(), question, Cache(), dense=True, reading=set()), ask(kho, question, cache, dense=True, reading=set())
    assert reused == alone and hits == ["L3"]    # No hit is claimed for a list left aside. / Không báo trúng cho danh sách không dùng.


def test_a_fact_settled_by_keywords_never_opens_the_cache(monkeypatch):
    import part_retrieval
    monkeypatch.setattr(part_retrieval, "presenter_fact", lambda *_: [("dữ kiện", [1], None)])
    cache = SimpleNamespace(get=lambda *_: pytest.fail("cache opened"), put=lambda *_: None)
    items, _, _ = ask(harbour(), PLAIN, cache, dense=False, reading=set())
    assert items == []


def test_a_cached_list_is_checked_against_the_document_asked():
    kho, cache = harbour(), Cache()
    ask(kho, PLAIN, cache, dense=False, reading=set())
    key, = cache
    kho.db.execute("INSERT INTO versions VALUES(9,'c','c.pdf','{}','READY','[\"doc\"]','')")
    kho.db.execute("INSERT INTO chunks(id,version,page,raw,normalized,evidence) VALUES(99,9,1,'Đoạn lạ','Đoạn lạ','{}')")
    cache[key] = [*cache[key], 99]    # A row outside the scope voids the list. / Một hàng ngoài phạm vi làm danh sách mất hiệu lực.
    items, _, _ = ask(kho, PLAIN, cache, dense=False, reading=set())
    assert items and 99 not in [item["id"] for item in items] and 99 not in cache[key]
