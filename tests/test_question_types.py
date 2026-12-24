"""Question kinds and adaptive output budget. / Dạng câu hỏi và ngân sách đầu ra thích ứng."""
import sys
from pathlib import Path

sys.path[:0] = [str(Path(__file__).resolve().parents[1] / "Luong2_Truy_Van")]

from question_types import adapt_budget, classify  # noqa: E402


def test_kinds_follow_the_form_of_asking():
    assert classify("Nghị quyết đề ra bao nhiêu nhóm mục tiêu?")[0] == "numeric"
    assert classify("Khi nào Luật Đất đai có hiệu lực?")[0] == "temporal"
    assert classify("Tóm tắt nội dung chuyên đề bảo vệ môi trường")[0] == "summary"
    assert classify("Ai chủ trì hội nghị?")[0] == "person"
    assert classify("So sánh quan điểm về biển và môi trường")[0] == "compare"
    assert classify("Nêu các giải pháp phát triển kinh tế biển")[0] == "list"
    assert classify("Quan điểm thứ hai nói gì?")[0] == "section"
    assert classify("Những vấn đề nảy sinh đặt ra yêu cầu phát triển quốc gia biển mạnh là gì?")[0] == "list"
    assert classify("Các thách thức đối với kinh tế biển là gì?")[0] == "list"
    assert classify("Biển")[0] == "vague"
    assert classify("Đảng viên được sử dụng mạng xã hội như thế nào?")[0] == "detail"


def test_output_follows_the_amount_of_answer_material_not_the_question_kind():
    from dataclasses import dataclass

    @dataclass(frozen=True)
    class Policy:
        output: int
        context: int

    words = lambda text: len(text.split())  # noqa: E731
    fact = [dict(text="Luật có hiệu lực từ ngày 01/8/2024.", focus=True), dict(text="Đoạn phụ " * 200)]
    # A short answer still gets room for one sentence and three whole quotes; the model stops by itself.
    # Câu trả lời ngắn vẫn đủ chỗ cho một câu và ba trích dẫn trọn vẹn; model tự dừng khi xong.
    short = adapt_budget(Policy(420, 4096), fact, 1, words)
    assert (short.output, short.context) == (900, 6144)
    section = [dict(text="ý " * 25, focus=True) for _ in range(9)]
    middle = adapt_budget(Policy(420, 4096), section, 1, words)
    assert middle.output == 900 and middle.context == 6144
    larger = adapt_budget(Policy(420, 4096), section * 2, 1, words)
    assert larger.output == 120 + 2 * 450 and larger.context == 6144
    long = adapt_budget(Policy(420, 4096), section * 3, 2, words)
    assert (long.output, long.context) == (1200, 6144)
    unmarked = adapt_budget(Policy(420, 4096), [dict(text="ý " * 100)] * 6, 1, words)
    assert unmarked.output == 120 + 2 * 400 and unmarked.context == 6144


def test_a_counted_group_at_the_start_asks_for_a_list():
    from question_types import classify

    assert "list" in classify("Sáu yêu cầu đối với các bộ, ngành, địa phương là gì?")
    assert "list" in classify("3 giải pháp đột phá gồm những gì?")
    assert "list" not in classify("Năm 2025 GDP đạt bao nhiêu?")
