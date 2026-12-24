"""Confidence gate, on-demand re-reading and escalation (C1-C3). / Cổng tin cậy, đọc lại khi hỏi và nâng mức (C1-C3)."""
import json
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "Luong2_Truy_Van"), str(ROOT)]

import answer_review  # noqa: E402
import escalation  # noqa: E402
import evidence_confidence as gate  # noqa: E402
import source_recheck as rc  # noqa: E402


def row(raw, engine="pdf", score=1.0, cid=1, box=(0.1, 0.1, 0.9, 0.2)):
    """A chunk row shaped like the store's. / Một dòng đoạn có dạng như trong kho."""
    ref = {"page": 2, "box": list(box), "engine": engine}
    return {"id": cid, "version": 1, "page": 2, "raw": raw, "evidence": json.dumps({"source_refs": [ref], "score": score})}


def test_text_layer_and_approved_text_pass_at_once():
    assert gate.assess_chunk(row("Quy định số 20-QĐ/TW", "pdf", 0.1)).level == gate.TRUSTED
    assert gate.assess_chunk(row("Quy định số 20-QĐ/TW", "human", 0.1)).level == gate.TRUSTED


def test_ocr_without_critical_field_passes_even_with_low_score():
    assert gate.assess_chunk(row("kế hoạch tổ chức hội nghị", "docling", 0.5)).level == gate.TRUSTED


def test_ocr_number_with_low_score_needs_reading_again():
    verdict = gate.assess_chunk(row("Chuyên đề 9 ngày 08/4/2026", "ocr2docx", 0.8))
    assert verdict.level == gate.RECHECK and "low-score" in verdict.reason
    assert gate.assess_chunk(row("Chuyên đề 9 ngày 08/4/2026", "ocr2docx", 1.0)).level == gate.TRUSTED


def test_impossible_letter_is_caught_whatever_the_score():
    assert gate.assess_chunk(row("Quy định số 20-QÐ/TW", "docling", 1.0)).reason == "ocr-foreign-letter"
    assert not gate.has_foreign_letter("Quy định số 20-QĐ/TW, Điều lệ Đảng ưu tiên")


def test_misread_digits_and_garbled_words_are_caught_at_full_score():
    """OCR engines score nonsense 1.0; the text itself gives it away. / Engine OCR chấm 1.0 cho chữ vô nghĩa; chính văn bản để lộ."""
    assert gate.assess_chunk(row("phòng họp Diên Hồng, số 0] đường Độc Lập", "docling", 1.0)).reason == "ocr-glued-number"
    assert gate.assess_chunk(row("Năm 2O26 có 01 buổi", "docling", 1.0)).reason == "ocr-glued-number"
    assert gate.assess_chunk(row("3uangd uaXnU quIU3 3 nÓIU", "docling", 1.0)).level == gate.RECHECK
    for clean in ("Quy định số 20-QĐ/TW, ngày 08/4/2026", "Kế hoạch 143-KH/BTGDVTW có [40 chỉ tiêu đến năm 2045]",
                  "GRDP và FDI của Đắk Lắk đạt 7,5% năm 2025", "Từ 08h10 - 08h45 (35 phút): Ban Tổ chức Trung ương"):
        assert gate.assess_chunk(row(clean, "docling", 1.0)).level == gate.TRUSTED, clean


def test_missing_or_broken_evidence_is_tolerated():
    assert gate.assess_chunk({"id": 1, "raw": "x 1", "evidence": "{not json"}).level == gate.TRUSTED
    assert gate.assess_chunk({"id": 1, "raw": "x 1", "evidence": None}).level == gate.TRUSTED


def test_worst_level_and_mode(monkeypatch):
    verdicts = gate.assess({1: row("a 1", "ocr2docx", 0.5)}, [1, 1])
    assert list(verdicts) == [1] and gate.worst(verdicts) == gate.RECHECK and gate.worst({}) == gate.TRUSTED
    monkeypatch.setenv("RAG_EVIDENCE_GATE", "bogus")
    assert gate.mode() == "warn"
    monkeypatch.setenv("RAG_EVIDENCE_GATE", "OFF")
    assert gate.mode() == "off"


def test_compare_critical_tokens():
    assert rc.compare("số 20-QĐ/TW ngày 08/4/2026", "Quy định số 20-QĐ/TW, ngày 08/4/2026") == rc.MATCH
    assert rc.compare("số 20-QĐ/TW", "số 26-QĐ/TW") == rc.DIFFERENT
    assert rc.compare("số 20-QĐ/TW", "") == rc.UNAVAILABLE and rc.compare("không có số", "x 1") == rc.UNAVAILABLE
    # Both readings agree on an impossible letter: nothing is proved. / Cả hai lần đọc cùng ra chữ không thể có: chưa chứng minh được.
    assert rc.compare("số 20-QÐ/TW", "số 20-QÐ/TW") == rc.UNAVAILABLE


def test_recheck_reads_once_then_uses_the_cache(monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr(rc, "reread", lambda *args: calls.append(args) or "số 26-QĐ/TW")
    db = sqlite3.connect(tmp_path / "h.sqlite3")
    scope = {1: {"sha": "abc", "original": "x.pdf"}}
    flagged = [row("số 20-QĐ/TW", "ocr2docx", 0.5)]
    first = rc.recheck(db, flagged, scope, {}, tmp_path)
    second = rc.recheck(db, flagged, scope, {}, tmp_path)
    assert first[0].status == second[0].status == rc.DIFFERENT and len(calls) == 1


def test_recheck_limits_regions_and_survives_missing_source(monkeypatch, tmp_path):
    monkeypatch.setattr(rc, "reread", lambda *args: None)
    db = sqlite3.connect(tmp_path / "h.sqlite3")
    rows = [row("số 2%d" % i, "ocr2docx", 0.5, cid=i) for i in range(6)]
    results = rc.recheck(db, rows, {1: {"sha": "s", "original": "x.pdf"}}, {}, tmp_path)
    # Every flagged passage keeps its warning, also those beyond the region limit. / Đoạn nào cũng giữ cảnh báo, kể cả đoạn vượt giới hạn vùng.
    assert len(results) == 6 and {r.status for r in results} == {rc.UNAVAILABLE}
    assert [r.reason for r in results].count("region-limit") == 6 - rc.MAX_REGIONS
    assert rc.recheck(db, rows[:1], {}, {}, tmp_path)[0].status == rc.UNAVAILABLE


def test_escalation_names_a_reason_for_every_l3_entry():
    doubtful = gate.assess({1: row("số 1", "ocr2docx", 0.5)}, [1])
    decision = escalation.decide(doubtful, mode="warn")
    assert decision.level == escalation.L3 and decision.reason and decision.ids == [1]
    assert escalation.decide(doubtful, mode="observe").level == escalation.BELOW
    assert escalation.decide(gate.assess({1: row("số 1")}, [1]), mode="warn").level == escalation.BELOW


def test_review_adds_notice_only_in_warn_mode(monkeypatch, tmp_path):
    monkeypatch.setattr(rc, "reread", lambda *args: "số 26-QĐ/TW")
    monkeypatch.setattr("dev_mode.stage_models.load", lambda path: {})
    db = sqlite3.connect(tmp_path / "h.sqlite3")
    rows, scope, seen = {1: row("số 20-QĐ/TW", "ocr2docx", 0.5)}, {1: {"sha": "s", "original": "x.pdf"}}, []
    report = lambda title, data: seen.append((title, data))
    monkeypatch.setenv("RAG_EVIDENCE_GATE", "observe")
    assert answer_review.review(["a"], [1], rows, scope, db, tmp_path, tmp_path, report) == ["a"]
    monkeypatch.setenv("RAG_EVIDENCE_GATE", "warn")
    out = answer_review.review(["a"], [1], rows, scope, db, tmp_path, tmp_path, report)
    assert out[0] == "a" and "khác" in out[1] and seen[-1][1]["Mức xử lý"] == "L3"
    monkeypatch.setenv("RAG_EVIDENCE_GATE", "off")
    assert answer_review.review(["a"], [1], rows, scope, db, tmp_path, tmp_path, report) == ["a"]


def test_broken_strokes_are_caught_but_codes_and_times_are_not():
    from evidence_confidence import is_garbled
    assert is_garbled("L4ĐU N4V1H2OVY nội dung của văn bản")
    assert is_garbled("nội dung ] của văn } bản ban hành")
    assert not is_garbled("Từ 8h45 đến 9h30 tại phòng A1, theo mã [B12] và {C}")
    assert not is_garbled("CHUYÊN ĐỀ QUY ĐỊNH SỐ 37-QĐ/TW CỦA BAN CHẤP HÀNH TRUNG ƯƠNG")


def test_lone_zero_and_bracket_digit_are_never_confirmed():
    """The 0] / 01 mistake: agreeing with a broken number confirms nothing. / Lỗi 0] và 01: khớp với số hỏng không xác nhận được gì."""
    verdict = gate.assess_chunk(row("phòng họp số 0 đường Độc Lập", "docling", 1.0))
    assert verdict.level == gate.RECHECK and verdict.fields == ("0",)
    for good in ("tăng 0,5% so với năm 2025", "tỷ lệ 0% trong 05 năm", "từ 0 % đến 10%"):
        assert gate.assess_chunk(row(good, "docling", 1.0)).level == gate.TRUSTED, good
    right = "phòng họp Diên Hồng, số 01 đường Độc Lập"
    for broken in ("0]", "0", "O1", "0J"):
        stored = right.replace("01", broken)
        assert rc.compare_all(stored, [right, right], gate.malformed_fields(stored))[0] == rc.DIFFERENT, broken
        assert rc.compare_all(stored, [stored, stored], gate.malformed_fields(stored))[0] == rc.UNAVAILABLE, broken
        # The right number standing elsewhere in the line is not this number. / Số đúng nằm chỗ khác trong dòng không phải số này.
        assert rc.compare_all(stored, ["ngày 01 " + stored] * 2, gate.malformed_fields(stored))[0] != rc.MATCH, broken


def test_position_and_separate_readings_decide():
    stored = "Từ ngày 12 đến ngày 21 nộp 30 bộ"
    assert rc.compare_all(stored, [stored, stored], need=2) == (rc.MATCH, "re-reading-agrees")
    assert rc.compare_all(stored, ["Từ ngày 21 đến ngày 12 nộp 30 bộ"] * 2)[0] == rc.DIFFERENT
    assert rc.compare_all(stored, [stored, stored.replace("30", "80")]) == (rc.UNAVAILABLE, "readings-conflict")
    assert rc.compare_all(stored, [stored], need=2) == (rc.UNAVAILABLE, "single-reading")
    assert rc.compare_all(stored, ["Từ ngày 12 đến ngày 21"] * 2)[1] == "place-not-found"
    assert rc.compare("số 20 - QĐ / TW", "số 20-QĐ/TW") == rc.MATCH and rc.compare("số 20-QĐ/TW", "số 20-QD/TW") == rc.DIFFERENT


def test_word_evidence_names_the_field_and_clears_the_rest():
    def chunk(raw, **ref):
        r = row(raw, "ocr2docx", 0.6)
        r["evidence"] = json.dumps({"score": 0.6, "source_refs": [dict(json.loads(r["evidence"])["source_refs"][0], start=0, end=len(raw), **ref)]})
        return r
    raw = "Thời hạn 30 ngày kể từ ngày 08/4/2026"
    # A weak ordinary word no longer condemns well-read numbers. / Một từ thường đọc yếu không còn làm oan các con số đọc rõ.
    assert gate.assess_chunk(chunk(raw, checked=True, score=0.6, doubts=[])).level == gate.TRUSTED
    verdict = gate.assess_chunk(chunk(raw, checked=True, score=0.99, doubts=[{"text": "30", "why": "passes-differ"}]))
    assert verdict == (gate.RECHECK, "ocr-passes-differ", ("30",))
    assert gate.assess_chunk(chunk(raw, verified=True, score=0.1)).level == gate.TRUSTED
    # A doubtful name is reported even where the passage has no number. / Tên đáng ngờ vẫn được nêu dù đoạn không có con số.
    named = gate.assess_chunk(chunk("Kính gửi đồng chí Trinh Văn Quyết", checked=True, score=0.99, doubts=[{"text": "Trinh", "why": "passes-differ"}]))
    assert (named.level, named.fields) == (gate.RECHECK, ("Trinh",))


def test_recheck_looks_at_the_region_of_the_doubtful_field(monkeypatch, tmp_path):
    raw = "Mở đầu ngày 01 Thời hạn 30 ngày"
    refs = [dict(page=1, box=[.1, .1, .9, .12], engine="ocr2docx", start=0, end=14, checked=True, doubts=[]),
            dict(page=2, box=[.1, .5, .9, .52], engine="ocr2docx", start=15, end=31, checked=True, doubts=[{"text": "30", "why": "low-score"}])]
    flagged = [{"id": 7, "version": 1, "page": 1, "raw": raw, "evidence": json.dumps({"source_refs": refs})}]
    seen = []
    monkeypatch.setattr(rc, "reread", lambda original, page, box, *rest: seen.append((page, box)) or ["Thời hạn 80 ngày"] * 2)
    db = sqlite3.connect(tmp_path / "h.sqlite3")
    result, = rc.recheck(db, flagged, {1: {"sha": "s", "original": "x.pdf"}}, {}, tmp_path)
    assert seen == [(2, [.1, .5, .9, .52])]
    assert (result.status, result.page, result.box, result.fields) == (rc.DIFFERENT, 2, [.1, .5, .9, .52], ("30",)) and len(result.readings) == 2


def test_unfinished_reading_is_not_cached_and_time_stops_reading(monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr(rc, "reread", lambda *args: calls.append(1) or ["số 20-QĐ/TW"])
    db = sqlite3.connect(tmp_path / "h.sqlite3")
    scope, flagged = {1: {"sha": "s", "original": "x.pdf"}}, [row("số 20-QĐ/TW", "ocr2docx", 0.5)]
    for _ in range(2):
        assert rc.recheck(db, flagged, scope, {}, tmp_path)[0].reason == "single-reading"
    assert len(calls) == 2 and db.execute("SELECT count(*) FROM evidence_checks").fetchone()[0] == 0
    late = rc.recheck(db, flagged, scope, {}, tmp_path, seconds=0)
    assert late[0].reason == "time-limit" and len(calls) == 2
