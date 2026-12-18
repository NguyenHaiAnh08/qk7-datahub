"""Prose composition from verified statements. / Ghép văn xuôi từ câu đã xác minh."""
import sys
from pathlib import Path

sys.path[:0] = [str(Path(__file__).resolve().parents[1] / "Luong2_Truy_Van")]

from answer_composer import VAGUE_NOTE, compose, sentence, short_name  # noqa: E402


def item(text, version=1, doc="2. Chuyen de bien.pdf", heading="Quan điểm"):
    return dict(text=text, version=version, doc=doc, heading=heading)


def test_one_source_group_reads_as_one_paragraph_without_labels():
    out = compose([item("- Biển là trụ cột [1]"), item("+ Phát triển bền vững; [2]")])
    assert out == ["Biển là trụ cột. [1] Phát triển bền vững. [2]"]


def test_many_documents_are_labelled_by_document_and_heading():
    out = compose([item("Ý một [1]"), item("Ý hai [2]", version=2, doc="6. Chuyen de moi truong.pdf", heading="Giải pháp")])
    assert out == ["Theo Chuyen de bien, phần “Quan điểm”: Ý một. [1]",
                   "Theo Chuyen de moi truong, phần “Giải pháp”: Ý hai. [2]"]


def test_many_headings_in_one_document_name_only_the_heading():
    out = compose([item("Ý một [1]"), item("Ý hai [2]", heading="Mục tiêu")])
    assert out == ["Ở phần “Quan điểm”: ý một. [1]", "Ở phần “Mục tiêu”: ý hai. [2]"]


def test_numeric_answer_leads_and_vague_answer_suggests_narrowing():
    rows = [item("Không có số [1]"), item("Đạt 6 nhóm mục tiêu [2]", heading="Mục tiêu")]
    assert compose(rows, ("numeric",))[0].startswith("Ở phần “Mục tiêu”: đạt 6")
    assert compose(rows, ("vague",))[-1] == VAGUE_NOTE


def test_sentence_cleanup_keeps_source_words():
    assert sentence("Quan điểm thứ nhất: - Xây dựng biển mạnh [3][4]") == "Quan điểm thứ nhất: Xây dựng biển mạnh. [3][4]"
    assert sentence("a) Có hiệu lực từ 01/8/2024?") == "Có hiệu lực từ 01/8/2024?"
    assert short_name("7,8. Chuyen de Ban To chuc.pdf") == "Chuyen de Ban To chuc"
    assert compose([]) == []


def test_statements_under_presentation_headings_keep_their_layout():
    rows = [item("Mã 123 [1]"), item("# I. Nội dung\n  - Năm 2025 [2]")]
    assert compose(rows) == ["Mã 123 [1]", "# I. Nội dung\n  - Năm 2025 [2]"]


def test_short_name_keeps_numeric_codes_and_drops_list_numbering():
    # Only "N. " numbering is dropped, not document codes. / Chỉ bỏ số thứ tự "N. ", giữ số hiệu văn bản.
    assert short_name("1. Chuyen de ve luat dat dai.pdf") == "Chuyen de ve luat dat dai"
    assert short_name("143-KH_0001_dadongdau.pdf") == "143-KH_0001_dadongdau"


def test_bare_number_heading_is_not_used_as_label():
    items = [dict(text="Ý một. [1]", version=1, doc="a.pdf", heading="5."),
             dict(text="Ý hai. [2]", version=2, doc="b.pdf", heading="5.")]
    assert "phần" not in " ".join(compose(items, ("detail",)))


def test_proper_names_keep_capitals_and_roman_headings_are_not_labels():
    items = [dict(text="Ban Chấp hành Trung ương đã ban hành. [1]", version=1, doc="a.pdf", heading="Bối cảnh"),
             dict(text="Ý hai. [2]", version=1, doc="a.pdf", heading="II.")]
    out = compose(items, ("detail",))
    assert out[0] == "Ở phần “Bối cảnh”: Ban Chấp hành Trung ương đã ban hành. [1]"
    assert out[1] == "Ý hai. [2]"


def test_table_rows_read_as_column_titles_and_values():
    header = ["TT", "Họ và tên", "Số GPHN (CCHN)", "Ngày cấp"]
    items = [dict(text="4 | NGUYỄN VĂN BIÊN | QY180100 | 19/9/2023 [3]", version=1, doc="QD.pdf", heading="", header=header)]
    assert compose(items, ("table",)) == ["Họ và tên: NGUYỄN VĂN BIÊN; Số GPHN (CCHN): QY180100; Ngày cấp: 19/9/2023. [3]"]
    # A written sentence is left as it is. / Câu đã viết giữ nguyên.
    assert compose([dict(items[0], text="Giấy phép QY180100 cấp ngày 19/9/2023. [3]")], ("table",)) == [
        "Giấy phép QY180100 cấp ngày 19/9/2023. [3]"]


def test_points_after_a_lead_in_are_listed_one_per_line():
    from answer_composer import compose

    items = [dict(text="Nhiều vấn đề đặt ra yêu cầu: [1]", version=1, heading="I."),
             dict(text="Thứ nhất, vị trí địa chiến lược. [2]", version=1, heading="I."),
             dict(text="Thứ hai, đổi mới quản trị. [3]", version=1, heading="I.")]
    assert compose(items, ("list",)) == [
        "Nhiều vấn đề đặt ra yêu cầu: [1]\n- Thứ nhất, vị trí địa chiến lược. [2]\n- Thứ hai, đổi mới quản trị. [3]"]
    assert compose(items, ("detail",))[0].startswith("Nhiều vấn đề đặt ra yêu cầu. [1] Thứ nhất")


def test_a_list_announced_in_one_section_and_given_in_the_next_stays_one_list():
    from answer_composer import compose

    items = [dict(text="Nghị quyết gồm 5 nhóm quan điểm như sau: [1]", version=1, heading="III."),
             dict(text="Quan điểm thứ nhất - Xác định vai trò của biển: [2]", version=1, heading="1."),
             dict(text="Quan điểm thứ hai - Đổi mới tư duy: [3]", version=1, heading="1.")]
    assert compose(items, ("numeric", "list")) == [
        "Nghị quyết gồm 5 nhóm quan điểm như sau: [1]\n- Quan điểm thứ nhất - Xác định vai trò của biển. [2]"
        "\n- Quan điểm thứ hai - Đổi mới tư duy. [3]"]


def test_marked_points_are_listed_without_a_lead_and_a_stray_address_is_dropped():
    from answer_composer import compose

    items = [dict(text="Quan điểm thứ nhất - Vai trò của biển: [1]", version=1, heading="1."),
             dict(text="Thưa đồng chí, quan điểm thứ hai là đổi mới tư duy. [2]", version=1, heading="1."),
             dict(text="(3) Huy động nguồn lực. [3]", version=1, heading="1.")]
    assert compose(items, ("list",)) == [
        "Quan điểm thứ nhất - Vai trò của biển: [1]\n- Quan điểm thứ hai là đổi mới tư duy. [2]\n- (3) Huy động nguồn lực. [3]"]


def test_softening_the_first_word_keeps_upper_case_titles_and_names():
    from answer_composer import soften

    assert soften("TRƯỚNG BAN Trịnh Văn Quyết") == "TRƯỚNG BAN Trịnh Văn Quyết"
    assert soften("Trịnh Văn Quyết ký") == "Trịnh Văn Quyết ký"
    assert soften("Kế hoạch được ký") == "kế hoạch được ký"
