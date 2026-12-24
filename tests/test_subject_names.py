"""Local units and abbreviated names in the subject check (subject_names, query_plan).
Đơn vị hành chính và tên viết tắt trong kiểm tra chủ thể (subject_names, query_plan)."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "Luong2_Truy_Van"))

from query_plan import answers_about, claim_relevant  # noqa: E402
from subject_names import _body_names, _places, _proper_names, places_conflict  # noqa: E402


def _both(question, answer, source=None):
    """Whole-answer and per-claim verdicts for one answer citing one passage.
    Kết luận cho cả câu trả lời và cho từng ý khi câu trả lời dẫn một đoạn."""
    claim, rows = (answer, {}, [7]), {7: {"version": 1, "raw": source or answer}}
    return answers_about(question, [claim], {1: {"name": "doc.pdf"}}, rows), claim_relevant(question, claim, rows)


@pytest.mark.parametrize("question", [
    # Case, tone marks and the question mark must not change the asked province.
    # Viết hoa, dấu thanh và dấu hỏi không được làm đổi tỉnh được hỏi.
    "Ai là Giám đốc Sở Giáo dục và Đào tạo tỉnh Bắc Ninh?", "ai la giam doc so giao duc va dao tao tinh bac ninh?",
    "ai la giam doc so giao duc va dao tao tinh bac ninh",
    "ai là giám đốc sở giáo dục và đào tạo tỉnh bắc ninh?", "AI LÀ GIÁM ĐỐC SỞ GIÁO DỤC VÀ ĐÀO TẠO TỈNH BẮC NINH?"])
@pytest.mark.parametrize("answer,source,expected", [
    # The same body in another province, or a sibling body with the same head, is another subject.
    # Cùng cơ quan ở tỉnh khác, hoặc cơ quan cùng chữ đầu khác, là chuyện khác.
    ("Ông Nguyễn Văn An là Giám đốc Sở Giáo dục và Đào tạo tỉnh Bắc Giang.", None, False),
    ("Ong Nguyen Van An la Giam doc So Giao duc va Dao tao tinh Bac Giang.", None, False),
    ("ông an là giám đốc sở giáo dục và đào tạo tỉnh bắc giang.", None, False),
    ("ong an la giam doc so giao duc va dao tao tinh bac giang.", None, False),
    ("Ông Nguyễn Văn An là Giám đốc Sở Giao thông vận tải tỉnh Bắc Ninh.", None, False),
    # The place the body sits in decides, not a place it visits, with or without a comma.
    # Nơi cơ quan đóng quyết định, không phải nơi nó đến, có hay không có dấu phẩy.
    ("Ông An là Giám đốc Sở Giáo dục và Đào tạo tỉnh Bắc Giang, đến thăm tỉnh Bắc Ninh.", None, False),
    ("Ông An là Giám đốc Sở Giáo dục và Đào tạo tỉnh Bắc Giang đến thăm tỉnh Bắc Ninh.", None, False),
    ("Ông An là Giám đốc Sở Giáo dục và Đào tạo tỉnh Bắc Ninh, đến thăm tỉnh Bắc Giang.", None, True),
    ("ông an là giám đốc sở giáo dục và đào tạo tỉnh bắc ninh.", None, True),
    # A body over a list of provinces answers for each of them. / Cơ quan phụ trách danh sách tỉnh trả lời cho từng tỉnh.
    ("Giám đốc Sở Giáo dục và Đào tạo tỉnh Bắc Giang và tỉnh Bắc Ninh là ông An.", None, True),
    ("Ông Nguyễn Văn An là Giám đốc Sở Giáo dục và Đào tạo tỉnh Bắc Ninh.", None, True),
    # A short rewording is kept when the cited source names the right province, or names none.
    # Diễn đạt ngắn được giữ khi nguồn được dẫn nêu đúng tỉnh, hoặc không nêu tỉnh nào.
    ("Ông An là giám đốc sở.", "Ông Nguyễn Văn An, Giám đốc Sở Giáo dục và Đào tạo tỉnh Bắc Ninh, phát biểu.", True),
    ("Ông Nguyễn Văn An là Giám đốc Sở Giáo dục và Đào tạo.", None, True),
])
def test_the_asked_province_is_told_from_another(question, answer, source, expected):
    """Sở Giáo dục và Đào tạo tỉnh Bắc Giang does not answer for tỉnh Bắc Ninh.
    Sở Giáo dục và Đào tạo tỉnh Bắc Giang không trả lời thay tỉnh Bắc Ninh."""
    assert _both(question, answer, source) == (expected, expected)


@pytest.mark.parametrize("question,answer,expected", [
    ("Ai là Chủ tịch UBND tỉnh Bắc Ninh?", "Ông An là Chủ tịch UBND tỉnh Bắc Giang.", False),
    ("Ai là Chủ tịch UBND tỉnh Bắc Ninh?", "Ông An là Chủ tịch UBND tỉnh Bắc Ninh.", True),
    ("Ai là Chủ tịch UBND TP Hà Nội?", "Ông An là Chủ tịch UBND TP. Hồ Chí Minh.", False),
    # The spelled-out form answers for the abbreviation. / Dạng viết đầy đủ trả lời cho dạng viết tắt.
    ("Ai là Chủ tịch UBND TP Hà Nội?", "Ông An là Chủ tịch Ủy ban nhân dân thành phố Hà Nội.", True),
    ("Ai là Chủ tịch UBND tỉnh Bắc Ninh?", "Ông An là Chủ tịch UBND tỉnh Bắc Giang, đến làm việc tại tỉnh Bắc Ninh.", False),
    ("ai la chu tich ubnd tinh bac ninh", "Ông An là Chủ tịch Ủy ban nhân dân tỉnh Bắc Giang.", False),
    ("ai la chu tich ubnd tinh bac ninh", "Ông An là Chủ tịch Ủy ban nhân dân tỉnh Bắc Ninh.", True),
    # Another body in the asked place is another subject. / Cơ quan khác cùng địa bàn là chuyện khác.
    ("Ai là Chủ tịch HĐND tỉnh Bắc Ninh?", "Ông An là Chủ tịch UBND tỉnh Bắc Ninh.", False),
    ("Ai là Bí thư Tỉnh ủy Bắc Ninh?", "Ông An là Bí thư Tỉnh ủy Bắc Giang.", False),
    ("Ai là Bí thư Thành ủy Hà Nội?", "Ông An là Bí thư Thành ủy Hà Nội.", True),
    # A question naming no province is never blocked by one. / Câu hỏi không nêu tỉnh không bị tỉnh nào chặn.
    ("Tình hình kinh tế xã hội năm 2024 thế nào?", "Kinh tế tỉnh Bắc Ninh tăng trưởng 7%.", True),
    ("cach tinh thue thu nhap ca nhan nhu the nao", "Thu nhập tính thuế tại tỉnh Bắc Ninh tăng.", True),
    # "so" opens a body only after a title, so "so luong" (số lượng) asks for no body.
    # "so" chỉ mở tên cơ quan sau chức danh, nên "so luong" (số lượng) không hỏi cơ quan nào.
    ("so luong giao vien tinh bac ninh la bao nhieu", "Sở Giáo dục và Đào tạo tỉnh Bắc Ninh có 5.000 giáo viên.", True),
])
def test_local_bodies_and_abbreviations(question, answer, expected):
    """UBND, TP, Tỉnh ủy and Thành ủy carry their place; the place decides; UBND is Ủy ban nhân dân.
    UBND, TP, Tỉnh ủy, Thành ủy mang địa danh; địa danh quyết định; UBND là Ủy ban nhân dân."""
    assert _both(question, answer) == (expected, expected)


@pytest.mark.parametrize("text,loose,places", [
    ("Ai là Chủ tịch UBND TP. Hồ Chí Minh?", False, {"ho chi minh"}),
    ("ai la bi thu tinh uy bac ninh", True, {"bac ninh"}),
    # Words that only look like a unit word name no place. / Từ chỉ giống từ chỉ đơn vị không nêu địa danh nào.
    ("tinh hinh kinh te xa hoi", True, set()),
    ("chính sách xã hội của tỉnh, thành phố", True, set()),
    # Lower-case evidence is never read loosely. / Bằng chứng viết thường không được đọc lỏng.
    ("ủy ban nhân dân tỉnh chỉ đạo", False, set()),
])
def test_places_read_only_clear_local_units(text, loose, places):
    """Only a unit word followed by a name gives a place. / Chỉ từ chỉ đơn vị kèm tên mới cho địa danh."""
    assert _places(text, loose) == places


def test_a_place_named_once_among_others_is_no_conflict():
    """A passage listing several provinces, the asked one among them, does not conflict.
    Đoạn liệt kê nhiều tỉnh, có tỉnh được hỏi, không mâu thuẫn."""
    assert not places_conflict("Tỉnh Bắc Ninh đạt chỉ tiêu nào?", "Tỉnh Bắc Giang và tỉnh Bắc Ninh đều đạt chỉ tiêu.")
    assert places_conflict("Tỉnh Bắc Ninh đạt chỉ tiêu nào?", "Tỉnh Bắc Giang và tỉnh Lạng Sơn đều đạt chỉ tiêu.")


def test_abbreviations_leave_the_name_they_belong_to():
    """UBND TP Hà Nội is compared as Hà Nội; a lone code stays as it is.
    UBND TP Hà Nội được so theo Hà Nội; mã đứng riêng giữ nguyên."""
    assert _proper_names("UBND TP Hà Nội ban hành quyết định nào?") == {"ha noi"}
    assert _proper_names("Giấy phép hành nghề số QY230262 cấp cho ai?") == {"qy230262"}


@pytest.mark.parametrize("source, expected", [
    # Two of the five subject words; "bằng cách nào" only shapes the question.
    # Hai trong năm từ chủ đề; "bằng cách nào" chỉ là khung câu hỏi.
    ("Tài liệu hội nghị được đăng tải trên Cổng thông tin điện tử để tải về.", True),
    # One subject word is still too little. / Một từ chủ đề vẫn là quá ít.
    ("Hội nghị diễn ra trong một ngày tại hội trường tỉnh.", False),
])
def test_question_frame_words_are_not_subject_words(source, expected):
    question = "Đại biểu lấy tài liệu của hội nghị bằng cách nào?"
    assert _both(question, source)[0] is expected


def test_frame_words_stay_when_few_subject_words_remain():
    # Dropping the frame would leave under four words: the full count still applies.
    # Bỏ khung thì còn dưới bốn từ: vẫn tính trên toàn bộ từ của câu hỏi.
    question = "Tài liệu được lấy bằng cách nào ở đâu?"
    assert _both(question, "Tài liệu gửi kèm giấy mời.")[0] is False


@pytest.mark.parametrize("question", [
    "Đất của các công ty nông, lâm nghiệp bỏ không sẽ xử lý ra sao?",
    "những sở nào phải báo cáo hằng quý?",
])
def test_a_plural_kind_names_no_body(question):
    # "các công ty …" in a question capitalising only its first word is a kind, not one named body.
    # "các công ty …" trong câu hỏi chỉ viết hoa chữ đầu là một loại, không phải một cơ quan có tên.
    assert _body_names(question)[0] == []


def test_a_plural_kind_does_not_reject_the_answer():
    question = "Đất của các công ty nông, lâm nghiệp bỏ không hoặc giao khoán sai sẽ xử lý ra sao?"
    source = ("Đất của các công ty nông, lâm nghiệp sử dụng không đúng mục đích, bỏ không hoặc giao khoán sai "
              "quy định thì Nhà nước thu hồi để giao cho địa phương quản lý.")
    assert _both(question, source)[0] is True


def test_a_lower_case_named_body_is_still_read():
    assert _body_names("ai là giám đốc công ty điện lực hà nội?")[0] == ["cong ty dien luc ha noi"]
