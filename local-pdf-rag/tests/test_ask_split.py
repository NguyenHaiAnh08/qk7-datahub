"""Combined questions are split into their asks. / Câu hỏi gộp được tách thành từng vế hỏi."""
import sys
from pathlib import Path

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parents[1] / "Luong2_Truy_Van")]

from ask_split import split_asks  # noqa: E402


def test_two_asks_joined_by_va_become_two_parts_and_the_second_keeps_the_subject():
    parts = split_asks("Quyết định 6256/QĐ-BQP thu hồi bao nhiêu giấy phép hành nghề và ai ký quyết định?")
    assert parts == ("Quyết định 6256/QĐ-BQP thu hồi bao nhiêu giấy phép hành nghề?",
                     "Ai ký quyết định (Quyết định 6256/QĐ-BQP thu hồi bao nhiêu giấy phép hành nghề)?")
    assert len(split_asks("Ai ký Kế hoạch tổ chức Hội nghị và buổi tổng duyệt diễn ra lúc nào?")) == 2


def test_a_single_ask_with_va_inside_its_topic_stays_whole():
    for question in ("Những vấn đề nảy sinh trong nước và thế giới đặt ra yêu cầu gì?",
                     "Ai trình bày chuyên đề về kinh tế và môi trường?",
                     "Tóm tắt nội dung về đất đai và môi trường"):
        assert split_asks(question) == (question,)


def test_a_second_ask_about_the_same_items_stays_whole_but_counts_as_two_asks():
    from ask_split import multi_ask

    question = "Nghị quyết có bao nhiêu nhóm quan điểm chỉ đạo và đó là những quan điểm nào?"
    assert split_asks(question) == (question,)
    assert multi_ask(question) and not multi_ask("Nghị quyết có bao nhiêu nhóm quan điểm chỉ đạo?")


def test_one_claim_holding_a_typed_value_answers_every_ask_it_covers():
    from query_plan import unanswered_parts

    parts = ("Danh sách thu hồi gồm bác sĩ nào?", "Cấp ngày nào (Danh sách thu hồi gồm bác sĩ nào)?")
    claims = [("Họ và tên: Phạm Thị Lương; Ngày cấp: 28/7/2025; Danh sách thu hồi.", [7])]
    assert unanswered_parts(parts, dict.fromkeys(parts, {7}), claims) == []
    # An untyped ask still needs its own claim. / Vế không có kiểu trường vẫn cần ý riêng.
    plain = ("Danh sách thu hồi gồm bác sĩ nào?", "Danh sách thu hồi gồm chức danh nào?")
    assert len(unanswered_parts(plain, dict.fromkeys(plain, {7}), claims)) == 1


def test_a_typed_ask_is_answered_by_a_verified_claim_from_the_gathered_section():
    from query_plan import unanswered_parts

    part = "Quy định về những điều đảng viên không được làm có bao nhiêu điều"
    claims = [("Quy định về những điều đảng viên không được làm có 19 điều.", [693])]
    assert unanswered_parts((part,), {part: {719}}, claims) == []
    # Without the asked value it stays unanswered. / Thiếu giá trị được hỏi thì vẫn chưa trả lời.
    assert unanswered_parts((part,), {part: {719}}, [("Quy định về đảng viên không được làm.", [693])]) == [part]
