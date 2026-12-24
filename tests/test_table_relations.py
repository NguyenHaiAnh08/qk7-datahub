"""Merged cells, tables across pages and long cells keep their row relations. / Ô gộp, bảng nối trang và ô dài giữ quan hệ hàng."""
import json

import pytest

from retrieval_store import cell, ids, library, shared, table_row

from evidence import _pack, check_evidence
from evidence_plan import plan_evidence
from evidence_renderer import make_record, labels
from long_rows import EXCERPT_BYTES, excerpt, row_key
from table_lookup import listed_rows
from query_helpers import prompt_evidence
from table_relations import complete_rows, owners, pack_whole, sharing

HEAD = [dict(row=0, column=c, column_end=c + 1, text=t, page=1, candidate_id="c1") for c, t in enumerate(["THỜI GIAN", "NỘI DUNG", "THỰC HIỆN"])]
SLOT = "08h00 - 09h30"


def programme(extra=()):
    """Two topics share one time and one presenter; the next page continues, then the presenter changes.
    Hai nội dung chung giờ và người trình bày; trang sau nối tiếp, rồi đổi người trình bày."""
    rows = [
        (1, *table_row(0, [cell(0, 0, "THỜI GIAN"), cell(0, 1, "NỘI DUNG"), cell(0, 2, "THỰC HIỆN")], is_header=True)),
        (1, *table_row(1, [cell(1, 0, SLOT, 3), cell(1, 1, "Chuyên đề phát triển giáo dục vùng cao"), cell(1, 2, "Đồng chí Trần Văn Bình", 3)], header=HEAD)),
        (1, *table_row(2, [cell(2, 1, "Chuyên đề bảo vệ rừng đầu nguồn")], header=HEAD,
                       inherited=[shared(1, 0, SLOT), shared(1, 2, "Đồng chí Trần Văn Bình")])),
        (2, *table_row(0, [cell(0, 1, "Chuyên đề chuyển đổi số nông thôn")], page=2, header=HEAD,
                       inherited=[shared(1, 0, SLOT), shared(1, 2, "Đồng chí Trần Văn Bình")])),
        (2, *table_row(1, [cell(1, 0, "09h45 - 10h30"), cell(1, 1, "Chuyên đề an toàn hồ chứa nước"), cell(1, 2, "Đồng chí Lê Thị Hoa")], page=2, header=HEAD)),
        (2, *table_row(2, [cell(2, 0, "10h30 - 11h00"), cell(2, 1, "Chuyên đề phòng chống thiên tai"), cell(2, 2, "")], page=2, header=HEAD)),
        *extra]
    return library([("Chuong trinh.pdf", ["doc"], rows)])


def test_only_a_recorded_merged_cell_links_two_rows():
    kho = programme()
    rows = kho.chunks(range(1, 7), kho.scope())
    assert {cid for cid, _ in owners(kho, rows[3])} == {2} and {cid for cid, _ in owners(kho, rows[4])} == {2}
    assert owners(kho, rows[5]) == [] and owners(kho, rows[6]) == []      # Adjacent, own cells / liền kề nhưng có ô riêng
    assert sharing(kho, rows[2]) == [3, 4] and sharing(kho, rows[5]) == []


def test_a_row_brings_its_owner_and_states_the_shared_cells():
    kho = programme()
    scope = kho.scope()
    got = complete_rows(kho, scope, kho.chunks([4], scope), set())
    assert list(got) == [4, 2]
    item = next(i for i in check_evidence(kho, _pack(kho, scope, got, [], 4000, False))[0] if i["id"] == 4)
    assert item["row_links"] == [{"id": 2, "text": f"THỜI GIAN: {SLOT}; THỰC HIỆN: Đồng chí Trần Văn Bình"}]
    assert item["text"] == "Chuyên đề chuyển đổi số nông thôn"             # The source text is untouched. / Chữ nguồn giữ nguyên.


def test_a_really_empty_cell_stays_empty():
    kho = programme()
    item, = check_evidence(kho, _pack(kho, kho.scope(), kho.chunks([6], kho.scope()), [], 4000, False))[0]
    assert "row_links" not in item and "Lê Thị Hoa" not in json.dumps(item, ensure_ascii=False)


def test_an_owner_outside_the_scope_is_not_named():
    kho = programme()
    item, = _pack(kho, kho.scope(), kho.chunks([3], kho.scope()), [], 4000, False)
    kho.args.acl = ["khac"]
    assert check_evidence(kho, [item])[0] == []


@pytest.mark.parametrize("question, row", [
    ("Ai trình bày chuyên đề bảo vệ rừng đầu nguồn?", 3), ("ai trinh bay chuyen de chuyen doi so nong thon", 4),
    ("Chuyên đề an toàn hồ chứa nước bắt đầu lúc mấy giờ?", 5)])
def test_a_who_or_when_question_finds_the_row_listing_the_subject(question, row):
    kho = programme()
    assert ids(listed_rows(kho, kho.scope(), question)) == [row]


@pytest.mark.parametrize("question", ["Chuyên đề bảo vệ rừng đầu nguồn nói gì?", "Ai trình bày chuyên đề khai thác hải sản xa bờ?",
                                      "Ai trình bày chuyên đề phòng chống thiên tai?"])
def test_no_row_is_offered_without_the_subject_or_the_value(question):
    kho = programme()
    assert listed_rows(kho, kho.scope(), question) == []


def test_a_named_document_keeps_the_programme_that_lists_it_in_scope():
    rows = [(1, "Chuyên đề bảo vệ rừng đầu nguồn", None), (2, "Rừng đầu nguồn cần bảo vệ nghiêm ngặt.", None)]
    question = "Ai trình bày chuyên đề bảo vệ rừng đầu nguồn?"
    listing = [(1, *table_row(1, [cell(1, 0, SLOT), cell(1, 1, "Chuyên đề bảo vệ rừng đầu nguồn"), cell(1, 2, "Đồng chí Trần Văn Bình")], header=HEAD))]
    for labels_, expected in ((["doc"], {1, 2}), (["kin"], {1})):
        kho = library([("rung.pdf", ["doc"], rows), ("lich.pdf", labels_, listing), ("khac.pdf", ["doc"], [(1, "Báo cáo tài chính", None)])], question=question)
        kho.args.doc = "rung.pdf"                  # Name recognised in the question / tên nhận ra trong câu hỏi
        assert set(kho.scope()) == expected
        kho.filtered_doc = "rung.pdf"              # Chosen by the reader / người dùng tự chọn lọc
        assert set(kho.scope()) == {1}


def long_library():
    points = [f"- Nhiệm vụ {n}: phối hợp địa phương rà soát hồ sơ, tổng hợp số liệu và báo cáo định kỳ hằng quý;" for n in range(1, 40)]
    points[25] = "- Nghiệm thu công trình thủy lợi trước ngày 15/11 hằng năm;"
    body = " ".join(points)
    cells = [cell(1, 0, "3"), cell(1, 1, "Phòng Nông nghiệp"), cell(1, 2, body)]
    head = [dict(row=0, column=c, column_end=c + 1, text=t, page=1, candidate_id="c1") for c, t in enumerate(["STT", "Đơn vị", "Nhiệm vụ"])]
    return library([("phan-cong.pdf", ["doc"], [(1, *table_row(1, cells, header=head)), (1, "Câu ngắn.", None)])])


def test_a_long_cell_gives_the_relevant_points_with_its_row_key():
    kho, question = long_library(), "Phòng Nông nghiệp nghiệm thu công trình thủy lợi trước ngày nào?"
    scope = kho.scope()
    packed = _pack(kho, scope, kho.chunks([1], scope), [], 900, False, question)
    item, = check_evidence(kho, packed)[0]
    raw = kho.chunks([1], scope)[1]["raw"]
    assert "15/11" in item["text"] and item["text"] in raw and len(item["text"].encode("utf-8")) <= EXCERPT_BYTES
    assert item["text"].startswith("- ")                                       # Whole points only / chỉ lấy trọn ý
    assert item["row_key"] == "STT: 3; Đơn vị: Phòng Nông nghiệp"
    assert any("Phòng Nông nghiệp" in line for line in labels(make_record(item, item), {}))
    again = next(i for i in plan_evidence(kho, [item], ["fact"], question) if i["id"] == 1)
    assert again["text"] == item["text"]


def test_a_row_with_several_long_cells_quotes_the_asked_column():
    # A row carried over from the page before: its number is printed there only. / Hàng nối từ trang trước: số thứ tự chỉ in ở trang đó.
    codes = " ".join(f"- Mã 85{n}.62.{n + 40};" for n in range(10, 50))
    duties = " ".join(f"- Yêu cầu {n}: công bố hợp quy theo kết quả chứng nhận của tổ chức được chỉ định;" for n in range(1, 20))
    titles = ["STT", "Tên sản phẩm", "Mã số HS", "Yêu cầu quản lý chất lượng"]
    head = [dict(row=0, column=c, column_end=c + 1, text=t, page=2, candidate_id="c2") for c, t in enumerate(titles)]
    cells = [cell(1, 1, "Thiết bị mật mã ngân hàng"), cell(1, 2, codes), cell(1, 3, duties)]
    kho = library([("danh-muc.pdf", ["doc"], [(2, *table_row(1, cells, page=2, header=head, inherited=[shared(2, 0, "3")]))])])
    row = kho.chunks([1], kho.scope())[1]
    for question, begins in (("Mã số HS của thiết bị mật mã ngân hàng là gì?", "- Mã 85"),
                             ("Thiết bị mật mã ngân hàng có yêu cầu quản lý chất lượng gì?", "- Yêu cầu"),
                             ("Thiết bị mật mã ngân hàng gồm những gì?", "- Yêu cầu")):    # No column named: the longest. / Không nêu cột: ô dài nhất.
        span = excerpt(row, question)
        assert row["raw"][slice(*span)].startswith(begins), question
        assert row_key(row, span).startswith("STT: 3; Tên sản phẩm: Thiết bị mật mã ngân hàng; ")


def test_a_changed_excerpt_is_rejected_and_short_rows_stay_whole():
    kho, question = long_library(), "nghiệm thu công trình thủy lợi"
    scope = kho.scope()
    item, = _pack(kho, scope, kho.chunks([1], scope), [], 900, False, question)
    assert check_evidence(kho, [dict(item, text=item["text"].replace("15/11", "16/11"))])[0] == []
    assert check_evidence(kho, [{k: v for k, v in item.items() if k != "excerpt"}])[0] == []
    assert _pack(kho, scope, kho.chunks([1], scope), [], 40000, False, question)[0]["text"] == kho.chunks([1], scope)[1]["raw"]
    assert excerpt(kho.chunks([2], scope)[2], question) is None


def test_the_prompt_never_names_a_source_it_left_out():
    """Whatever the budget, a row label points only to rows in the same prompt. / Ngân sách nào thì nhãn hàng cũng chỉ trỏ tới hàng có trong prompt."""
    kho = programme()
    scope = kho.scope()
    rows = complete_rows(kho, scope, kho.chunks([4, 3, 5], scope), set())
    items = plan_evidence(kho, check_evidence(kho, _pack(kho, scope, rows, [], 4000, False))[0], ["fact"], "ai trình bày")
    count, partial = lambda text: len(text.split()), 0
    for budget in range(0, 160):
        evidence, context, shown = pack_whole(prompt_evidence, items, count, budget)
        partial += 0 < len(shown) < len(items)
        assert all(link["id"] in shown for item in evidence for link in item.get("row_links", ()))
        assert all(link["id"] in shown for group in context for record in group["đoạn"] for link in record.get("hang_dung_chung", ()))
    assert partial and set(shown) == {2, 3, 4, 5}


def test_owners_are_followed_through_more_than_one_row():
    rows = [(1, *table_row(1, [cell(1, 0, "Sáng", 4), cell(1, 1, "Đồng chí An"), cell(1, 2, "Khai mạc")])),
            (1, *table_row(2, [cell(2, 1, "Đồng chí Bình", 4), cell(2, 2, "Báo cáo")], inherited=[shared(1, 0, "Sáng")])),
            (1, *table_row(3, [cell(3, 2, "Thảo luận")], inherited=[shared(2, 1, "Đồng chí Bình")]))]
    kho = library([("lich.pdf", ["doc"], rows)])
    scope = kho.scope()
    assert set(complete_rows(kho, scope, kho.chunks([3], scope), set())) == {1, 2, 3}
    item = check_evidence(kho, _pack(kho, scope, kho.chunks([3], scope), [], 4000, False))[0]
    assert ids(plan_evidence(kho, item, [], "")) == [3, 2, 1]


@pytest.mark.parametrize("question", ["Ai trình bày chuyên đề bảo vệ rừng đầu nguồn?", "Ai trlnh bày chuyên đê bảo vê rừg đâu nguồn?"])
def test_rows_about_other_subjects_leave_when_the_right_row_is_known(question):
    kho = programme([(3, "Rừng đầu nguồn giữ nước cho hạ du.", None)])
    scope = kho.scope()
    kho.search(question, scope, None, [], limit=8, fuzzy=True)
    everything = check_evidence(kho, _pack(kho, scope, kho.chunks(range(1, 8), scope), [], 4000, False))[0]
    planned = plan_evidence(kho, everything, ["fact"], question)
    assert ids(planned)[:2] == [3, 2]                     # The row, then the row holding its presenter / hàng đúng rồi hàng giữ tên người
    assert not {4, 5, 6} & set(ids(planned)) and 7 in ids(planned)


def test_a_question_about_the_whole_table_keeps_every_row():
    kho = programme()
    everything = check_evidence(kho, _pack(kho, kho.scope(), kho.chunks(range(1, 7), kho.scope()), [], 4000, False))[0]
    for question in ("Chương trình gồm những chuyên đề nào?", "Đồng chí Trần Văn Bình trình bày những chuyên đề nào?",
                     "Ai trình bày các chuyên đề bảo vệ rừng đầu nguồn?"):
        assert set(ids(plan_evidence(kho, everything, ["fact"], question))) == {1, 2, 3, 4, 5, 6}


def _agenda():
    head = table_row(0, [cell(0, 0, "Nội dung"), cell(0, 1, "Người trình bày")], is_header=True)
    rows = [table_row(1, [cell(1, 0, "Chuyên đề nuôi trồng thủy sản ven bờ"), cell(1, 1, "Đồng chí Trần Văn Một")]),
            table_row(2, [cell(2, 0, "Chuyên đề bảo tồn rừng ngập mặn"), cell(2, 1, "Đồng chí Lê Thị Hai")])]
    return library([("lich.pdf", ["doc"], [(1, *row) for row in (head, *rows)])])


def test_two_subjects_in_one_question_bring_both_rows():
    from Luong2_Truy_Van.table_lookup import listed_rows
    kho = _agenda()
    both = listed_rows(kho, kho.scope(), "Ai trình bày chuyên đề nuôi trồng thủy sản và bảo tồn rừng ngập mặn?")
    assert [row["id"] for row in both] == [2, 3]
    # One unknown subject leaves the question to the ordinary search. / Có một chủ đề không thấy thì để tìm kiếm thường xử lý.
    assert listed_rows(kho, kho.scope(), "Ai trình bày chuyên đề nuôi trồng thủy sản và phát triển hàng không?") == []


def test_a_numbered_point_brings_the_ones_after_it():
    from Luong2_Truy_Van.evidence_plan import _numbered
    texts = ["Quy định gồm ba nhóm lớn:", "(1) Nhóm thứ nhất;", "(2) Nhóm thứ hai;", "(3) Nhóm thứ ba.", "Đoạn khác", "(4) Mục của danh sách khác"]
    kho = library([("a.pdf", ["doc"], [(1, text, None) for text in texts])])
    items = [dict(id=2, version=1, page=1, text=texts[1]), dict(id=5, version=1, page=1, text=texts[4])]
    assert [item["id"] for item in _numbered(kho, items)] == [2, 3, 4, 5]
    # Already present points only move beside their list. / Mục đã có chỉ được xếp lại cạnh danh sách của nó.
    items = [dict(id=4, version=1, page=1, text=texts[3]), *items]
    assert sorted(item["id"] for item in _numbered(kho, items)) == [2, 3, 4, 5]


def _programme(*subjects):
    rows = [table_row(0, [cell(0, 0, "Nội dung"), cell(0, 1, "Người trình bày")], is_header=True)]
    rows += [table_row(n, [cell(n, 0, subject), cell(n, 1, f"Đồng chí Trần Văn {n}")]) for n, subject in enumerate(subjects, 1)]
    return library([("lich.pdf", ["doc"], [(1, *row) for row in rows])])


def test_part_of_the_subjects_is_never_taken_for_all_of_them():
    from Luong2_Truy_Van.table_lookup import listed_rows
    long = "nuôi trồng thủy sản nước lợ ven bờ biển miền Trung"
    def found(kho, question):
        return [row["id"] for row in listed_rows(kho, kho.scope(), question)]
    kho = _programme(long, "bảo tồn san hô", "khai thác than đá")
    # The long subject alone covers most words of the question. / Riêng chủ đề dài đã phủ phần lớn chữ của câu hỏi.
    assert found(kho, f"Ai trình bày {long}?") == [2]
    assert found(kho, f"Ai trình bày {long} và san hô?") == [2, 3]
    assert found(kho, f"Ai trình bày {long} và hàng không?") == []
    # A subject too short to look up, or one missing from a longer list. / Chủ đề quá ngắn để tra, hoặc thiếu trong danh sách dài hơn.
    assert found(kho, f"Ai trình bày {long} và thuế và khai thác than đá?") == []
    assert found(kho, f"Ai trình bày {long}, hàng không và khai thác than đá?") == []
    assert found(kho, f"Ai trình bày {long}, bảo tồn san hô và khai thác than đá?") == [2, 3, 4]


def test_a_subject_whose_name_contains_and_stays_whole():
    from Luong2_Truy_Van.table_lookup import listed_rows
    kho = _programme("quản lý và bảo vệ rừng đầu nguồn", "quản lý đất đai", "bảo vệ rừng đầu nguồn mùa khô")
    found = listed_rows(kho, kho.scope(), "Ai trình bày quản lý và bảo vệ rừng đầu nguồn?")
    assert [row["id"] for row in found] == [2]


def test_added_points_are_capped_and_never_replace_the_evidence_found():
    from Luong2_Truy_Van.evidence_plan import MAX_NUMBERED, _numbered
    texts = [f"({n}) Mục số {n}" for n in range(1, 14)] + [f"Đoạn thường {n}" for n in range(4)] + ["(1) Nhóm đầu", "(2) Nhóm sau"]
    kho = library([("a.pdf", ["doc"], [(1, text, None) for text in texts]), ("b.pdf", ["doc"], [(1, "(3) Văn bản khác", None)])])
    items = [dict(id=n, version=1, page=1, text=texts[n - 1]) for n in (1, 14, 15, 16, 17)]
    result = [item["id"] for item in _numbered(kho, items)]
    assert result == [*range(1, 2 + MAX_NUMBERED), 14, 15, 16, 17]
    # Points already found cost nothing, and a list never runs into the next document. / Mục đã có không tính vào giới hạn; danh sách không chạy sang văn bản kế tiếp.
    everything = [dict(id=n, version=1, page=1, text=text) for n, text in enumerate(texts, 1)]
    assert [item["id"] for item in _numbered(kho, everything)] == [*range(1, 20)]
    assert [item["id"] for item in _numbered(kho, everything[17:18])] == [18, 19]
