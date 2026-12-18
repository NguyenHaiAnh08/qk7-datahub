"""A question naming an article or an ordinal point gets that exact passage. / Câu hỏi nêu điều hoặc ý thứ mấy lấy đúng đoạn đó."""
import json
import sqlite3
import sys
import types
from pathlib import Path

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parents[1] / "Luong2_Truy_Van")]

import reference_evidence  # noqa: E402

ROWS = [(700, "Tập hợp thành ba nhóm: từ Điều 9 đến Điều 17."), (716, "- Tại Điều 9: bổ sung giải trình tài sản."),
        (724, "- Tại Điều 12: mở rộng hành vi chạy chức."), (728, "- Tại Điều 13: Bổ sung hành vi “trốn thuế”, “lừa đảo”."),
        (729, "- Tại Điều 130: không liên quan."), (110, "(1) Quan điểm thứ nhất khẳng định đổi mới."),
        (111, "(2) Quan điểm thứ 2 thể hiện nội hàm của đổi mới."), (151, "Quan điểm thứ hai - Đổi mới tư duy:")]


def found(monkeypatch, question):
    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE chunks (id INTEGER, version INTEGER, page INTEGER, raw TEXT, evidence TEXT)")
    for cid, raw in ROWS:
        db.execute("INSERT INTO chunks VALUES (?, 1, 1, ?, ?)", (cid, raw, json.dumps({})))
    monkeypatch.setattr(reference_evidence, "check_evidence", lambda _kho, rows: ([dict(row) for row in rows], None))
    hits = [dict(id=724, version=1, page=1, text=ROWS[2][1])]
    return [item["id"] for item in reference_evidence.reference_items(types.SimpleNamespace(db=db), hits, question)]


def test_an_article_number_finds_the_passage_that_opens_with_it(monkeypatch):
    assert found(monkeypatch, "Tại Điều 13, quy định mới bổ sung hành vi gì?") == [728]


def test_an_ordinal_point_matches_its_number_or_word(monkeypatch):
    assert found(monkeypatch, "Quan điểm thứ 2 của Nghị quyết thể hiện nội dung gì?") == [111, 151]
    assert found(monkeypatch, "Quan điểm thứ hai là gì?") == [111, 151]


def test_a_question_without_a_reference_adds_nothing(monkeypatch):
    assert found(monkeypatch, "Quy định mới bổ sung hành vi gì?") == []


def test_named_passages_lead_both_section_voting_and_the_packed_order(monkeypatch):
    import evidence_plan

    seen = {}

    def sections(_kho, checked, _question, _kinds):
        seen["first"] = checked[0]["id"]
        return [dict(item, focus=True) for item in reversed(checked)]

    reference = dict(id=728, version=1, page=1, text=ROWS[3][1], focus=True, reference=True)
    monkeypatch.setattr(evidence_plan, "reference_items", lambda *_: [reference])
    monkeypatch.setattr(evidence_plan, "gather_sections", sections)
    monkeypatch.setattr(evidence_plan, "signer_items", lambda *_: [])
    hits = [dict(id=724, version=1, page=1, text=ROWS[2][1]), dict(id=716, version=1, page=1, text=ROWS[1][1])]
    planned = evidence_plan.plan_evidence(object(), hits, ("section",), "Tại Điều 13 bổ sung gì?")
    assert seen["first"] == 728 and planned[0]["id"] == 728


def test_extra_words_between_the_noun_and_its_ordinal_still_match(monkeypatch):
    assert found(monkeypatch, "Quan điểm chỉ đạo thứ nhất của các nghị quyết là gì?") == [110]
