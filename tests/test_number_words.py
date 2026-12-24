"""A figure is backed by a number word only when the source uses that word as the same count.
Con số chỉ được chữ số của nguồn chứng minh khi nguồn dùng chữ đó làm đúng số đếm ấy."""
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "Luong2_Truy_Van")]

from fact_check import WORDING, problems  # noqa: E402
from number_words import spelled_values  # noqa: E402

sys.path.insert(0, str(ROOT / "tests"))
from test_own_words import verify as pipeline  # noqa: E402

QUESTION = "Quy chế đề ra bao nhiêu nhóm biện pháp?"


def verdict(text, source):
    """'wrong' (the figure is not in the source), 'doubt' (a wording doubt for the meaning check) or 'ok'.
    'wrong' (con số không có trong nguồn), 'doubt' (nghi vấn lời văn để model xét nghĩa) hoặc 'ok'."""
    found = problems(text, [source], [source], QUESTION)
    if "so_lieu" in found:
        return "wrong"
    return "doubt" if "so_chu" in found else "ok"


def test_a_count_doubt_goes_to_the_meaning_check():
    assert "so_chu" in WORDING


@pytest.mark.parametrize("source", [
    "Quy chế gồm các mục tiêu đến năm 2030 và 4 nhóm biện pháp.",   # A calendar year. / Năm lịch.
    "Hằng năm, các bộ rà soát 4 nhóm biện pháp.",                     # "Every year". / "Hằng năm".
    "Kế hoạch thực hiện trong 40 năm tới với 4 nhóm biện pháp.",     # Years as a unit. / Năm là đơn vị thời gian.
    "Hội nghị khai mạc ngày thứ năm với 4 nhóm biện pháp.",          # Thursday. / Ngày thứ năm.
    "Sửa đổi năm mươi điều với 4 nhóm biện pháp.",                   # "năm mươi" is 50, not 5. / Là 50, không phải 5.
])
def test_the_word_nam_that_is_no_count_backs_no_five(source):
    assert verdict("Quy chế có 5 nhóm biện pháp.", source) == "wrong"


@pytest.mark.parametrize("source", [
    "Đổi mới tư duy và thu hút đầu tư với 3 nhóm biện pháp.",   # "tư duy", "đầu tư".
    "Thông tư này quy định 3 nhóm biện pháp.",                  # "Thông tư".
])
def test_the_word_tu_inside_another_word_backs_no_four(source):
    assert verdict("Quy chế có 4 nhóm biện pháp.", source) == "wrong"


def test_mot_so_is_no_count_of_one():
    assert verdict("Quy chế có 1 biện pháp.", "Quy chế nêu một số giải pháp và 3 nhóm biện pháp.") == "wrong"
    # A word between leaves the meaning check to decide. / Có chữ chen giữa thì để model xét nghĩa.
    assert verdict("Quy chế có 1 nhiệm vụ.", "Quy chế nêu một số nhiệm vụ.") == "doubt"


@pytest.mark.parametrize("text, source", [
    ("Quy chế có 5 nhóm biện pháp.", "Quy chế đề ra năm nhóm biện pháp."),
    ("Quy chế có 5 nhóm biện pháp.", "Quy chế đề ra năm (5) nhóm biện pháp."),   # The digit is there. / Có chữ số.
    ("Quy chế có 5 nhóm biện pháp.", "Năm nhóm biện pháp được đề ra."),            # Capital at the start. / Chữ hoa đầu câu.
    ("Quy chế có 4 nhóm biện pháp.", "Quy chế đề ra bốn nhóm biện pháp."),
    ("Quy chế có 6 yêu cầu.", "Quy chế đề ra sáu yêu cầu."),
    ("Hội nghị lần thứ 5 đã họp.", "Hội nghị lần thứ năm đã họp."),               # Ordinal. / Số thứ tự.
    ("Nhiệm vụ thứ 4 là đào tạo.", "Nhiệm vụ thứ tư là đào tạo."),
    ("Hoàn thành trong quý 4.", "Hoàn thành trong quý tư."),
    ("Có 15 tỉnh tham gia.", "Có mười lăm tỉnh tham gia."),                        # Compound numbers. / Số ghép.
    ("Có 24 xã tham gia.", "Có hai mươi tư xã tham gia."),
    ("Có 35 xã tham gia.", "Có ba mươi lăm xã tham gia."),
    ("Có 50 xã tham gia.", "Có năm mươi xã tham gia."),
    ("Có 500 hộ tham gia.", "Có năm trăm hộ tham gia."),
])
def test_a_number_word_used_as_the_same_count_backs_the_figure(text, source):
    assert verdict(text, source) == "ok"


@pytest.mark.parametrize("text, source", [
    ("Quy chế có 5 nhóm biện pháp.", "Quy chế đề ra năm loại nhóm biện pháp."),   # A word between. / Chữ chen giữa.
    ("Quy chế có 6 nhiệm vụ.", "Quy chế đề ra sáu yêu cầu."),                    # Another noun. / Danh từ khác.
])
def test_a_count_worded_differently_is_left_to_the_meaning_check(text, source):
    assert verdict(text, source) == "doubt"


def test_parts_of_a_compound_back_no_figure():
    assert verdict("Có 5 xã tham gia.", "Có năm mươi xã tham gia.") == "wrong"
    assert verdict("Có 4 xã tham gia.", "Có hai mươi tư xã tham gia.") == "wrong"


def test_spelled_values_skip_years_and_read_compounds():
    assert spelled_values("đến năm 2030, hằng năm") == {5}   # "hằng năm" stays a word the caller may weigh.
    assert spelled_values("năm 2030") == set()
    assert spelled_values("hai mươi tư xã và năm trăm hộ") == {24, 500}
    assert spelled_values("phần trăm") == set()


def test_a_capitalised_year_is_no_count():
    assert verdict("Quy chế có 5 nhóm biện pháp.", "Năm 2030, quy chế có 4 nhóm biện pháp.") == "wrong"
    assert spelled_values("Năm 2030") == set() and spelled_values("Năm nhóm") == {5}


def test_a_source_without_tone_marks_backs_no_count():
    # The gate reads number words with their tone marks only: "nam" may be "nam" (south), so it backs nothing.
    # Cổng chỉ đọc chữ số có dấu: "nam" có thể là "phía nam", nên không chứng minh gì.
    assert verdict("Quy chế có 5 nhóm biện pháp.", "Quy che de ra nam nhom bien phap.") == "wrong"


SOURCE = "Quy chế đề ra năm loại nhóm biện pháp để cải cách thủ tục."
WRITTEN = "Quy chế có 5 nhóm biện pháp để cải cách thủ tục."


def test_a_count_doubt_rejected_by_the_meaning_check_never_reaches_the_answer():
    asked = []
    shown = pipeline(WRITTEN, question=QUESTION, raw=SOURCE, judge=lambda doubts: asked.extend(doubts) or set())
    assert [sentence for sentence, _ in asked] == [WRITTEN]   # The doubt went to the judge. / Nghi vấn đã tới model xét nghĩa.
    assert "5 nhóm" not in (shown or "")                       # Dropped or quoted word for word. / Bị loại hoặc trích nguyên văn.
    assert shown is None or SOURCE in shown


def test_a_count_doubt_approved_by_the_meaning_check_keeps_the_wording():
    shown = pipeline(WRITTEN, question=QUESTION, raw=SOURCE, judge=lambda doubts: set(doubts))
    assert WRITTEN in (shown or "")


def test_a_year_read_as_a_count_never_reaches_the_meaning_check():
    source = "Quy chế đặt mục tiêu đến năm 2030 với 4 nhóm biện pháp để cải cách thủ tục."
    asked = []
    shown = pipeline(WRITTEN, question=QUESTION, raw=source, judge=lambda doubts: asked.extend(doubts) or set(doubts))
    assert WRITTEN not in [sentence for sentence, _ in asked]
    assert "5 nhóm" not in (shown or "")
