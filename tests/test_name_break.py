"""A body's name broken right after its head word is rejoined for the name check, nothing more (broken_names, Q007).
Tên cơ quan bị ngắt ngay sau chữ đầu được nối lại cho phép kiểm tên, không hơn (broken_names, Q007)."""
import sqlite3
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "Luong2_Truy_Van"))

from subject_names import broken_names, name_head  # noqa: E402
from query_plan import answers_about  # noqa: E402

SCOPE = {1: {"name": "1. Chuyen de ve doi moi mo hinh phat trien Viet Nam.pdf"}}
ASKED = "Chương trình hành động của Bộ Chính trị cụ thể hóa thành bao nhiêu chỉ tiêu đổi mới mô hình phát triển?"
CITED = "Chính trị thực hiện Nghị quyết đã cụ thể hóa thành 40 chỉ tiêu đổi mới mô hình phát triển đất nước."


def _store(*lines):
    """A store of (id, version, page, raw) lines. / Kho gồm các dòng (id, phiên bản, trang, chữ)."""
    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE chunks (id INTEGER, version INTEGER, page INTEGER, raw TEXT)")
    db.executemany("INSERT INTO chunks VALUES (?, ?, ?, ?)", lines)
    rows = {cid: {"version": version, "page": page, "raw": raw} for cid, version, page, raw in lines}
    return SimpleNamespace(db=db), rows


def _answers(question, store, cid):
    kho, rows = store
    claims = [("", {}, [cid])]
    return answers_about(question, claims, SCOPE, rows, carried=broken_names(kho, rows, [cid]))


def test_a_body_name_broken_after_its_head_word_is_rejoined():
    """Q007: "… của Bộ" | "Chính trị thực hiện …" (store rows 74–75). / Q007: hàng 74–75 của kho."""
    store = _store((74, 1, 5, "[Để hiện thực hóa các mục tiêu đề ra, Chương trình hành động của Bộ"), (75, 1, 5, CITED))
    assert broken_names(*store, [75]) == {75: "Bộ"}
    assert _answers(ASKED, store, 75)
    # Without the line before, the cited line alone names no Bộ Chính trị. / Không có dòng trước thì không đủ tên.
    assert not answers_about(ASKED, [("", {}, [75])], SCOPE, store[1])


@pytest.mark.parametrize("before,line,head", [
    ("theo chỉ đạo của Văn phòng", "Trung ương Đảng về việc", "Văn phòng"),
    ("phối hợp giữa Bộ Công an và Bộ", "Quốc phòng trong việc", "Bộ"),
    # 8. A whole name ends the line before: nothing is borrowed. / Dòng trước kết thúc bằng tên trọn: không mượn gì.
    ("phối hợp giữa Bộ Công an và Bộ Quốc phòng", "Chủ trì xây dựng đề án", ""),
    ("đồng chí Nguyễn Văn An và đồng chí Trần", "Văn Bình trình bày", ""),
    ("dưới sự lãnh đạo của Đảng", "Chính phủ đã ban hành", ""),
    ("Ban Chấp hành Trung ương", "Chuyên đề Nghị quyết về đổi mới", ""),
    ("Báo cáo của Chính phủ", "Chuyên đề Kết luận về môi trường", ""),
    # 4. The line before ends a sentence or a clause, or is a heading. / Dòng trước hết câu, hết vế, hoặc là đề mục.
    ("Kết luận đã được ban hành bởi Bộ.", "Chính trị thực hiện", ""),
    ("đã giao cho Bộ,", "Chính trị thực hiện", ""),
    ("2. Nhiệm vụ của Bộ", "Chính trị thực hiện", ""),
    # The next line does not go on with a name. / Dòng sau không viết tiếp một tên.
    ("Chương trình hành động của Bộ", "chính trị thực hiện", ""),
])
def test_only_the_head_of_a_broken_name_is_carried(before, line, head):
    assert name_head(before, line) == head


def test_a_borrowed_head_names_only_the_body_it_starts():
    """8. "… giữa Bộ Công an và Bộ" | "Quốc phòng chủ trì …" answers for Bộ Quốc phòng, never for Bộ Công an.
    8. Chỉ trả lời cho Bộ Quốc phòng, không bao giờ cho Bộ Công an."""
    store = _store((10, 1, 2, "Đề án được xây dựng theo sự phối hợp giữa Bộ Công an và Bộ"),
                   (11, 1, 2, "Quốc phòng chủ trì xây dựng đề án bảo vệ biên giới."))
    assert not _answers("Bộ Công an chủ trì xây dựng đề án nào?", store, 11)
    assert _answers("Bộ Quốc phòng chủ trì xây dựng đề án nào?", store, 11)


@pytest.mark.parametrize("lines", [
    # 4. The line before is two pages back, or belongs to another document. / Dòng trước cách hai trang, hoặc thuộc tài liệu khác.
    [(74, 1, 3, "Chương trình hành động của Bộ"), (75, 1, 5, CITED)],
    [(74, 2, 5, "Chương trình hành động của Bộ"), (75, 1, 5, CITED)],
])
def test_no_line_outside_the_document_or_the_page_break_vouches(lines):
    store = _store(*lines)
    assert broken_names(*store, [75]) == {} and not _answers(ASKED, store, 75)
