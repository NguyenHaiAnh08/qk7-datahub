"""The "Chưa xác định được" note names real open parts, never a fragment of the question, and a sentence that copies the
question's unaccented words back is not published as the model's own.
Lời báo "Chưa xác định được" chỉ nêu vế thật còn mở, không bao giờ là mảnh vụn của câu hỏi; câu chép lại chữ không dấu
của câu hỏi không được phát như lời của model."""
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Luong2_Truy_Van"))

from ask_split import split_asks  # noqa: E402
from fact_check import problems  # noqa: E402
from query_plan import QueryPlan  # noqa: E402


def parts(question):
    return QueryPlan.build(question, "search").parts


def test_the_comma_before_va_belongs_to_neither_ask():
    question = ("Trong năm 2027 ngành đất đai phải làm xong việc gì, và hệ thống thông tin đất đai quốc gia phải kết "
                "nối được với những dữ liệu nào?")
    first, second = split_asks(question)
    assert first == "Trong năm 2027 ngành đất đai phải làm xong việc gì?"
    assert second.endswith("(Trong năm 2027 ngành đất đai phải làm xong việc gì)?") and ",)" not in second


@pytest.mark.parametrize("question, expected", [
    # Each side names what is compared; the yes/no tail and the end mark belong to the whole question.
    # Mỗi phía nêu đối tượng được so; đuôi có/không và dấu cuối thuộc cả câu hỏi.
    ("Quy định mới có giữ nguyên số điều so với Quy định 37 không?",
     ("Quy định mới có giữ nguyên số điều", "Quy định 37")),
    ("So sánh số nhóm nhiệm vụ, giải pháp của Nghị quyết đổi mới mô hình phát triển với Nghị quyết về biển.",
     ("So sánh số nhóm nhiệm vụ, giải pháp của Nghị quyết đổi mới mô hình phát triển", "Nghị quyết về biển")),
    # "So với trước" names nothing: the question stays whole. / "So với trước" không nêu gì: giữ nguyên câu hỏi.
    ("Ở các Điều 10, 15 và 17, đảng viên bị cấm thêm những gì hoặc phải làm thêm gì so với trước?",
     ("Ở các Điều 10, 15 và 17, đảng viên bị cấm thêm những gì hoặc phải làm thêm gì so với trước?",)),
])
def test_a_comparison_splits_only_into_named_sides(question, expected):
    assert parts(question) == expected


def test_questions_without_a_comparison_keep_their_parts():
    assert parts("Đồng chí Phạm Gia Túc giữ chức vụ gì?") == ("Đồng chí Phạm Gia Túc giữ chức vụ gì?",)
    assert parts("So sánh hai nghị quyết?") == ("So sánh hai nghị quyết?",)


RAW = "Tại Hội nghị hôm nay, báo cáo tập trung trình bày 05 nội dung chủ yếu:"


def test_the_questions_unaccented_words_copied_back_are_no_wording():
    question = "Bao cao ve doi moi mo hinh phat trien trinh bay nhung noi dung chu yeu nao?"
    copied = ("Báo cáo tại Hội nghị hôm nay tập trung trình bày 05 nội dung chủ yếu về bao cao vế đối với mô hình phát "
              "triển trình bày những nội dung chủ yếu.")
    assert "sai_dau" in problems(copied, [RAW], [RAW], question)


@pytest.mark.parametrize("question", [
    "Báo cáo tại Hội nghị trình bày mấy nội dung chủ yếu?",       # Accented question. / Câu hỏi có dấu.
    "Bao cao tai Hoi nghi trinh bay may noi dung chu yeu?",       # Unaccented question. / Câu hỏi không dấu.
])
def test_a_faithful_sentence_passes_with_either_question(question):
    assert "sai_dau" not in problems("Báo cáo tại Hội nghị tập trung trình bày 05 nội dung chủ yếu.", [RAW], [RAW],
                                     question)


def test_a_word_written_as_in_the_question_stays_a_question_word():
    # "mới" is in the question as written, though the source only has "mọi". / "mới" có đúng trong câu hỏi.
    raw = "Mọi đảng viên phải gương mẫu thực hiện quy định."
    assert "sai_dau" not in problems("Quy định mới yêu cầu mọi đảng viên phải gương mẫu thực hiện.", [raw], [raw],
                                     "Quy định mới yêu cầu gì?")


def test_own_words_beside_an_accented_question_are_no_unaccented_copy():
    # "sự", "so" fold onto source words ("sử", "số") but are words of their own; the question has tone marks.
    # "sự", "so" trùng dạng bỏ dấu với từ nguồn ("sử", "số") nhưng là từ riêng; câu hỏi có dấu.
    raw = "Nghị quyết đề ra 07 nhóm nhiệm vụ về sử dụng đất; số nhóm của nghị quyết về biển là 05."
    question = "So sánh số nhóm nhiệm vụ trong việc sử dụng đất?"
    assert "sai_dau" not in problems("Có sự khác biệt: so với 05 nhóm, nghị quyết đề ra 07 nhóm.", [raw], [raw], question)
