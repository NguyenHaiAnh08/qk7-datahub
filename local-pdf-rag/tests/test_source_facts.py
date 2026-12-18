"""Numbers of cited passages and programme-table answers. / Số của vế được dẫn và câu trả lời từ bảng chương trình."""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "Luong2_Truy_Van")]

from agenda_rows import agenda_answer, agenda_facts, table_rows  # noqa: E402
from passage_numbers import number_facts  # noqa: E402

SCOPE = {1: {"doc": "D1", "name": "Chuyen de A.pdf"}, 2: {"doc": "D2", "name": "Chuyen de B.pdf"},
         9: {"doc": "CT", "name": "Chuong trinh hoi nghi.pdf"}}
TEXT = {
    10: (1, 1, "Mục tiêu đến năm 2030 đạt 70% và đến năm 2045 hoàn thành 3 nhiệm vụ."),
    20: (2, 4, "(2) Tỷ lệ 70% hộ dân có nhà ở an toàn trước ngày 22/7/2026."),
    90: (9, 1, "08h00 - 08h10 | Tuyên bố lý do | Đồng chí Trần Văn An Ủy viên Trung ương"),
    91: (9, 1, "08h10 - 08h45 (35 phút) | Chuyên đề “Thứ nhất” | Đồng chí Lê Thị Bình Bộ trưởng"),
    92: (9, 1, "Chuyên đề “Thứ hai”"),
    93: (9, 1, "08h45 - 09h00 (15 phút) | Nghỉ giải lao"),
    94: (9, 2, "09h00 - 09h30 (30 phút) | Phát biểu chỉ đạo | Đồng chí Tô Lâm Tổng Bí thư"),
    95: (9, 2, "Từ 09h30 | Bế mạc | Đồng chí Trần Văn An Ủy viên Trung ương"),
    96: (9, 2, "BAN TỔ CHỨC"),
}
ROWS = {cid: {"id": cid, "version": v, "page": p, "raw": raw} for cid, (v, p, raw) in TEXT.items()}


class FakeKho:
    """Lexical search over ROWS, scoped by version. / Tìm từ khóa trên ROWS theo phạm vi."""

    def lexical(self, q, scope, limit):
        words = q.strip("“”…").split()[:3]
        return [r for r in ROWS.values() if r["version"] in scope and all(w in r["raw"] for w in words)][:limit]

    def chunks(self, ids, scope):
        return {cid: ROWS[cid] for cid in ids if cid in ROWS and ROWS[cid]["version"] in scope}

    def table_chunks(self, scope):
        return [r for r in ROWS.values() if r["version"] in scope]


def test_numbers_of_two_cited_passages_and_the_common_ones():
    q = ("Đối chiếu các số xuất hiện trong hai vế “Mục tiêu đến năm…” của Chuyen de A (trang 1) và "
         "“(2) Tỷ lệ 70%…” của Chuyen de B (trang 4). Liệt kê riêng theo nguồn và chỉ ra số trùng nhau.")
    facts = number_facts(FakeKho(), SCOPE, q)
    assert [f[0] for f in facts] == [
        "Vế “Mục tiêu đến năm…” có 4 cụm số: 2030, 70%, 2045, 3.",
        "Vế “(2) Tỷ lệ 70%…” có 3 cụm số: 2, 70%, 22/7/2026.",
        "Số trùng giữa các nguồn: 70%."]
    assert facts[0][1] == [10] and facts[2][1] == [10, 20]
    # Recomputing on the cited rows gives the same facts. / Tính lại trên các hàng đã trích cho cùng kết quả.
    assert number_facts(FakeKho(), SCOPE, q, {10: ROWS[10], 20: ROWS[20]}) == facts


def test_number_route_needs_a_number_ask_and_every_passage():
    kho = FakeKho()
    assert number_facts(kho, SCOPE, "Trích vế “Mục tiêu đến năm…” của Chuyen de A.") == []
    assert number_facts(kho, SCOPE, "Điền mọi số vào “Mục tiêu đến năm…”.") == []
    assert number_facts(kho, SCOPE, "Có bao nhiêu cụm số trong “Không hề có câu này…”?") == []


def test_table_rows_keep_merged_cells_breaks_and_open_end():
    rows = table_rows(ROWS[cid] for cid in range(90, 97))
    assert [r["start"] for r in rows] == ["08h00", "08h10", "08h45", "09h00", "09h30"]
    assert rows[0]["minutes"] == 10 and rows[0]["person"] == "Trần Văn An"
    assert rows[1]["contents"] == ["Chuyên đề “Thứ nhất”", "Chuyên đề “Thứ hai”"] and rows[1]["ids"] == [91, 92]
    assert rows[2]["rest"] and rows[3]["person"] == "Tô Lâm"
    assert rows[4]["end"] is None and rows[4]["ids"] == [95]


def test_table_questions():
    rows = table_rows(ROWS[cid] for cid in range(90, 97))

    def ask(q):
        return [f[0] for f in agenda_answer(rows, q)]

    assert ask("Theo chương trình, phiên mở lúc 8h10 kết thúc lúc nào?") == ["Phiên bắt đầu lúc 08h10 kết thúc lúc 08h45."]
    assert "Chuyên đề “Thứ hai”" in ask("Chương trình ghi những nội dung nào ở dòng bắt đầu 08h10?")[0]
    assert ask("Trong bảng hội nghị, Tô Lâm bắt đầu lúc nào?") == ["Tô Lâm thực hiện từ 09h00 - 09h30."]
    assert ask("Từ dòng 08h00 đến hết dòng 09h00 trong chương trình, liệt kê mốc bắt đầu và người thực hiện, ghi rõ giờ nghỉ.") == [
        "08h00: Trần Văn An.", "08h10: Lê Thị Bình.", "08h45: Nghỉ giải lao.", "09h00: Tô Lâm."]
    assert ask("Theo chương trình từ 08h00 đến 09h30, bỏ giờ nghỉ, có bao nhiêu người thực hiện? Tính tổng số phút.") == [
        "Từ 08h00 đến 09h30 (không tính giờ nghỉ) có 3 người thực hiện: Trần Văn An, Lê Thị Bình, Tô Lâm. "
        "Tổng thời gian làm việc: 75 phút."]
    # A time no row starts at keeps the general path. / Giờ không có hàng nào bắt đầu thì dùng luồng chung.
    assert ask("Chương trình ghi gì ở dòng bắt đầu 07h00?") == []


def test_table_route_needs_table_words_and_recomputes_from_cited_rows():
    kho = FakeKho()
    assert agenda_facts(kho, SCOPE, "Hội nghị bắt đầu lúc 08h00 phải không?") == []
    q = "Chương trình ghi những nội dung nào ở dòng bắt đầu 08h10?"
    facts = agenda_facts(kho, SCOPE, q)
    assert facts and facts[0][1] == [91, 92]
    assert agenda_facts(kho, SCOPE, q, {91: ROWS[91], 92: ROWS[92]}) == facts


def test_passage_runs_over_line_chunks_picks_the_titled_file_and_keeps_each_owner_clause():
    from passage_quotes import cited_openings, passage_facts

    scope = {3: {"doc": "D5", "name": "5. Chuyen de ve luat dat dai.pdf"},
             4: {"doc": "D78", "name": "7,8. Chuyen de Ban To chuc.pdf"}}
    rows = {cid: {"id": cid, "version": v, "page": p, "raw": raw} for cid, (v, p, raw) in {
        30: (3, 1, "Thực hiện sự phân công của Ban Tổ chức, tôi xin báo cáo nội dung."),
        40: (4, 1, "Thực hiện sự phân công của Ban Tổ chức Hội nghị, báo cáo 02 nội dung."),
        41: (4, 2, "NHIỆM VỤ, GIẢI PHÁP CHỦ YẾU CỦA"),
        42: (4, 2, "NGHỊ QUYẾT"),
        43: (4, 2, "3. Nhóm nội dung về phẩm chất"),
        44: (4, 2, "- Tại Điều 18: mở rộng phạm vi; bổ sung trách nhiệm."),
    }.items()}

    class Kho:
        def lexical(self, q, scope, limit):
            head = q.strip("“”").split()[:2]
            return [r for r in rows.values() if r["version"] in scope and all(w in r["raw"] for w in head)]

        def chunks(self, ids, scope):
            return {cid: rows[cid] for cid in ids if cid in rows and rows[cid]["version"] in scope}

    q = ("Đối chiếu các số trong hai vế “Thực hiện sự phân công của Ban Tổ…” của Ban Tổ chức (trang 1) "
         "và “NHIỆM VỤ, GIẢI PHÁP CHỦ YẾU CỦA…” của luật đất đai (trang 2).")
    asks = cited_openings(q, other=True)
    # The owner clause after the first quote is not the second quote's context. / Phần "của X" chỉ thuộc đoạn trích trước.
    assert "Ban Tổ chức" in asks[0]["context"] and "Ban Tổ chức" not in asks[1]["context"]
    facts = passage_facts(Kho(), scope, q, asks=asks[:1])
    assert facts[0][1] == [40]
    heading = passage_facts(Kho(), scope, "Trích “NHIỆM VỤ, GIẢI PHÁP CHỦ YẾU CỦA…”.")
    assert heading[0][0].startswith("NHIỆM VỤ, GIẢI PHÁP CHỦ YẾU CỦA NGHỊ QUYẾT 3. Nhóm")
    group = passage_facts(Kho(), scope, "Trích “3. Nhóm nội dung về…”.")
    assert group == [("3. Nhóm nội dung về phẩm chất - Tại Điều 18: mở rộng phạm vi;", [43, 44], None)]
