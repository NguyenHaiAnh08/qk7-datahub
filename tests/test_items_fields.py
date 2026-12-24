"""Numbered agenda items, labelled lists and clock-time agenda questions. / Mục có số, danh sách có nhãn, câu hỏi theo giờ."""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "Luong2_Truy_Van")]

from agenda_items import item_facts  # noqa: E402
from agenda_rows import agenda_facts  # noqa: E402
from field_lists import field_facts  # noqa: E402

PLAN, TABLE = 1, 2
SCOPE = {PLAN: {"doc": "kh", "name": "143-KH.pdf"}, TABLE: {"doc": "ct", "name": "Chuong trinh hoi nghi.pdf"}}


def rows(lines, version, start, step=3):
    """Chunk rows; plan ids need not be contiguous, table cells are. / Hàng đoạn; mã kế hoạch không cần liền nhau, ô bảng thì liền."""
    return {start + n * step: dict(id=start + n * step, version=version, page=1, raw=raw) for n, raw in enumerate(lines)}


PLAN_ROWS = rows(["- Từ 09h45 - 10h20 (35 phút) Đảng ủy Chính phủ truyền đạt.",
                  "+ Chuyên đề 6 “Nghị quyết về sửa đổi Luật đất đai”", "3",
                  "+ Chuyên đề 7 \"Kết luận về bảo vệ môi trường và chủ động ứng phó với",
                  "biến đổi khí hậu trong thời kỳ mới ”.",
                  "- Từ 10h20 - 10h35 (15 phút): Nghỉ giải lao."], PLAN, 100)
TABLE_ROWS = rows(["08h10 - 08h45 (35 phút) | Chuyên đề “Nghị quyết về đổi mới mô hình” | Đồng chí Nguyễn Thanh Nghị Ủy viên Bộ Chính trị",
                   "Chuyên đề “Nghị quyết về quốc gia biển mạnh”",
                   "09h25 - 10h00 (35 phút) | Chuyên đề “Nghị quyết về Luật đất đai” | Đồng chí Phạm Gia Túc Ủy viên Bộ Chính trị",
                   "Chuyên đề “Kết luận về bảo vệ môi trường và chủ động ứng phó với biến đổi khí hậu trong thời kỳ mới”",
                   "10h00 - 10h15 (15 phút) | Nghỉ giải lao"], TABLE, 500, 1)


def test_numbered_item_reads_the_time_line_above_and_the_table_slot():
    asked = "Trong Hội nghị toàn quốc nghiên cứu, học tập lần thứ ba \"Chuyên đề 7\" diễn ra vào thời gian nào?"
    (text, sources, _), = item_facts(None, SCOPE, asked, {**PLAN_ROWS, **TABLE_ROWS})
    assert "từ 09h45 - 10h20 (35 phút); Đảng ủy Chính phủ truyền đạt." in text
    assert "biến đổi khí hậu trong thời kỳ mới”" in text and "Phạm Gia Túc" in text and "09h25 - 10h00" in text
    assert sources[:3] == [100, 109, 112] and 502 in sources and 503 in sources
    assert item_facts(None, SCOPE, "Chuyên đề 7 nói về nội dung gì?", PLAN_ROWS) == []


def test_clock_question_without_table_word_lists_every_content_of_the_row():
    (text, sources, _), = agenda_facts(None, SCOPE, "Cũng trong hội nghị đó, từ 8h10 đến 8h45 thực hiện nội dung gì?",
                                       TABLE_ROWS)
    assert text.startswith("Dòng 08h10 - 08h45: Chuyên đề “Nghị quyết về đổi mới mô hình”; Chuyên đề “Nghị quyết về quốc gia")
    assert "(thực hiện: Nguyễn Thanh Nghị)" in text and sources == [500, 501]


def test_labelled_list_is_copied_with_its_heading_and_stops_at_the_next_field():
    lines = rows(["II. ĐỊA ĐIỂM VÀ THÀNH PHẦN", "1. Điểm cầu Trung ương", "- Địa điểm: Phòng họp Diên Hồng.",
                  "- Thành phần tham dự:", "(1) Các đồng chí Lãnh đạo Đảng, Nhà nước;", "tiếp tục dòng (1).",
                  "(2) Các đồng chí Ủy viên Ủy ban Kiểm tra Trung ương.", "4", "2. Điểm cầu các tỉnh",
                  "- Thành phần tham dự: Lãnh đạo tỉnh ủy, thành ủy."], PLAN, 10)
    asked = "Thành phần tham dự Hội nghị toàn quốc nghiên cứu, học tập lần thứ ba gồm những ai"
    first, second = field_facts(None, SCOPE, asked, lines)
    assert first[0] == ("1. Điểm cầu Trung ương – Thành phần tham dự: (1) Các đồng chí Lãnh đạo Đảng, Nhà nước; "
                        "tiếp tục dòng (1). (2) Các đồng chí Ủy viên Ủy ban Kiểm tra Trung ương.")
    assert first[1] == [13, 19, 22, 25, 28]
    assert second[0] == "2. Điểm cầu các tỉnh – Thành phần tham dự: Lãnh đạo tỉnh ủy, thành ủy."
    assert field_facts(None, SCOPE, "Thành phần tham dự là bao nhiêu người?", lines) == []


def test_answer_opens_with_model_lead_in_or_question():
    import sys
    sys.path.insert(0, "Luong2_Truy_Van")
    from answer_address import address, lead_in
    q = "Chuyên đề 2 được truyền đạt lúc mấy giờ?"
    good = "Thưa đồng chí, về thời gian truyền đạt chuyên đề 2, tôi tìm được như sau:"
    assert lead_in(good, q) == good
    # New figures, names or source codes make it a claim, not a lead-in. / Số liệu, tên mới hay mã nguồn biến nó thành ý cần đối chiếu.
    assert lead_in("Thưa đồng chí, chuyên đề 2 do đồng chí Nguyễn Văn A truyền đạt lúc 9h:", q) is None
    assert lead_in("Đồng chí xem chuyên đề 2 [3]", q) is None
    assert address("Từ 09h45 [1].", q, good) == good + "\n\nTừ 09h45 [1]."
    assert address("Từ 09h45 [1].", q).startswith("Về nội dung đồng chí hỏi: “Chuyên đề 2 được truyền đạt lúc mấy giờ”")
    assert address("Chưa tìm thấy đủ bằng chứng.", q) == "Thưa đồng chí, chưa tìm thấy đủ bằng chứng."
