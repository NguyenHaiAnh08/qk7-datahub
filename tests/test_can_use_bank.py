"""Regression checks / Kiểm tra bộ chuẩn và cách chấm bằng chứng."""
import json
import sys
from collections import Counter
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent / "question_bank"))
from can_use_bank import PDF, DOCS, build, sources, evidence
from audit_can_use import blocks, missing, diff


@pytest.mark.skipif(not all((PDF / n).exists() for n in DOCS.values()), reason="Requires can_use PDFs")
def test_bank_coverage():
    docs, pages = sources()
    items = build(pages)
    assert len(items) == len({x["id"] for x in items}) == len({x["question"] for x in items}) == 1100
    assert sorted(Counter(x["group"] for x in items).values()) == [100]*11
    assert {e["doc"] for x in items for e in x["evidence"]} == set(docs)
    for x in items:
        assert x["expected"]
        for e in x["evidence"]:
            raw = pages[e["doc"], e["page"]]
            if e["doc"] not in ("CT", "KH", "QD"):
                assert all(part in raw for part in e["required"])


def test_cross_page_and_gap():
    # A missing hit cannot bridge two extracts / Không nối tắt qua kết quả thiếu.
    rows = [dict(id=1, version=1, page=1, raw="A B", evidence=json.dumps(
        {"source_refs": [{"page": 2, "start": 2}]})),
        dict(id=3, version=1, page=2, raw="D", evidence="{}")]
    data = blocks(rows, {1: "D"}, {1: 0, 3: 2})
    assert not missing([evidence("D", 2, "B", "D")], data)
    assert missing([evidence("D", 1, "B")], data)
    assert missing([evidence("D", 2, "B D")], data)
    assert missing([evidence("D", 2, "B", "C")], data)


def test_exact_preserves_facts():
    assert diff("giá  5%", "giá\n5%")["exact"]
    for wrong in ("gia 5%", "giá 0,5%", "giá 5", "không tăng giá 5%"):
        assert not diff("giá 5%", wrong)["exact"]

