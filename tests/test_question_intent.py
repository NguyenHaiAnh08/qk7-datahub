"""LLM question-intent experiment. / Thử nghiệm LLM đọc câu hỏi trước."""
import sys
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "Luong2_Truy_Van"))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import question_intent as qi  # noqa: E402

LOCATE = {"intent": "locate", "target": "5 nhóm quan điểm chỉ đạo", "context": "quốc gia biển mạnh",
          "search": ["quan điểm chỉ đạo"], "answer": "số trang chứa phần 5 nhóm quan điểm chỉ đạo"}


class FakeKho:
    question_intent = True

    def __init__(self, rows):
        self.rows = rows

    def lexical(self, text, scope, limit=32):
        return [r for r in self.rows if r["version"] in scope]


SCOPE = {1: {"doc": "d1", "name": "Chuyen de quoc gia bien manh.pdf"}, 2: {"doc": "d2", "name": "Ke hoach khac.pdf"}}
ROWS = [
    {"id": 9, "version": 2, "page": 1, "raw": "Bàn về 5 nhóm quan điểm chỉ đạo của kế hoạch khác"},
    {"id": 20, "version": 1, "page": 4, "raw": "1. Về 5 nhóm quan điểm chỉ đạo Quan điểm thứ nhất"},
    {"id": 21, "version": 1, "page": 4, "raw": "Nhắc lại 5 nhóm quan điểm chỉ đạo"},
    {"id": 30, "version": 1, "page": 6, "raw": "Các nhiệm vụ, giải pháp"},
]


def test_understand_off_by_default(monkeypatch):
    monkeypatch.delenv("RAG_QUESTION_INTENT", raising=False)
    assert qi.understand("Câu hỏi", SimpleNamespace(), ask=lambda q: LOCATE) is None


def test_understand_falls_back_on_error(monkeypatch):
    monkeypatch.setenv("RAG_QUESTION_INTENT", "1")

    def broken(_):
        raise TimeoutError("slow")
    assert qi.understand("Câu hỏi", SimpleNamespace(), ask=broken) is None
    assert qi.understand("Câu hỏi", SimpleNamespace(), ask=lambda q: {**LOCATE, "intent": "bad"}) is None


def test_locate_kinds_and_form():
    intent = dict(LOCATE)
    assert qi.kinds_for(intent, ("list", "section")) == ("locate",)
    assert qi.kinds_for({**intent, "intent": "count"}, ("list",)) == ("numeric", "list")
    assert qi.kinds_for({**intent, "intent": "fact"}, ("table",)) == ("table",)
    assert qi.kinds_for(None, ("list",)) == ("list",)
    assert "VỊ TRÍ" in qi.form_rules(intent)
    assert qi.search_text("Q quan điểm chỉ đạo", intent) == "Q quan điểm chỉ đạo 5 nhóm quan điểm chỉ đạo"


def test_locate_answer_reads_pages_from_rows():
    text, rows = qi.locate_answer(FakeKho(ROWS), SCOPE, dict(LOCATE))
    # Document matching the context wins; one row per page. / Tài liệu khớp phạm vi thắng; mỗi trang một hàng.
    assert text == "Nội dung “5 nhóm quan điểm chỉ đạo” nằm ở trang 4 của tài liệu “Chuyen de quoc gia bien manh.pdf”."
    assert list(rows) == [20]


def test_locate_answer_needs_verbatim_phrase():
    assert qi.locate_answer(FakeKho(ROWS[3:]), SCOPE, dict(LOCATE)) is None
    assert qi.locate_answer(FakeKho(ROWS), SCOPE, {**LOCATE, "intent": "list"}) is None


def test_locate_needs_a_place_question(monkeypatch):
    monkeypatch.setenv("RAG_QUESTION_INTENT", "1")
    asked = qi.understand("Trong quốc gia biển mạnh, 5 nhóm quan điểm chỉ đạo ở trang nào", SimpleNamespace(), ask=lambda q: dict(LOCATE))
    assert asked["intent"] == "locate"
    quoted = qi.understand("Trong chuyên đề (trang 5), trích nguyên vế bắt đầu bằng “văn hóa”", SimpleNamespace(), ask=lambda q: dict(LOCATE))
    assert quoted["intent"] == "fact"


def test_locate_falls_back_to_a_keyword_from_the_target():
    intent = {**LOCATE, "target": "Quan điểm thứ tư về bền vững", "search": ["Quan điểm thứ tư", "bền vững"]}
    rows = [{"id": 40, "version": 1, "page": 5, "raw": "Quan điểm thứ tư - Nhận diện các yếu tố bền vững"}]
    text, found = qi.locate_answer(FakeKho(rows), SCOPE, intent)
    assert "“Quan điểm thứ tư” nằm ở trang 5" in text and list(found) == [40]
