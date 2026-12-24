"""Benchmark integrity tests / Kiểm thử tính toàn vẹn bộ đo."""
import json
import sqlite3
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).parent
sys.path[:0] = [str(HERE / "scan_benchmark"), str(HERE / "question_bank")]
import answer_bench as bench  # noqa: E402
from run import check_coverage, summary  # noqa: E402
from run_bank import score  # noqa: E402


def transcript(tmp_path, *rows):
    path = tmp_path / "answers.jsonl"
    path.write_text("\n".join(json.dumps(row) for row in rows), encoding="utf-8")
    return path


def test_audit_physical_pages(tmp_path):
    import pymupdf

    docs, questions = bench.load_bank()
    assert questions["Q070"]["pages"] == [9, 10]
    assert questions["Q152"]["pages"] == [4, 5]
    # Small generated files test bounds without private documents / Kiểm tra biên bằng tệp giả.
    for name in docs.values():
        with pymupdf.open() as pdf:
            pdf.new_page()
            pdf.save(tmp_path / name)
    with pytest.raises(ValueError):
        bench.audit(tmp_path)


@pytest.mark.parametrize("answer", ["", "Thông tin không dẫn nguồn", "Chưa thể sinh câu trả lời",
                                     "Chưa tìm thấy đủ bằng chứng [1]"])
def test_missing_citation_is_not_a_refusal(tmp_path, answer):
    docs, questions = bench.load_bank()
    assert not score(questions["Q137"], answer, docs)["pass"]
    result = bench.measure(transcript(tmp_path, dict(id="Q137", answer=answer, seconds=1)))
    assert result["refusals_out_of_scope"]["hits"] == 0


def test_coverage_and_review_are_separate(tmp_path):
    docs, items = bench.load_bank()
    answer = f"Có 5 nhóm quan điểm. [1]\nTài liệu đã dùng\n[1] {docs['D2']} · phiên bản 2 · trang 4 · đoạn 12"
    rows = [dict(id="Q001", answer=answer, seconds=2, peak_rss_mb=120, review={"complete": True}),
            dict(id="Q137", answer="Thưa đồng chí, chưa tìm thấy đủ bằng chứng.", seconds=1),
            dict(id="Q004", answer="Chưa tìm thấy đủ bằng chứng.", seconds=4),
            dict(id="Q138", answer="Chưa tìm thấy đủ bằng chứng.", seconds=3, error="timeout")]
    result = bench.measure(transcript(tmp_path, *rows))
    assert result["coverage"] == bench.ratio(4, len(items))
    assert result["proxy"] == bench.ratio(2, 4)
    assert result["refusals_in_scope"] == result["refusals_out_of_scope"] == bench.ratio(1, 2)
    assert result["errors"] == ["Q138"]
    assert result["seconds"] == dict(n=4, p50=2, p95=4)
    assert result["peak_rss_mb"] == 120
    assert result["reviewed"]["complete"] == bench.ratio(1, 1)
    assert result["reviewed"]["correct"]["rate"] is None
    assert answer not in json.dumps(result, ensure_ascii=False)


@pytest.mark.parametrize("marker,page", [(2, 4), (1, 5)])
def test_wrong_page_or_unlinked_source(tmp_path, marker, page):
    name = bench.load_bank()[0]["D2"]
    answer = f"Có 5 nhóm quan điểm. [{marker}]\nTài liệu đã dùng\n[1] {name} · phiên bản 2 · trang {page}"
    result = bench.measure(transcript(tmp_path, dict(id="Q001", answer=answer, seconds=1)))
    assert result["proxy"]["hits"] == result["cited_page_coverage"]["hits"] == 0


@pytest.mark.parametrize("change", [dict(seconds=-1), dict(seconds=float("nan")), dict(review={"correct": 1}),
                                    dict(question="wrong"), dict(id="unknown"), dict(peak_rss_mb=0)])
def test_invalid_records(tmp_path, change):
    with pytest.raises(ValueError):
        bench.measure(transcript(tmp_path, dict(dict(id="Q001", answer="a", seconds=1), **change)))


def test_refusal_cannot_be_reviewed_as_correct_on_positive_case(tmp_path):
    row = dict(id="Q004", answer="Chưa tìm thấy đủ bằng chứng.", seconds=1, review={"correct": True})
    with pytest.raises(ValueError):
        bench.measure(transcript(tmp_path, row))


def test_empty_or_duplicate_runs(tmp_path):
    row = dict(id="Q001", answer="", seconds=1)
    for sample in [(), (row, row)]:
        with pytest.raises(ValueError):
            bench.measure(transcript(tmp_path, *sample))


@pytest.mark.parametrize("table", ["page_reads", "extraction_pages", "chunks"])
def test_partial_store_is_not_reported_as_whole_document_cer(table):
    db = sqlite3.connect(":memory:")
    try:
        db.execute(f"CREATE TABLE {table}(version INTEGER, page INTEGER)")
        db.executemany(f"INSERT INTO {table} VALUES (?,?)", [(1, 1), (1, 1), (2, 2), (1, 3)])
        doc = dict(version=1, text_source=table, cer=0.818)
        result = {"doc": {"v1": doc}}
        check_coverage(db, result, {"doc": {"1": {}, "2": {}, "3": {}}})
        assert doc["page_coverage"] == dict(expected=3, found=2, missing=[2], complete=False)
        report = summary({"ocr": result})
        assert "2/3" in report and "INCOMPLETE_PAGE_COVERAGE" in report and "CER" not in report
        full = dict(version=1, text_source=table)
        check_coverage(db, {"doc": {"v1": full}}, {"doc": {"1": {}, "3": {}}})
        assert full["page_coverage"]["complete"] and "error" not in full
    finally:
        db.close()


def test_mixed_sources_respect_version_and_measurement_time():
    db = sqlite3.connect(":memory:")
    try:
        for table in ("page_reads", "extraction_pages"):
            db.execute(f"CREATE TABLE {table}(version INTEGER, page INTEGER)")
        db.execute("INSERT INTO page_reads VALUES (1,1)")
        db.executemany("INSERT INTO extraction_pages VALUES (?,?)", [(1,1), (1,2), (2,3)])
        for count, absent, missing in [(2, [], []), (3, [], [3]), (2, [2], [2])]:
            doc = dict(version=1, text_source="page_reads+extraction_pages", missing_pages=absent)
            check_coverage(db, {"d": {"v": doc}}, {"d": dict.fromkeys(range(1, count + 1))})
            assert doc["page_coverage"]["missing"] == missing
            assert ("error" in doc) == bool(missing)
        with pytest.raises(ValueError, match="Unknown OCR source"):
            check_coverage(db, {"d": {"v": dict(text_source="page_reads+chunks")}}, {"d": {}})
    finally:
        db.close()
