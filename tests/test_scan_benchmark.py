"""Metrics and readers of tests/scan_benchmark. / Chỉ số và bộ đọc của tests/scan_benchmark."""
import random
import sqlite3
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent / "scan_benchmark"
sys.path.insert(0, str(HERE))

import degrade  # noqa: E402
import metrics  # noqa: E402
import ocr_bench  # noqa: E402
import prepare_store  # noqa: E402
import retrieval_bench  # noqa: E402


def plain_distance(a, b):
    previous = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        row = [i]
        for j, y in enumerate(b, 1):
            row.append(min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (x != y)))
        previous = row
    return previous[-1]


def test_levenshtein_matches_plain_dynamic_programming():
    rng = random.Random(7)
    for _ in range(200):
        a = "".join(rng.choices("abcđé 12", k=rng.randint(0, 20)))
        b = "".join(rng.choices("abcđé 12", k=rng.randint(0, 20)))
        assert metrics.levenshtein(a, b) == plain_distance(a, b)
    assert metrics.levenshtein(["a", "b", "c"], ["a", "c"]) == 1


def test_cer_ignores_layout_whitespace_but_not_a_wrong_digit():
    assert metrics.cer("Số 143 - KH/BTGDVTW\nngày 17", "Số  143 - KH/BTGDVTW ngày 17") == 0
    assert metrics.cer("năm 2026", "năm 2O26") == pytest.approx(1 / 8)


def test_field_recall_counts_each_wrong_character_in_a_critical_field():
    ref = "Số 143 - KH/BTGDVTW. Hà Nội, ngày 17 tháng 7 năm 2026. Ông Nguyễn Thanh Nghị trình bày lúc 8h30 với 1.250 đại biểu"
    hyp = ref.replace("2026", "202G").replace("1.250", "1.2SO")
    found = metrics.field_recall(ref, hyp)
    assert found["document_number"] == (1, 1) and found["name"] == (2, 2) and found["time"] == (1, 1)
    assert found["date"] == (0, 1) and found["number"] == (3, 5)
    assert metrics.field_recall(ref, ref) == {k: (t, t) for k, (_, t) in found.items()}


def test_ranking_metrics():
    assert metrics.recall_at([3, 2, 1], {2}, 1) == 0 and metrics.recall_at([3, 2, 1], {2}, 2) == 1
    assert metrics.reciprocal_rank([3, 2, 1], {1}) == pytest.approx(1 / 3) and metrics.reciprocal_rank([3], {9}) == 0
    assert metrics.percentile([1, 2, 3, 4, 100], 95) == 100 and metrics.percentile([], 95) == 0


def test_corruption_is_seeded_and_only_touches_confusable_characters():
    text = "Điều 15 năm 2025 Bộ Quốc phòng"
    assert retrieval_bench.corrupt(text, 1.0, random.Random(4)) == retrieval_bench.corrupt(text, 1.0, random.Random(4))
    assert retrieval_bench.corrupt(text, 0.0, random.Random(4)) == text
    assert retrieval_bench.corrupt("KH BTG", 1.0, random.Random(1)) == "KH BTG"


def test_measure_counts_only_pending_review_cards_and_reads_text_engines_from_the_index():
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript("""
        CREATE TABLE chunks(id,version,page,raw,evidence);
        CREATE TABLE pages(version,page,reviews);
        CREATE TABLE extraction_pages(version,page,regions,reviews);
        CREATE TABLE page_reads(version,page,regions);
        CREATE TABLE versions(id,doc,sha,name,status);
        INSERT INTO versions VALUES(1,'d','abc','a.pdf','NEEDS_REVIEW');
        INSERT INTO chunks VALUES(1,1,1,'Số 143 - KH/BTGDVTW','{"source_refs":[{"engine":"paddle_vl"}]}');
        INSERT INTO chunks VALUES(2,1,1,'ngày 17 tháng 7 năm 202G','{"source_refs":[{"engine":"tesseract"}]}');
        INSERT INTO pages VALUES(1,1,'[{"status":"PENDING"},{"status":"PENDING"},{"status":"APPROVED","blocking":true},{"status":"IMAGE_MARK"}]');
    """)
    assert ocr_bench.find_version(db, "abc") == 1 and ocr_bench.find_version(db, "missing") is None
    result = ocr_bench.measure(db, 1, {"1": {"text": "Số 143 - KH/BTGDVTW\nngày 17 tháng 7 năm 2026"}})
    page = result["pages"][0]
    assert 0 < result["cer"] < .1 and page["review_cards"] == 2
    assert page["engines"] == {"paddle_vl": 1, "tesseract": 1}
    assert result["fields"]["date"]["found"] == 0 and result["fields"]["document_number"]["recall"] == 1


def test_degraded_scan_has_no_text_layer_and_keeps_the_source_text_as_answer_key(tmp_path):
    import hashlib
    import json

    import pymupdf

    source = tmp_path / "source.pdf"
    with pymupdf.open() as doc:
        for number in (1, 2):
            doc.new_page().insert_text((72, 100), f"Số 143 - KH/BTGDVTW trang {number}", fontsize=14)
        doc.save(source)
    pdf, reference = degrade.build(source, tmp_path / "out", "light", pages="2")
    with pymupdf.open(pdf) as scan:
        assert len(scan) == 1 and not scan[0].get_text().strip() and scan[0].get_images()
    data = json.loads(reference.read_text(encoding="utf-8"))
    (sha, pages), = data["ocr"].items()
    # The key is the scan's own hash and page numbers restart at 1. / Khóa là mã băm của chính bản quét, số trang đánh lại từ 1.
    assert sha == hashlib.sha256(pdf.read_bytes()).hexdigest() == data["metadata"]["sha256"]
    assert list(pages) == ["1"] and "trang 2" in pages["1"]["text"]


def test_same_seed_gives_the_same_degraded_file(tmp_path):
    import pymupdf

    source = tmp_path / "source.pdf"
    with pymupdf.open() as doc:
        doc.new_page().insert_text((72, 100), "Điều 15", fontsize=14)
        doc.save(source)
    first, _ = degrade.build(source, tmp_path / "a", "medium", seed=3)
    second, _ = degrade.build(source, tmp_path / "b", "medium", seed=3)

    def image(path):
        # Compare the picture itself: the PDF trailer carries a per-file ID and date. / So chính ảnh: phần cuối PDF có mã và ngày riêng của từng tệp.
        with pymupdf.open(path) as scan:
            return scan.extract_image(scan[0].get_images()[0][0])["image"]

    assert image(first) == image(second)
    third, _ = degrade.build(source, tmp_path / "c", "medium", seed=4)
    assert image(third) != image(first)


def test_measure_falls_back_to_raw_ocr_regions_while_a_version_waits_for_review():
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript("""
        CREATE TABLE chunks(id,version,page,raw,evidence);
        CREATE TABLE pages(version,page,reviews);
        CREATE TABLE extraction_pages(version,page,regions,reviews);
        CREATE TABLE page_reads(version,page,regions);
        INSERT INTO extraction_pages VALUES(1,1,'[{"text":"Số 143","engine":"ocr2docx"},{"text":"","engine":"x"},{"text":"KH/BTGDVTW","engine":"ocr2docx-region-retry"}]','[{"status":"PENDING"}]');
    """)
    texts, engines, source = ocr_bench.page_texts(db, 1)
    assert source == "extraction_pages" and texts == {1: "Số 143 KH/BTGDVTW"}
    assert engines[1] == {"ocr2docx": 1, "ocr2docx-region-retry": 1}
    assert ocr_bench.review_cards(db, 1) == {1: 1}


def test_reviewed_page_text_comes_from_page_reads_not_from_chunks_that_straddle_pages():
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript("""
        CREATE TABLE chunks(id,version,page,raw,evidence);
        CREATE TABLE extraction_pages(version,page,regions,reviews);
        CREATE TABLE page_reads(version,page,regions);
        INSERT INTO chunks VALUES(1,1,1,'cuối trang một sang trang hai','{}');
        INSERT INTO page_reads VALUES(1,1,'[{"text":"cuối trang một","engine":"pdf"}]');
        INSERT INTO page_reads VALUES(1,2,'[{"text":"sang trang hai","engine":"pdf"}]');
    """)
    texts, _, source = ocr_bench.page_texts(db, 1)
    assert source == "page_reads" and texts == {1: "cuối trang một", 2: "sang trang hai"}


def test_pages_not_settled_yet_are_filled_from_raw_ocr_and_missing_ones_are_named():
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript("""
        CREATE TABLE chunks(id,version,page,raw,evidence);
        CREATE TABLE pages(version,page,reviews);
        CREATE TABLE extraction_pages(version,page,regions,reviews);
        CREATE TABLE page_reads(version,page,regions);
        INSERT INTO page_reads VALUES(1,2,'[{"text":"đã duyệt","engine":"pdf"}]');
        INSERT INTO extraction_pages VALUES(1,1,'[{"text":"bản thô","engine":"ocr2docx"}]','[]');
        INSERT INTO extraction_pages VALUES(1,2,'[{"text":"thô trang hai","engine":"ocr2docx"}]','[]');
    """)
    texts, _, source = ocr_bench.page_texts(db, 1)
    assert texts == {1: "bản thô", 2: "đã duyệt"} and source == "page_reads+extraction_pages"
    result = ocr_bench.measure(db, 1, {n: {"text": t} for n, t in (("1", "bản thô"), ("2", "đã duyệt"), ("3", "chưa đọc"))})
    assert result["missing_pages"] == [3] and [p["cer"] for p in result["pages"]] == [0, 0, 1]


def test_a_chunk_counts_for_every_page_it_covers():
    rows = [{"version": 1, "page": 3, "evidence": '{"source_refs":[{"page":3},{"page":4}]}'},
            {"version": 1, "page": 4, "evidence": "{}"}]
    assert retrieval_bench.pages_of(rows) == [(1, 3), (1, 4)]


def test_no_tool_approves_a_card_by_its_highest_score(tmp_path, monkeypatch, capsys):
    calls = []
    monkeypatch.setattr(prepare_store, "ingest", lambda config, *args: calls.append(args[0]) or "")
    work = tmp_path / "store"
    for extra in ([], ["--reference", str(tmp_path / "r.json")]):
        monkeypatch.setattr(sys, "argv", ["prepare_store", str(work), "a.pdf", "--legacy-top-score", *extra])
        with pytest.raises(SystemExit) as stop:
            prepare_store.main()
        assert stop.value.code == 2 and "--reference" in capsys.readouterr().err
    # Refused before any file, store or ingestion exists. / Từ chối trước khi có tệp, kho hay lượt nạp nào.
    assert not work.exists() and not calls
    (tmp_path / "old").mkdir()
    with pytest.raises(RuntimeError):
        prepare_store.accept_machine_readings(tmp_path / "old")
    assert not any((tmp_path / "old").iterdir())
    # No other measuring tool may rank readings and approve them either. / Không công cụ đo nào khác được xếp hạng rồi tự duyệt.
    for source in HERE.glob("*.py"):
        assert "ranked_readings" not in source.read_text(encoding="utf-8"), source.name


def test_store_waits_for_review_unless_a_reference_answers(tmp_path, monkeypatch):
    import json

    import reference_align
    calls, answered = [], []
    monkeypatch.setattr(prepare_store, "ingest", lambda config, *args: calls.append(args[0]) or "")
    monkeypatch.setattr(reference_align, "review_all", lambda data, reference_for: answered.append(reference_for("sha", "a.pdf")))
    monkeypatch.setattr(sys, "argv", ["prepare_store", str(tmp_path / "plain"), "a.pdf"])
    prepare_store.main()
    assert calls == ["add", "run"] and not answered
    reference = tmp_path / "r.json"
    reference.write_text(json.dumps({"ocr": {"sha": {"1": {"text": "chuẩn"}}}}), encoding="utf-8")
    calls.clear()
    monkeypatch.setattr(sys, "argv", ["prepare_store", str(tmp_path / "checked"), "a.pdf", "--reference", str(reference)])
    prepare_store.main()
    assert calls == ["add", "run", "run"] and answered == [{1: "chuẩn"}]


def test_labels_without_metadata_need_a_single_source():
    """Older label files are used only when they can belong to one document. / Bộ nhãn cũ chỉ dùng khi chắc chắn thuộc một tài liệu."""
    one = dict(ocr={"abc": {}}, retrieval={"q": [dict(doc="x/a.pdf", page=1, grade=1)]})
    assert retrieval_bench.source_of(one) == ("abc", "a.pdf")
    assert retrieval_bench.source_of(dict(one, metadata=dict(sha256="s", source="y/b.pdf"))) == ("s", "b.pdf")
    for ambiguous in (dict(one, ocr={"abc": {}, "def": {}}), dict(one, ocr={}),
                      dict(one, retrieval={"q": [dict(doc="a.pdf", page=1), dict(doc="b.pdf", page=1)]})):
        with pytest.raises(ValueError, match="metadata"):
            retrieval_bench.source_of(ambiguous)


def test_aligned_review_uses_positions_despite_unreadable_cells():
    """No fuzzy matching or filling a mismatched grid. / Không đoán chữ hoặc điền vào lưới lệch."""
    from reference_align import table_answer

    cells = [dict(row=0, column=1, text="???"), dict(row=0, column=0, text="xyz")]
    labels = [["07h15 - 08h20", "Báo cáo"]]
    answer = table_answer(dict(table_cells=cells), labels)
    assert [c["text"] for c in answer["cells"]] == ["Báo cáo", "07h15 - 08h20"]
    for grid in (None, [], [["07h15"]], labels * 2, [[None, "x"]]):
        assert table_answer(dict(table_cells=cells), grid) is None
    assert table_answer(dict(table_cells=cells[:1] * 2), labels) is None
