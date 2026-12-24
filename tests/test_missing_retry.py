"""A [THIẾU] reply or an open part gets one narrowed, verified second look, never a guess.
Câu trả lời [THIẾU] hoặc còn vế mở được xem lại một lần trên ngữ cảnh thu hẹp, có kiểm chứng, không bao giờ đoán."""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Luong2_Truy_Van"))

from missing_retry import narrowed, second_look  # noqa: E402
from query_plan import unanswered_parts  # noqa: E402

QUESTION = "Vùng biển Việt Nam rộng bao nhiêu?"
CONTEXT = [{"tài liệu": "D2", "trang": 1, "đoạn": [
    {"id": 1, "text": "Biển Đông có vị trí chiến lược quan trọng đối với khu vực."},
    {"id": 2, "text": "Việt Nam có vùng biển rộng hơn 1 triệu km², gấp khoảng ba lần diện tích đất liền."},
    {"id": 3, "text": "Kinh tế biển đóng góp lớn vào tăng trưởng."}]},
    {"tài liệu": "D2", "trang": 2, "đoạn": [{"id": 4, "text": "Đời sống Nhân dân vùng ven biển được cải thiện."}]}]
ANSWER = '{"text":"Vùng biển Việt Nam rộng hơn 1 triệu km², gấp khoảng ba lần đất liền.","sources":[{"id":2,"quote":"x"}]}'


def run(retry_lines, verdict):
    """second_look with a scripted model and checker. / Chạy second_look với model và bộ kiểm giả lập."""
    asked = []

    def ask(still, narrow, ids):
        asked.append(ids)
        return retry_lines

    def check(texts, ids):
        claims = [verdict(text) for text in texts]
        return texts, claims, set(ids), ({}, {cid: {} for cid in ids})
    result = second_look(["[THIẾU]"], [None], {1, 2, 3, 4}, ({}, {}), parts=[QUESTION], evidence={QUESTION: [1, 2, 3, 4]},
                         context=CONTEXT, ask=ask, check=check, still_open=unanswered_parts)
    return result, asked


def test_only_passages_about_the_part_are_shown_again():
    assert [item["id"] for group in narrowed([QUESTION], CONTEXT) for item in group["đoạn"]] == [2]
    # Nothing new to show: no retry. / Không có gì mới để đưa vào: không thử lại.
    assert narrowed(["Phụ cấp công tác nước ngoài là bao nhiêu USD?"], CONTEXT) == []
    # The model already saw only that passage. / Model đã chỉ thấy đúng đoạn đó.
    assert narrowed([QUESTION], [{"đoạn": [CONTEXT[0]["đoạn"][1]]}]) == []


def test_a_verified_retry_replaces_the_refusal():
    claim = ("Vùng biển Việt Nam rộng hơn 1 triệu km², gấp khoảng ba lần đất liền.", {}, [2])
    (lines, claims, allowed, _), asked = run([ANSWER], lambda text: claim)
    assert asked == [[2]] and lines == [ANSWER] and claims == [claim] and 2 in allowed


def test_an_unverified_retry_keeps_the_refusal():
    (lines, claims, _, _), asked = run(["Vùng biển rộng khoảng 2 triệu km²."], lambda text: None)
    assert asked == [[2]] and lines == ["[THIẾU]"] and claims == [None]


def test_a_second_refusal_asks_nothing_more():
    (lines, _, _, _), asked = run(["[THIẾU]"], lambda text: None)
    assert len(asked) == 1 and lines == ["[THIẾU]"]


def test_an_answer_covering_every_part_is_not_retried():
    asked = []
    told = "Vùng biển Việt Nam rộng hơn 1 triệu km²."
    lines, claims, _, _ = second_look([told + " [2]"], [(told, {}, [2])], {2}, ({}, {}), parts=[QUESTION],
                                      evidence={QUESTION: [2]}, context=CONTEXT,
                                      ask=lambda *a: asked.append(a) or [], check=None, still_open=unanswered_parts)
    assert asked == [] and lines == [told + " [2]"]


def test_an_open_part_without_refusal_is_retried():
    # No [THIẾU], but no claim gives the asked size. / Không có [THIẾU] nhưng chưa ý nào nêu độ rộng được hỏi.
    claim = ("Vùng biển Việt Nam rộng hơn 1 triệu km².", {}, [2])
    asked = []

    def check(texts, ids):
        return texts, [claim], set(ids), ({}, {})
    lines, claims, _, _ = second_look(["Biển có vị trí quan trọng. [1]"], [None], {1, 2, 3, 4}, ({}, {}),
                                      parts=[QUESTION], evidence={QUESTION: [1, 2, 3, 4]}, context=CONTEXT,
                                      ask=lambda still, narrow, ids: asked.append(ids) or ["x"], check=check,
                                      still_open=unanswered_parts)
    assert asked == [[2]] and claims[-1] == claim


def test_a_model_failure_on_the_retry_keeps_the_verified_answer():
    def ask(still, narrow, ids):
        raise TimeoutError("GENERATOR_TIMEOUT")
    kept = ("Ý đã xác minh.", {}, [9])
    lines, claims, _, _ = second_look(["Ý đã xác minh. [9]", "[THIẾU]"], [kept, None], {9}, ({}, {}), parts=[QUESTION],
                                      evidence={QUESTION: [1, 2, 3, 4]}, context=CONTEXT, ask=ask, check=None,
                                      still_open=unanswered_parts)
    # The refusal stays, so the answer is partial and never cached. / Câu báo thiếu còn nên câu trả lời là một phần, không cache.
    assert lines == ["Ý đã xác minh. [9]", "[THIẾU]"] and claims == [kept, None]


def test_a_retry_line_with_a_verified_clause_beside_the_mark_is_kept():
    claim = ("Vùng biển Việt Nam rộng hơn 1 triệu km².", {}, [2])
    mixed = "Có hơn 1 triệu km². [2] [THIẾU]"
    (lines, claims, _, _), _ = run([mixed], lambda text: claim if "[2]" in text else None)
    assert lines == [mixed] and claims == [claim]


ASK = "Ai trình bày chuyên đề bảo vệ rừng đầu nguồn?"


def programme(link3=2, link2=None, split=False, extra=True):
    """A programme table: row 2 holds the presenter, rows 3 and 4 share its cell. / Bảng chương trình: hàng 2 giữ tên người
    trình bày, hàng 3 và 4 dùng chung ô đó."""
    row2 = {"id": 2, "text": "08h00 Chuyên đề chuyển đổi số nông thôn. Đồng chí Nguyễn Văn An trình bày."}
    if link2:
        row2["hang_dung_chung"] = [{"id": link2, "text": "..."}]
    row3 = {"id": 3, "text": "08h30 Chuyên đề bảo vệ rừng đầu nguồn trình bày.", "hang_dung_chung": [{"id": link3, "text": "..."}]}
    row4 = {"id": 4, "text": "09h00 Chuyên đề chuyển đổi số nông thôn tiếp.", "row_links": [{"id": 2, "text": "..."}]}
    other = [{"id": 5, "text": "Giải lao."}] if extra else []
    if split:   # Row 3 continues on the next page. / Hàng 3 nối sang trang sau.
        return [{"trang": 1, "đoạn": [row2, *other]}, {"trang": 2, "đoạn": [row3, row4]}]
    return [{"trang": 1, "đoạn": [row2, row3, row4, *other]}]


def ids(context):
    return [item["id"] for group in context for item in group["đoạn"]]


def test_a_shared_cell_row_keeps_its_owner_on_the_same_or_next_page():
    assert ids(narrowed([ASK], programme())) == [2, 3]
    assert ids(narrowed([ASK], programme(split=True))) == [2, 3]


def test_the_owner_stays_even_when_another_part_already_used_it():
    assert ids(narrowed([ASK], programme(), used={2})) == [2, 3]


def test_a_row_whose_owner_is_missing_or_out_of_scope_is_dropped():
    assert 3 not in ids(narrowed([ASK], programme(link3=99)))


def test_links_are_followed_through_cycles_and_many_levels():
    assert ids(narrowed([ASK], programme(link2=3))) == [2, 3]          # 3 → 2 → 3
    assert ids(narrowed([ASK], programme(link2=5))) == [2, 3, 5]       # 3 → 2 → 5


def test_the_full_set_again_is_not_asked_twice():
    assert narrowed([ASK], programme(link2=4, extra=False)) == []
