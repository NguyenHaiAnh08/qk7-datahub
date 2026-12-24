"""A role answer may not join the person of one source to the task of another (Q046 and its kin).
Câu trả lời vai trò không được ghép người của nguồn này với nhiệm vụ của nguồn khác (Q046 và ca tương tự)."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Luong2_Truy_Van"))

from missing_retry import shared_cells  # noqa: E402
from role_sources import paired  # noqa: E402

Q046 = "Chuyên đề kết luận về bảo vệ môi trường do ai trình bày?"
TOPIC = " trình bày chuyên đề kết luận về bảo vệ môi trường."
PRESENTER = "Đồng chí Phạm Gia Túc Ủy viên Bộ Chính trị, Phó Thủ tướng Thường trực Chính phủ"
# The agenda rows as stored. / Các hàng như trong kho.
ROWS = {
    736: {"version": 10, "page": 1, "raw": "08h10 - 08h45 (35 phút) | Chuyên đề “Nghị quyết về đổi mới mô hình phát "
          "triển Việt Nam” | Đồng chí Nguyễn Thanh Nghị Ủy viên Bộ Chính trị, Bí thư Trung ương Đảng"},
    740: {"version": 10, "page": 1, "raw": "09h25 - 10h00 (35 phút) | Chuyên đề “Nghị quyết về quan điểm, định hướng, "
          "sửa đổi Luật đất đai và các luật có liên quan” | " + PRESENTER},
    741: {"version": 10, "page": 1, "raw": "Chuyên đề “Kết luận về bảo vệ môi trường và chủ động ứng phó với biến đổi "
          "khí hậu trong thời kỳ mới”"},
}
# #741 shares the presenter cell #740 holds; the link carries that cell's own text, as M2's row_links do.
# #741 dùng chung ô người trình bày mà #740 giữ; liên kết mang chữ của chính ô đó, như row_links của M2.
CELLS = {741: {740: ["THỰC HIỆN: " + PRESENTER]}}


def claim(text, *ids):
    return text, {}, list(ids)


def carrying(*cells):
    """#741 as ingestion stores it, with the merged cells it inherits. / #741 như lúc nạp lưu, kèm các ô gộp kế thừa."""
    evidence = {"inherited_cells": [{"column": column, "text": text} for column, text in cells]}
    return {**ROWS, 741: {**ROWS[741], "evidence": json.dumps(evidence, ensure_ascii=False)}}


def test_person_of_another_row_is_not_joined_to_the_topic():
    wrong = claim("Chuyên đề kết luận về bảo vệ môi trường do đồng chí Nguyễn Thanh Nghị trình bày.", 736, 741, 740)
    right = claim("Chuyên đề kết luận về bảo vệ môi trường do đồng chí Phạm Gia Túc trình bày.", 741, 740)
    assert not paired(Q046, wrong, ROWS, CELLS)
    assert paired(Q046, right, ROWS, CELLS)
    assert paired(Q046, claim("Đồng chí Phạm Gia Túc, Phó Thủ tướng, trình bày chuyên đề kết luận về bảo vệ môi "
                              "trường.", 741, 740), ROWS, CELLS)
    assert not paired(Q046, claim("Đồng chí Nguyễn Thanh Nghị" + TOPIC, 736, 741), ROWS, CELLS)


def test_the_name_is_matched_whole_in_order_with_its_diacritics():
    # Also when the name opens the sentence. / Cả khi tên đứng đầu câu.
    for name in ("Trần Gia Túc", "Phạm Túc Gia", "Phạm Gia Tục", "Gia Túc Phạm"):
        assert not paired(Q046, claim(name + TOPIC, 741, 740), ROWS, CELLS), name
        assert not paired(Q046, claim("Đồng chí " + name + TOPIC, 741, 740), ROWS, CELLS), name
    assert paired(Q046, claim("Phạm Gia Túc" + TOPIC, 741, 740), ROWS, CELLS)
    assert paired(Q046, claim("PHẠM GIA TÚC" + TOPIC, 741, 740), ROWS, CELLS)


def test_every_person_of_a_list_and_a_name_in_mixed_case_are_checked():
    # A second, shorter name the source does not hold. / Tên thứ hai, ngắn hơn, mà nguồn không có.
    for names in ("Phạm Gia Túc và Trần An", "Phạm Gia Túc, Trần An", "Trần An và Phạm Gia Túc"):
        assert not paired(Q046, claim(names + TOPIC, 741, 740), ROWS, CELLS), names
    # A surname alone must not carry a wrong rest of the name. / Riêng họ không được gánh phần tên sai.
    for name in ("Đồng chí Phạm gia tục", "Phạm gia Tục", "Đồng chí Phạm Gia tục"):
        assert not paired(Q046, claim(name + TOPIC, 741, 740), ROWS, CELLS), name
    for name in ("Đồng chí Phạm Gia Túc, Phó Thủ tướng,", "Đồng chí Phạm Gia Túc, Phó Thủ tướng Thường trực Chính phủ,",
                 "Đồng chí Phạm gia túc", "đồng chí phạm gia túc", "Đồng chí phạm gia túc, phó thủ tướng,"):
        assert paired(Q046, claim(name + TOPIC, 741, 740), ROWS, CELLS), name
    # Names written without capitals are read too: after "đồng chí", and a second name after "và" or a comma.
    # Tên viết không hoa cũng được đọc: sau "đồng chí", và tên thứ hai sau "và" hay dấu phẩy.
    for name in ("đồng chí phạm gia tục", "phạm gia tục", "Đồng chí phạm gia tục", "đồng chí trần văn an",
                 "Phạm Gia Túc và trần an", "Phạm Gia Túc, trần an", "Đồng chí Phạm Gia Túc và đồng chí trần an",
                 "đồng chí phạm gia túc và trần an"):
        assert not paired(Q046, claim(name + TOPIC, 741, 740), ROWS, CELLS), name
    # A title the source does not give is no support either. / Chức danh nguồn không ghi cũng không có căn cứ.
    assert not paired(Q046, claim("Đồng chí Phạm Gia Túc, Bộ trưởng Bộ Tài chính," + TOPIC, 741, 740), ROWS, CELLS)
    # Two real people, and names of two words, hold. / Hai người thật, và tên hai chữ, đều được giữ.
    rows = {9: {"version": 1, "page": 1, "raw": "Chuyên đề chuyển đổi số | Đồng chí Lê Thị Bình và đồng chí Tô An"}}
    question = "Ai trình bày chuyên đề chuyển đổi số?"
    assert paired(question, claim("Đồng chí Lê Thị Bình và đồng chí Tô An trình bày chuyên đề chuyển đổi số.", 9),
                  rows, {})
    assert paired(question, claim("Đồng chí Tô An trình bày chuyên đề chuyển đổi số.", 9), rows, {})
    assert not paired(question, claim("Đồng chí Tô An và đồng chí Lê Văn Bình trình bày chuyên đề chuyển đổi số.", 9),
                      rows, {})


def test_only_the_shared_cell_text_lends_a_name():
    right = claim("Phạm Gia Túc" + TOPIC, 741, 740)
    # An owner id without the cell text, or the owner's other text, proves nothing.
    # Mã hàng chủ không kèm chữ ô, hay phần chữ khác của hàng chủ, không chứng minh gì.
    assert not paired(Q046, right, ROWS, {})
    assert not paired(Q046, right, ROWS, {741: {740: []}})
    assert not paired(Q046, right, ROWS, {741: {740: ["09h25 - 10h00 (35 phút)"]}})
    # A link to another page or version lends nothing. / Liên kết sang trang hay phiên bản khác không cho mượn gì.
    for moved in ({"page": 2}, {"version": 9}):
        assert not paired(Q046, right, {**ROWS, 740: {**ROWS[740], **moved}}, CELLS)
    # So does a link between two tables, while one table lends. / Liên kết giữa hai bảng cũng vậy, cùng bảng thì cho mượn.
    table = lambda cid, name: {**ROWS[cid], "evidence": json.dumps({"table_id": name})}
    assert not paired(Q046, right, {**ROWS, 740: table(740, "a"), 741: table(741, "b")}, CELLS)
    assert paired(Q046, right, {**ROWS, 740: table(740, "a"), 741: table(741, "a")}, CELLS)
    # The merged cells a row carries count, the time cell alone does not name anyone.
    # Ô gộp hàng mang được tính, riêng ô giờ không nêu tên ai.
    assert paired(Q046, right, carrying((0, "09h25 - 10h00 (35 phút)"), (2, PRESENTER)), {})
    assert not paired(Q046, right, carrying((0, "09h25 - 10h00 (35 phút)")), {})
    assert not paired(Q046, right, {**ROWS, 741: {**ROWS[741], "evidence": "{"}}, {})


def test_links_keep_the_cell_text_and_need_both_rows_in_the_prompt():
    context = [{"đoạn": [{"id": 740, "text": ROWS[740]["raw"]},
                         {"id": 741, "text": ROWS[741]["raw"], "row_links": [{"id": 740, "text": "THỰC HIỆN: " + PRESENTER}]},
                         {"id": 742, "text": "x", "row_links": [740]},
                         {"id": 743, "text": "y", "hang_dung_chung": [{"id": 999, "text": PRESENTER}]}]}]
    assert shared_cells(context) == {741: {740: ["THỰC HIỆN: " + PRESENTER]}}


def test_two_people_in_one_source_keep_their_own_duties():
    rows = {5: {"version": 1, "page": 1, "raw": "Đồng chí Trần Văn An chủ trì hội nghị, đồng chí Lê Thị Bình trình "
                "bày chuyên đề chuyển đổi số."}}
    question = "Ai trình bày chuyên đề chuyển đổi số?"
    assert paired(question, claim("Đồng chí Lê Thị Bình trình bày chuyên đề chuyển đổi số.", 5), rows, {})
    assert not paired(question, claim("Đồng chí Trần Văn An trình bày chuyên đề chuyển đổi số.", 5), rows, {})
    shared = {6: {"version": 1, "page": 1, "raw": "Đồng chí Trần Văn An chủ trì hội nghị và trình bày chuyên đề "
                  "chuyển đổi số."}}
    denied = {7: {"version": 1, "page": 1, "raw": "Đồng chí Trần Văn An không trình bày chuyên đề chuyển đổi số mà "
                  "chủ trì phiên thảo luận."}}
    assert paired(question, claim("Trần Văn An trình bày chuyên đề chuyển đổi số.", 6), shared, {})
    assert not paired(question, claim("Trần Văn An trình bày chuyên đề chuyển đổi số.", 7), denied, {})


def test_each_object_may_have_its_own_source():
    rows = {1: {"version": 1, "page": 1, "raw": "Chuyên đề chuyển đổi số | Đồng chí Lê Thị Bình"},
            2: {"version": 1, "page": 3, "raw": "Chuyên đề kinh tế biển | Đồng chí Hoàng Văn Cường"}}
    question = "Ai trình bày hai chuyên đề chuyển đổi số và kinh tế biển?"
    right = claim("Đồng chí Lê Thị Bình trình bày chuyên đề chuyển đổi số, đồng chí Hoàng Văn Cường trình bày "
                  "chuyên đề kinh tế biển.", 1, 2)
    swapped = claim("Đồng chí Hoàng Văn Cường trình bày chuyên đề chuyển đổi số, đồng chí Lê Thị Bình trình bày "
                    "chuyên đề kinh tế biển.", 1, 2)
    assert paired(question, right, rows, {})
    assert not paired(question, swapped, rows, {})


def test_a_name_inside_the_topic_is_not_the_person():
    rows = {8: {"version": 1, "page": 1, "raw": "Chuyên đề học tập tư tưởng Hồ Chí Minh | Đồng chí Lê Thị Bình"}}
    question = "Ai trình bày chuyên đề học tập tư tưởng Hồ Chí Minh?"
    assert paired(question, claim("Đồng chí Lê Thị Bình trình bày chuyên đề học tập tư tưởng Hồ Chí Minh.", 8),
                  rows, {})
    assert not paired(question, claim("Đồng chí Trần Văn An trình bày chuyên đề học tập tư tưởng Hồ Chí Minh.", 8),
                      rows, {})


def test_layouts_that_state_no_role_still_prove_the_pair():
    question = "Ai phát biểu đáp từ và kết thúc Hội nghị?"
    rows = {747: {"version": 10, "page": 2, "raw": "Từ 11h30 | Phát biểu đáp từ, tiếp thu ý kiến chỉ đạo của đồng chí "
                  "Tổng Bí thư, Chủ tịch nước và kết thúc Hội nghị | Đồng chí Trịnh Văn Quyết Ủy viên Bộ Chính trị"}}
    assert paired(question, claim("Đồng chí Trịnh Văn Quyết là người phát biểu đáp từ và kết thúc Hội nghị.", 747),
                  rows, {})
    heading = {2: {"version": 1, "page": 1, "raw": "CỦA ĐỒNG CHÍ TRƯỞNG BAN CHÍNH SÁCH NGUYỄN THANH NGHỊ. Tại Hội "
                   "nghị quán triệt Nghị quyết về đổi mới mô hình phát triển Việt Nam"}}
    asked = "Ai trình bày chuyên đề Nghị quyết về đổi mới mô hình phát triển Việt Nam?"
    assert paired(asked, claim("Chuyên đề Nghị quyết về đổi mới mô hình phát triển Việt Nam do đồng chí Nguyễn Thanh "
                               "Nghị trình bày.", 2), heading, {})
    assert paired(Q046, claim("Phó Thủ tướng Phạm Gia Túc trình bày chuyên đề kết luận về bảo vệ môi trường của Ban "
                              "Chấp hành Trung ương.", 741, 740), ROWS, CELLS)


def test_a_long_title_written_in_one_piece_still_matches():
    # Q034 as answered: the title runs across lower-case words the source writes the same way.
    # Q034 như đã trả lời: chức danh viết liền qua các chữ thường mà nguồn cũng viết như vậy.
    rows = {746: {"version": 10, "page": 2, "raw": "11h00 - 11h30 (30 phút) | Phát biểu chỉ đạo Hội nghị | Đồng chí Tô "
                  "Lâm Tổng Bí thư Ban Chấp hành Trung ương Đảng Cộng sản Việt Nam, Chủ tịch nước Cộng hòa xã hội chủ "
                  "nghĩa Việt Nam"}}
    question = "Ai phát biểu chỉ đạo Hội nghị?"
    right = ("Đồng chí Tô Lâm, Tổng Bí thư Ban Chấp hành Trung ương Đảng Cộng sản Việt Nam, Chủ tịch nước Cộng hòa xã "
             "hội chủ nghĩa Việt Nam, là người phát biểu chỉ đạo Hội nghị.")
    assert paired(question, claim(right, 746), rows, {})
    assert paired(question, claim("đồng chí tô lâm là người phát biểu chỉ đạo Hội nghị.", 746), rows, {})
    assert not paired(question, claim("Đồng chí Tô Lâm và đồng chí lê văn an phát biểu chỉ đạo Hội nghị.", 746), rows, {})
    assert not paired(question, claim("Đồng chí tô lam phát biểu chỉ đạo Hội nghị.", 746), rows, {})


def test_other_questions_and_nameless_claims_are_left_alone():
    assert paired("Chuyên đề kết luận về bảo vệ môi trường có nội dung gì?",
                  claim("Đồng chí Nguyễn Thanh Nghị nói về môi trường.", 736), ROWS, CELLS)
    assert paired(Q046, claim("Chuyên đề kết luận về bảo vệ môi trường được trình bày lúc 09h25.", 741), ROWS, CELLS)
    assert paired(Q046, None, ROWS, CELLS)


def test_the_publish_path_drops_only_the_joined_line(monkeypatch):
    """verify_lines keeps the true line and drops the joined one; a shared cell lends its text only between two allowed
    rows. / verify_lines giữ dòng đúng, bỏ dòng ghép sai; ô dùng chung chỉ cho mượn chữ giữa hai hàng được phép."""
    import claim_verification as cv
    from types import SimpleNamespace

    def prose(line, *args, **kwargs):
        obj = json.loads(line)
        return obj["text"], {}, [ref["id"] for ref in obj["sources"]]
    monkeypatch.setattr(cv, "rebased", lambda kho, lines, allowed: (lines, set()))
    monkeypatch.setattr(cv, "citation_snapshot", lambda kho, ids: ({}, ROWS))
    monkeypatch.setattr(cv, "verified_prose", prose)
    monkeypatch.setattr(cv, "anchored", lambda q, claims, *rest: claims)
    monkeypatch.setattr(cv, "answers_about", lambda *rest, **named: True)
    monkeypatch.setattr(cv, "article_grounded", lambda *rest: True)
    monkeypatch.setattr(cv, "claim_relevant", lambda *rest: True)
    texts = ["Chuyên đề kết luận về bảo vệ môi trường do đồng chí Phạm Gia Túc trình bày.",
             "Chuyên đề kết luận về bảo vệ môi trường do đồng chí Phạm Gia Túc và Trần An trình bày.",
             "Chuyên đề kết luận về bảo vệ môi trường do đồng chí phạm gia tục trình bày.",
             "Chuyên đề kết luận về bảo vệ môi trường do đồng chí Phạm Gia Túc và trần an trình bày.",
             "Chuyên đề kết luận về bảo vệ môi trường do đồng chí phạm gia túc trình bày."]
    lines = [json.dumps({"text": text, "sources": [{"id": 741, "quote": "x"}]}, ensure_ascii=False) for text in texts]

    def run(allowed):
        return cv.verify_lines(None, lines, [741], allowed, a=SimpleNamespace(image=None), q=Q046, mode="search",
                               overview=False, purpose_ids=[], parts=[Q046], kinds=(), cells=CELLS)[1]
    kept = run({740, 741})
    assert [bool(one) for one in kept] == [True, False, False, False, True]
    assert kept[0][0] == texts[0] and kept[4][0] == texts[4]
    # The owner row outside the allowed set lends nothing. / Hàng chủ ngoài tập được phép không cho mượn gì.
    assert run({741}) == [None] * len(texts)
