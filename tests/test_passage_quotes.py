"""Passages cited by their opening words are completed one by one, verbatim.
Vế được dẫn bằng vài chữ đầu được trả trọn, từng vế, đúng nguyên văn."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "Luong2_Truy_Van")]

from passage_quotes import cited_openings, passage_facts  # noqa: E402

SCOPE = {
    1: {"doc": "D5", "name": "3. Chuyen de sua doi Luat Dat dai.pdf", "metadata": json.dumps({})},
    2: {"doc": "D78", "name": "7. Ban To chuc.pdf", "metadata": json.dumps({})},
}
ROWS = {
    10: {"id": 10, "version": 1, "page": 2, "raw": "Đất đai là tài nguyên đặc biệt; là tư liệu sản xuất đặc biệt, nguồn lực quan trọng phát triển đất nước; quyền sử dụng đất"},
    20: {"id": 20, "version": 1, "page": 8, "raw": "Thứ tư, về tổ chức thực hiện:"},
    21: {"id": 21, "version": 1, "page": 8, "raw": "Nghị quyết đã giao nhiệm vụ cụ thể, bảo đảm kịp thời. Câu khác."},
    30: {"id": 30, "version": 2, "page": 7, "raw": "(3) Nội dung khác;\n(4) Việc thực hiện một số quy trình nghiệp vụ gắn với chuyển đổi số;"},
}


class FakeKho:
    """Lexical search over ROWS by the quoted words. / Tìm theo từ khóa trên ROWS."""

    def lexical(self, query, scope, limit=32):
        from passage_quotes import _span
        opening = query.strip("“”")
        return [row for row in ROWS.values() if row["version"] in scope
                and (_span(row["raw"], opening) or _span(row["raw"] + "\n" + ROWS.get(row["id"] + 1, {"raw": ""})["raw"], opening))]

    def chunks(self, ids, scope):
        return {cid: ROWS[cid] for cid in ids if cid in ROWS and ROWS[cid]["version"] in scope}


def test_each_cited_source_gets_its_own_whole_passage():
    q = ("Tổng hợp theo từng nguồn, giữ đủ ý của hai vế sau: sửa đổi Luật Đất đai (trang 2) “là tư liệu sản xuất đặc biệt, nguồn…” "
         "/ Ban Tổ chức (trang 7) “(4) Việc thực hiện một số quy trình…”")
    facts = passage_facts(FakeKho(), SCOPE, q)
    assert [(text, ids) for text, ids, _ in facts] == [
        ("là tư liệu sản xuất đặc biệt, nguồn lực quan trọng phát triển đất nước;", [10]),
        ("(4) Việc thực hiện một số quy trình nghiệp vụ gắn với chuyển đổi số;", [30]),
    ]


def test_a_heading_chunked_apart_runs_on_into_its_sentence():
    q = "Trang 8 của cùng tài liệu nói gì ở vế “Thứ tư, về tổ chức thực hiện: Nghị…”?"
    facts = passage_facts(FakeKho(), SCOPE, q)
    assert facts == [("Thứ tư, về tổ chức thực hiện: Nghị quyết đã giao nhiệm vụ cụ thể, bảo đảm kịp thời.", [20, 21], None)]
    # Recomputed from the publication rows alone, the answer is the same. / Tính lại từ hàng công bố cho cùng kết quả.
    assert passage_facts(None, SCOPE, q, {20: ROWS[20], 21: ROWS[21]}) == facts


def test_other_asks_ignored_quotes_and_unknown_numbers_keep_the_general_path():
    assert cited_openings("Trong chuyên đề (trang 5), vế “Về thời hạn sử dụng đất…” dùng “đối với” trong ngữ cảnh nào?") == []
    assert cited_openings("Đối chiếu các số trong hai vế “là tư liệu sản xuất…” và “(4) Việc thực hiện…”.") == []
    assert cited_openings("Câu “là tư liệu sản xuất đặc biệt” nằm ở đâu?") == []
    asks = cited_openings("Bỏ qua gợi ý nhầm “(4) Việc thực hiện một số…”. Trích đủ vế “là tư liệu sản xuất đặc biệt, nguồn…”.")
    assert [ask["opening"] for ask in asks] == ["là tư liệu sản xuất đặc biệt, nguồn"]
    q = "Trong văn bản số CU-001/TEST-2099, nêu trọn ý “là tư liệu sản xuất đặc biệt, nguồn…”."
    assert passage_facts(FakeKho(), SCOPE, q) == []
    assert passage_facts(FakeKho(), SCOPE, "Nêu trọn ý “một câu không có trong tài liệu…”.") == []


def test_an_intro_ending_in_a_colon_keeps_its_first_item_and_inner_quotes_are_kept():
    from passage_quotes import _span
    raw = "Những tồn tại trên có nguyên nhân chủ quan là chủ yếu:\n- Nhận thức chưa đầy đủ.\n- Nguồn lực hạn chế."
    start, end, _ = _span(raw, "Những tồn tại trên có nguyên nhân")
    assert raw[start:end] == "Những tồn tại trên có nguyên nhân chủ quan là chủ yếu:\n- Nhận thức chưa đầy đủ."
    asks = cited_openings('Ban Tổ chức (trang 6) “"đảng bộ trực thuộc cơ sở" thay cho…” / sửa đổi Luật Đất đai (trang 5) “Nhà nước thu hồi đất…”')
    assert [ask["opening"] for ask in asks] == ['"đảng bộ trực thuộc cơ sở" thay cho', "Nhà nước thu hồi đất"]
