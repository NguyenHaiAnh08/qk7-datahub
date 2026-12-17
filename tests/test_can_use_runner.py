"""Scoring of the can-use answer runner. / Chấm điểm của bộ chạy câu hỏi can-use."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "question_bank"))
from run_can_use import expected_phrases, score  # noqa: E402

DOCS = {"CT": "Chuong trinh hoi nghi.pdf", "KH": "143-KH_0001_dadongdau.pdf"}
CITED = "\n\nTài liệu đã dùng\n[1] Chuong trinh hoi nghi.pdf · phiên bản 3 · trang 1 · đoạn 9"


def test_phrases_and_sources_must_both_match():
    item = {"expected": ["Trần Thanh Lâm"], "evidence": [{"doc": "CT", "page": 1}]}
    assert score(item, "Thưa đồng chí, Trần Thanh Lâm phụ trách. [1]" + CITED, DOCS)["passed"]
    assert not score(item, "Thưa đồng chí, Nguyễn Văn A phụ trách. [1]" + CITED, DOCS)["passed"]
    wrong_source = CITED.replace("Chuong trinh hoi nghi.pdf", "143-KH_0001_dadongdau.pdf")
    assert not score(item, "Thưa đồng chí, Trần Thanh Lâm phụ trách. [1]" + wrong_source, DOCS)["passed"]


def test_absent_and_denied_questions_pass_only_when_refused():
    for expected in (["INSUFFICIENT"], ["DENY"]):
        item = {"expected": expected, "evidence": []}
        assert score(item, "Thưa đồng chí, chưa tìm thấy đủ bằng chứng để trả lời câu hỏi này.", DOCS)["passed"]
        assert not score(item, "Thưa đồng chí, có nội dung. [1]" + CITED, DOCS)["passed"]


def test_mixed_and_compare_expectations_become_phrases():
    assert expected_phrases({"count": 2, "people": ["A", "B"], "minutes": 45}) == ["A", "B", "2", "45"]
    assert expected_phrases([["1"], ["2"], []]) == ["1", "2"]
