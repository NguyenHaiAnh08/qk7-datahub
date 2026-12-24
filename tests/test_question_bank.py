"""Question bank shape and scoring. / Cấu trúc bộ câu hỏi và cách chấm."""
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent / "question_bank"
sys.path.insert(0, str(HERE))

from run_bank import score  # noqa: E402

BANK = json.loads((HERE / "questions.json").read_text(encoding="utf-8"))


def test_bank_has_at_least_150_unique_questions_covering_every_kind_and_document():
    items = BANK["questions"]
    assert len(items) >= 150 and len({q["id"] for q in items}) == len(items)
    assert len({q["question"] for q in items}) == len(items)
    counts = {kind: sum(q["kind"] == kind for q in items) for kind in BANK["kinds"]}
    assert all(count >= 4 for count in counts.values()), counts
    assert all(set(q["docs"]) <= set(BANK["documents"]) for q in items)
    assert {d for q in items for d in q["docs"]} == set(BANK["documents"])


def test_scoring_needs_phrases_sources_and_labels():
    docs = BANK["documents"]
    item = dict(kind="numeric", docs=["D2"], must=["5 nhóm quan điểm"])
    good = "Thưa đồng chí, bao gồm 5 nhóm quan điểm chỉ đạo. [1]\n\nTài liệu đã dùng\n[1] " + docs["D2"] + " · phiên bản 7 · trang 4"
    assert score(item, good, docs)["pass"]
    assert not score(item, good.replace("5 nhóm", "năm nhóm"), docs)["pass"]
    assert score(dict(kind="out_of_scope", docs=[], must=[]), "Chưa tìm thấy đủ bằng chứng.", docs)["pass"]
    multi = dict(kind="multi_doc", docs=["D2", "D6"], must=[])
    one = good.replace(docs["D2"], docs["D6"])
    assert not score(multi, one, docs)["pass"]


def test_combined_questions_mix_two_or_three_known_kinds():
    combined = [q for q in BANK["questions"] if q["kind"] == "combined"]
    assert len(combined) >= 4
    assert all(2 <= len(q["mix"]) <= 3 and set(q["mix"]) < set(BANK["kinds"]) - {"combined"} for q in combined)


def test_sampling_takes_at_most_n_questions_per_kind_reproducibly():
    from run_bank import sample

    items = BANK["questions"]
    picked = sample(items, 3, seed=7)
    kinds = {q["kind"] for q in items}
    assert all(sum(q["kind"] == kind for q in picked) == min(3, sum(q["kind"] == kind for q in items)) for kind in kinds)
    assert picked == sample(items, 3, seed=7)


def test_report_summarizes_by_kind_and_names_missing_phrases():
    from report_pdf import build_html, missing, summary_rows

    rows = [dict(id="Q001", kind="numeric", seconds=10, answer="5 nhóm quan điểm [1]", must=True, docs=True, **{"pass": True}),
            dict(id="Q152", kind="combined", seconds=20, answer="Có 5 nhóm.", must=False, docs=True, cited=[],
                 **{"pass": False})]
    assert summary_rows(rows, BANK["kinds"]) == [("numeric", "Số liệu, số lượng", 1, 1, 10.0),
                                                ("combined", BANK["kinds"]["combined"], 0, 1, 20.0)]
    item = next(q for q in BANK["questions"] if q["id"] == "Q152")
    assert missing(item, rows[1]["answer"]) == ["Quan điểm thứ nhất", "Quan điểm thứ năm"]
    body = build_html(rows, BANK, "T", "")
    assert "Có 5 nhóm." in body and "Không đạt" in body and "Thiếu cụm: Quan điểm thứ nhất" in body


def test_time_range_requires_both_endpoints_in_order_and_a_source():
    """Accept equivalent ranges only. / Chỉ nhận khoảng giờ tương đương."""
    from report_pdf import missing

    docs = {"A": "agenda.pdf"}
    item = dict(kind="table", docs=["A"], must=["13h05 - 14h30"])
    source = "\nTài liệu đã dùng\n[1] agenda.pdf · phiên bản 3 · trang 1"
    for span in ("13h05–14h30", "13h05 - 14h30", "từ 13h05 đến 14h30", "13:05 tới 14:30"):
        assert score(item, span + source, docs)["pass"]
        assert not missing(item, span + source)
        assert not score(item, span, docs)["pass"]
    for span in ("14h30 đến 13h05", "13h05 đến 14h31", "13h05 hoặc 14h30",
                 "113h05 - 14h30", "13h05 - 14h300", "13h05", "13h05, 14h30"):
        assert not score(item, span + source, docs)["pass"]
        assert missing(item, span + source) == item["must"]
    assert missing(item, "Xem nguồn" + source + " 13h05 - 14h30") == item["must"]
