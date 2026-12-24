"""The bounded second search offered to the answer step. / Lượt tìm thêm có giới hạn dành cho bước trả lời."""
from types import SimpleNamespace

import pytest

from retrieval_store import cell, library, shared, table_row

from evidence_supplement import shown_cost, supplement

MODELS = SimpleNamespace(token_count=lambda text: len(text.split()))
PART = "Kinh phí xây dựng trạm bơm là bao nhiêu?"


@pytest.fixture(autouse=True)
def no_model_process(monkeypatch):
    # An earlier test may leave the address of a stopped model process. / Test chạy trước có thể để lại địa chỉ tiến trình model đã tắt.
    monkeypatch.delenv("RAG_MODEL_PORT", raising=False)


@pytest.fixture
def kho():
    return library([
        ("de an.pdf", ["doc"], [
            (1, "Đề án xây dựng trạm bơm phục vụ tưới tiêu.", None),
            (2, "Kinh phí xây dựng trạm bơm là 12 tỷ đồng.", None),
            (3, "Thời tiết miền núi thay đổi thất thường.", None)]),
        ("kin.pdf", ["kin"], [(1, "Kinh phí xây dựng trạm bơm thực tế là 99 tỷ đồng.", None)]),
        ("lich.pdf", ["doc"], [
            (1, *table_row(1, [cell(1, 0, "08h00 - 09h00", 3), cell(1, 1, "Nội dung vận hành hồ chứa"), cell(1, 2, "Đồng chí Trần Văn Bình", 3)])),
            (1, *table_row(2, [cell(2, 1, "Nội dung quy hoạch cấp nước sạch")],
                           inherited=[shared(1, 0, "08h00 - 09h00"), shared(1, 2, "Đồng chí Trần Văn Bình")]))])])


def test_the_missing_value_is_found_and_held_evidence_is_not_returned(kho):
    more = supplement(kho, MODELS, [PART], [1])
    assert more.parts[PART]["status"] == "FOUND" and more.ids == [2]
    assert more.items[0]["text"] == "Kinh phí xây dựng trạm bơm là 12 tỷ đồng." and more.items[0]["page"] == 2


def test_a_second_try_with_the_same_evidence_is_refused(kho):
    first = supplement(kho, MODELS, [PART], [1])
    assert supplement(kho, MODELS, [PART], [1], tried=first.tried).parts[PART]["status"] == "REPEATED"
    # With the new evidence it is another try, which finds nothing more. / Kèm bằng chứng mới là lượt khác và không còn gì thêm.
    assert supplement(kho, MODELS, [PART], [1, 2], tried=first.tried).parts[PART]["status"] == "EXHAUSTED"


def test_unrelated_text_is_not_offered(kho):
    more = supplement(kho, MODELS, ["Số lượng tàu cá đánh bắt xa bờ là bao nhiêu?"], [1])
    assert more.items == [] and set(state["status"] for state in more.parts.values()) == {"EXHAUSTED"}


def test_a_document_that_is_not_readable_is_reported(kho):
    part = "Quyết định 6258/QĐ-BQP quy định kinh phí bao nhiêu?"
    assert supplement(kho, MODELS, [part], []).parts[part]["status"] == "ABSENT"
    kho.args.acl = ["khong-co"]                    # Rights withdrawn since the first search / quyền bị rút sau lượt đầu
    more = supplement(kho, MODELS, [PART], [1])
    assert more.items == [] and more.parts[PART]["status"] == "ABSENT"


def test_the_budget_is_never_exceeded(kho):
    assert supplement(kho, MODELS, [PART], [1], budget=3).items == []
    for budget in range(0, 60):
        more = supplement(kho, MODELS, [PART, "Đề án xây dựng gì?"], [], budget=budget)
        assert not more.items or shown_cost(MODELS, more.items) <= budget


def test_a_listed_row_comes_with_the_row_holding_its_presenter(kho):
    part = "Ai trình bày nội dung quy hoạch cấp nước sạch?"
    more = supplement(kho, MODELS, [part], [])
    assert more.ids[:2] == [6, 5] and more.items[0]["row_links"][0]["id"] == 5


LISTED = "Ai trình bày nội dung quy hoạch cấp nước sạch?"


def test_a_row_and_its_presenter_enter_together_or_not_at_all(kho):
    both = supplement(kho, MODELS, [LISTED], [], budget=600).items
    need = shown_cost(MODELS, both)
    assert need > sum(MODELS.token_count(item["text"]) for item in both)     # Labels are paid for / nhãn cũng tính phí
    for budget in range(0, need + 3):
        more = supplement(kho, MODELS, [LISTED], [], budget=budget)
        # Never the presenter row alone: it does not name the subject asked about. / Không bao giờ chỉ có hàng người trình bày: hàng đó không nêu chủ đề được hỏi.
        assert more.ids == ([6, 5] if budget >= need else [])
        assert more.parts[LISTED]["status"] == ("FOUND" if budget >= need else "EXHAUSTED")


def test_a_held_presenter_row_is_enough_for_the_row_below(kho):
    alone = supplement(kho, MODELS, [LISTED], [5])
    assert alone.ids == [6]
    need = shown_cost(MODELS, alone.items)
    assert supplement(kho, MODELS, [LISTED], [5], budget=need).ids == [6]
    assert supplement(kho, MODELS, [LISTED], [5], budget=need - 1).items == []
