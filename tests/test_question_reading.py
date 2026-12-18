"""Place questions by rules, the Dev LLM question reader, and the lifted output cap.
Câu hỏi vị trí theo luật, bộ đọc câu hỏi LLM của Dev, và việc bỏ trần token đầu ra."""
import sys
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "Luong2_Truy_Van"))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import question_locate as ql  # noqa: E402
from dev_mode import question_reader as qi  # noqa: E402

LOCATE = {"intent": "locate", "meaning": "Hỏi số trang", "target": "5 nhóm quan điểm chỉ đạo", "context": "quốc gia biển mạnh",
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
    assert qi.understand("Câu hỏi", SimpleNamespace(), ask=lambda q: dict(LOCATE)) is None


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
    text, rows = ql.locate_answer(FakeKho(ROWS), SCOPE, dict(LOCATE))
    # Document matching the context wins; one row per page. / Tài liệu khớp phạm vi thắng; mỗi trang một hàng.
    assert text == "Nội dung “5 nhóm quan điểm chỉ đạo” nằm ở trang 4 của tài liệu “Chuyen de quoc gia bien manh.pdf”."
    assert list(rows) == [20]


def test_locate_answer_needs_verbatim_phrase():
    assert ql.locate_answer(FakeKho(ROWS[3:]), SCOPE, dict(LOCATE)) is None
    assert ql.locate_answer(FakeKho(ROWS), SCOPE, {**LOCATE, "intent": "list"}) is None


def test_locate_needs_a_place_question(monkeypatch):
    monkeypatch.setenv("RAG_QUESTION_INTENT", "1")
    asked = qi.understand("Trong quốc gia biển mạnh, 5 nhóm quan điểm chỉ đạo ở trang nào", SimpleNamespace(), ask=lambda q: dict(LOCATE))
    assert asked["intent"] == "locate"
    quoted = qi.understand("Trong chuyên đề (trang 5), trích nguyên vế bắt đầu bằng “văn hóa”", SimpleNamespace(), ask=lambda q: dict(LOCATE))
    assert quoted["intent"] == "fact"


def test_locate_falls_back_to_a_keyword_from_the_target():
    intent = {**LOCATE, "target": "Quan điểm thứ tư về bền vững", "search": ["Quan điểm thứ tư", "bền vững"]}
    rows = [{"id": 40, "version": 1, "page": 5, "raw": "Quan điểm thứ tư - Nhận diện các yếu tố bền vững"}]
    text, found = ql.locate_answer(FakeKho(rows), SCOPE, intent)
    assert "“Quan điểm thứ tư” nằm ở trang 5" in text and list(found) == [40]


def test_rules_spot_place_questions():
    asked = ql.locate_intent("Trong quốc gia biển mạnh, 5 nhóm quan điểm chỉ đạo ở trang nào")
    assert (asked["target"], asked["context"]) == ("5 nhóm quan điểm chỉ đạo", "quốc gia biển mạnh")
    tail = ql.locate_intent("Quan điểm thứ tư về bền vững nằm ở trang nào trong chuyên đề quốc gia biển mạnh?")
    assert (tail["target"], tail["context"]) == ("Quan điểm thứ tư về bền vững", "chuyên đề quốc gia biển mạnh")
    assert ql.locate_intent("Nhiệm vụ chuyển đổi số được nêu ở đâu?")["target"] == "Nhiệm vụ chuyển đổi số"
    # Quoting a page or asking for a list is not a place question. / Nêu số trang hay hỏi danh sách không phải hỏi vị trí.
    assert ql.locate_intent("Trong chuyên đề (trang 5), trích nguyên vế bắt đầu bằng “văn hóa”") is None
    assert ql.locate_intent("5 nhóm quan điểm chỉ đạo là gì?") is None


def test_rule_locator_falls_back_to_shorter_openings():
    intent = ql.locate_intent("Quan điểm thứ tư về bền vững nằm ở trang nào trong chuyên đề quốc gia biển mạnh?")
    rows = [{"id": 40, "version": 1, "page": 5, "raw": "Quan điểm thứ tư - Nhận diện các yếu tố bền vững"}]
    text, found = ql.locate_answer(FakeKho(rows), SCOPE, intent)
    assert "“Quan điểm thứ tư” nằm ở trang 5" in text and list(found) == [40]


def test_reader_reports_meaning_in_prompt_rules():
    assert "Ý nghĩa câu hỏi: Hỏi số trang" in qi.form_rules(dict(LOCATE))


def test_dev_option_turns_the_reader_on():
    from dev_mode.stage_models import apply
    assert apply({}, {"intent": "llm"})["llm_question_intent"] is True
    assert "llm_question_intent" not in apply({}, {})
    assert qi.enabled(SimpleNamespace(question_intent=True)) is True


def test_output_cap_lifts_when_material_exceeds_it():
    from question_types import FULL_CONTEXT, LONG_OUTPUT, adapt_budget
    from runtime_support.rag_policy import Budget
    from model_services.llama_runtime import output_limit
    words = lambda text: len(text.split())  # noqa: E731
    policy = Budget("light", 16, 0, 1800, 4096, 700)
    small = adapt_budget(policy, [dict(text="ý " * 100, focus=True)], 1, words)
    assert not small.unlimited and output_limit(small) == small.output <= LONG_OUTPUT
    big = adapt_budget(policy, [dict(text="ý " * 900, focus=True)], 1, words)
    assert big.unlimited and big.context == FULL_CONTEXT and output_limit(big) == -1


def test_listing_answers_are_sized_by_all_evidence():
    from question_types import adapt_budget
    from runtime_support.rag_policy import Budget
    words = lambda text: len(text.split())  # noqa: E731
    items = [dict(text="ý " * 20, focus=True)] + [dict(text="ý " * 80) for _ in range(24)]
    policy = Budget("light", 16, 0, 1800, 4096, 700)
    assert not adapt_budget(policy, items, 1, words).unlimited
    assert adapt_budget(policy, items, 1, words, listing=True).unlimited
