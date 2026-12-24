"""Gaps in the planned evidence are closed before the prompt. / Phần còn thiếu trong bằng chứng được bù trước khi tạo prompt."""
from types import SimpleNamespace

import pytest

from retrieval_store import ids, library

from evidence import check_evidence
from evidence_gaps import fill_gaps

MODELS = SimpleNamespace(token_count=lambda text: len(text.split()))
LEAD = "Quy chế quản lý cảng cá đặt ra ba yêu cầu sau:"
ASK = "Quy chế quản lý cảng cá đặt ra những yêu cầu nào?"
POINTS = [LEAD, "Một là, tàu vào cảng phải khai báo trước.", "Hai là, bến bãi được vệ sinh hằng ngày.",
          "Ba là, kho lạnh có người trực.", "Phần mở rộng luồng tàu do Sở chủ trì."]


@pytest.fixture(autouse=True)
def no_model_process(monkeypatch):
    # An earlier test may leave the address of a stopped model process. / Test chạy trước có thể để lại địa chỉ tiến trình model đã tắt.
    monkeypatch.delenv("RAG_MODEL_PORT", raising=False)


def store(*texts, name="cang.pdf", acl=("doc",), more=()):
    return library([(name, list(acl), [(1, text, None) for text in texts]), *more])


def evidence(kho, *wanted):
    """Checked items for these chunk IDs, in this order. / Các mục đã kiểm theo đúng thứ tự ID này."""
    rows = kho.chunks(wanted, kho.scope())
    return check_evidence(kho, [dict(id=cid, version=rows[cid]["version"], page=rows[cid]["page"], text=rows[cid]["raw"]) for cid in wanted])[0]


def fill(kho, question, *held, budget=400, parts=None):
    checked = evidence(kho, *held)
    by_part = parts if parts is not None else {question: {item["id"]: item for item in checked}}
    return ids(fill_gaps(kho, MODELS, checked, by_part, question, budget)), by_part


def test_a_list_announced_by_a_held_lead_in_is_completed():
    kho = store(*POINTS)
    order, by_part = fill(kho, ASK, 5, 1, 2)
    # The asked list leads, in document order; its new points count as this part's evidence. / Danh sách được hỏi đứng đầu theo thứ tự tài liệu; ý mới là bằng chứng của vế.
    assert order == [1, 2, 3, 4, 5] and set(by_part[ASK]) == {1, 2, 3, 4, 5}
    assert fill(kho, "Quy che quan ly cang ca dat ra nhung yeu cau nao?", 1)[0] == [1, 2, 3, 4]


def test_a_list_stops_where_its_numbering_stops():
    restarted = store(LEAD, "Một là, khai báo trước.", "Hai là, vệ sinh hằng ngày.", "Một là, nội dung của danh sách khác.")
    assert fill(restarted, ASK, 1)[0] == [1, 2, 3]
    broken = store(LEAD, "- khai báo trước khi", "vào cảng;", "- vệ sinh hằng ngày.", "Câu văn thường.", "- gạch của mục khác.")
    assert fill(broken, ASK, 1)[0] == [1, 2, 3, 4]
    assert fill(store(LEAD, "Câu văn thường.", "Một là, không thuộc câu dẫn."), ASK, 1)[0] == [1]


@pytest.mark.parametrize("question", [
    "Giá thuê bến của cảng cá là bao nhiêu tiền?",                 # one fact, not a list / một dữ kiện, không phải danh sách
    "Những tỉnh nào tham gia chương trình trồng rừng ven biển?"])  # another subject / chủ đề khác
def test_a_lead_in_about_something_else_brings_nothing(question):
    assert fill(store(*POINTS), question, 1, 5)[0] == [1, 5]


def test_points_of_a_partly_related_list_never_push_held_passages_back():
    lead = "Cảng cá có hai nhóm quy định về yêu cầu vận hành:"
    kho = store("Quy chế quản lý cảng cá đặt ra yêu cầu chung.", lead, "(1) Nhóm về tàu.", "(2) Nhóm về kho.", "Yêu cầu về phao tiêu.")
    order, _ = fill(kho, "Quy chế cảng cá có những yêu cầu vận hành và phao tiêu nào?", 1, 2, 5, 4)
    assert order == [1, 2, 3, 5, 4]


OUTLINE = ["Đề án cảng cá gồm quan điểm xây dựng, các mục tiêu phát triển và ba giải pháp vận hành như sau:",
           "1. Về quan điểm xây dựng", "Cảng phục vụ ngư dân.", "2. Về các mục tiêu phát triển", "Đón một trăm tàu mỗi ngày.",
           "3. Về các giải pháp vận hành", "Đề án cảng cá đề ra ba giải pháp vận hành:", "(1) Mở rộng luồng;", "(2) Thêm kho lạnh;", "(3) Trực đêm."]


@pytest.mark.parametrize("question, held, expected", [
    # The outline names what is asked: its other sections are not points of the answer. / Mục lục gọi tên thứ được hỏi: các mục khác không phải ý trả lời.
    ("Đề án cảng cá có bao nhiêu giải pháp vận hành, gồm những gì?", [1, 6, 7], [1, 6, 7, 8, 9, 10]),
    ("Kể tên các mục tiêu phát triển của đề án cảng cá.", [1, 5], [1, 4, 5]),
    # The outline itself is asked for. / Câu hỏi hỏi chính mục lục.
    ("Đề án cảng cá gồm những nội dung nào?", [1], [1, 2, 4, 6]),
    ("Đề án cảng cá và giải pháp vận hành trình bày những phần chính nào?", [1], [1, 2, 4, 6])])
def test_an_outline_is_not_the_list_of_one_of_its_sections(question, held, expected):
    assert fill(store(*OUTLINE), question, *held)[0] == expected


def test_short_titles_in_a_row_are_a_list_and_not_an_outline():
    kho = store("Đề án cảng cá có ba giải pháp vận hành:", "1. Mở rộng luồng tàu", "2. Thêm kho lạnh", "3. Trực đêm")
    assert fill(kho, "Đề án cảng cá có những giải pháp vận hành nào về kho lạnh?", 1, 3)[0] == [1, 2, 4, 3]


TITLES = ["II. BỐN NHÓM GIẢI PHÁP CẢI TẠO HỒ CHỨA", "1. Nạo vét lòng hồ", "Khối lượng nạo vét tính theo năm.", "2. Gia cố thân đập",
          "Các bước gồm:", "1. Khoan khảo sát;", "2. Phụt vữa;", "3. Nâng cấp cửa xả", "Cửa xả dùng van tự động.", "4. Lắp trạm quan trắc", "Số liệu truyền về mỗi giờ."]


@pytest.mark.parametrize("question, expected", [
    ("Nhóm giải pháp thứ 3 về cải tạo hồ chứa gồm những gì?", [8, 9]), ("Nhóm giải pháp thứ ba về hồ chứa là gì?", [8, 9]),
    ("Nhóm giải pháp thứ hai về hồ chứa là gì?", [4, 5, 6, 7]), ("Nhóm giải pháp thứ 5 về hồ chứa là gì?", [])])
def test_the_nth_point_of_a_counted_group_leads(question, expected):
    assert fill(store(*TITLES), question, 1)[0] == [*expected, 1]


def test_the_nth_point_needs_a_title_that_counts_that_group():
    outline = ["Đề án gồm bốn phần:", "1. Về các nhóm giải pháp", "2. Về kinh phí", "3. Về nhân lực", "4. Về tổ chức"]
    question = "Nhóm giải pháp thứ 3 của đề án là gì?"
    assert fill(store(*outline), question, 1)[0] == [1]
    # A list shorter than its title says was read wrongly. / Danh sách ngắn hơn số tiêu đề nêu là đã đọc sai.
    assert fill(store(*TITLES[:8]), question, 1)[0] == [1]
    # The passage that carries the label itself is enough. / Đã có đoạn mang đúng nhãn thì đủ.
    labelled = [*TITLES, "Nhóm giải pháp thứ 3 là nâng cấp cửa xả."]
    assert fill(store(*labelled), question, 12)[0] == [12]


def test_the_document_named_in_the_question_settles_equal_titles():
    other = ["III. BỐN NHÓM GIẢI PHÁP", "1. Mở lớp", "2. Cấp học bổng", "3. Đào tạo từ xa", "4. Liên kết trường"]
    kho = store("BỐN NHÓM GIẢI PHÁP", "1. Đào giếng", "2. Lọc nước", "3. Xây bể chứa", "4. Đo chất lượng", name="Nuoc sach.pdf",
                more=[("Dao tao nghe.pdf", ["doc"], [(1, text, None) for text in other])])
    assert fill(kho, "Nhóm giải pháp thứ 3 trong đề án đào tạo nghề là gì?", 1, 6)[0][0] == 9
    assert fill(kho, "Nhóm giải pháp thứ 3 trong đề án nước sạch là gì?", 6, 1)[0][0] == 4


COST, WHO = "Kinh phí xây trạm bơm là bao nhiêu?", "Ai phụ trách xây trạm bơm?"


def pump(*acl):
    return store("Đề án xây trạm bơm phục vụ tưới tiêu.", "Kinh phí xây trạm bơm là 12 tỷ đồng.", "Thời tiết thất thường.",
                 more=[("kin.pdf", list(acl) or ["kin"], [(1, "Đồng chí Trần Văn Bình phụ trách xây trạm bơm.", None)])])


def test_a_part_without_its_value_is_searched_again():
    kho = pump("doc")
    item, = evidence(kho, 1)
    order, by_part = fill(kho, f"{COST} {WHO}", 1, parts={COST: {1: item}, WHO: {}})
    assert order == [1, 2, 4] and 2 in by_part[COST] and set(by_part[WHO]) == {4}
    # Nothing is searched when the values are there. / Đủ giá trị thì không tìm nữa.
    kho.search = lambda *_, **__: pytest.fail("searched")
    held = {item["id"]: item for item in evidence(kho, 2)}
    assert fill(kho, COST, 2, parts={COST: held})[0] == [2]


def test_rights_and_absent_documents_are_respected():
    kho = pump()    # The person sits in a document this user may not read. / Tên người nằm ở tài liệu người dùng không được đọc.
    order, by_part = fill(kho, WHO, 1, parts={WHO: {}})
    assert 4 not in order and by_part[WHO].keys().isdisjoint({4})
    kho.part_status = {WHO: {"status": "absent"}}
    kho.search = lambda *_, **__: pytest.fail("searched")
    assert fill(kho, WHO, 1, parts={WHO: {}})[0] == [1]
    assert fill_gaps(kho, MODELS, [], {WHO: {}}, WHO, 400) == []    # A refusal stays a refusal. / Đã từ chối thì vẫn từ chối.


def test_new_passages_keep_to_their_share_of_the_budget():
    from evidence_supplement import shown_cost
    kho = store(*POINTS)
    for budget in range(0, 160, 8):
        checked = evidence(kho, 1)
        fresh = [item for item in fill_gaps(kho, MODELS, checked, {ASK: {1: checked[0]}}, ASK, budget) if item["id"] != 1]
        assert not fresh or shown_cost(MODELS, fresh) <= budget // 2


def test_the_real_question_path_puts_the_missing_points_in_the_prompt(monkeypatch, tmp_path):
    """`hoi.execute` end to end: only the store location, the embedding and the generator are replaced.
    Chạy trọn `hoi.execute`: chỉ thay nơi lưu kho, bước nhúng và bước sinh câu."""
    import evidence_gaps
    import hoi
    from evidence_supplement import supplement

    # The list is longer than the neighbours the first search reads, and shares no word with the question.
    # Danh sách dài hơn số đoạn lân cận mà lượt tìm đầu đọc, và không chung từ nào với câu hỏi.
    points = [f"{word} là, việc thứ {word.lower()} giao cho tổ {number}." for number, word in
              enumerate(("Một", "Hai", "Ba", "Bốn", "Năm", "Sáu", "Bảy", "Tám", "Chín"), 1)]
    pages = [(number, f"Nội dung hành chính số {number} của văn phòng.", None) for number in range(1, 12)]
    kho = library([("cang.pdf", ["doc"], [*pages, (12, LEAD, None), *((12 + n, text, None) for n, text in enumerate(points, 1))]),
                   ("kin.pdf", ["kin"], [(1, text, None) for text in [LEAD, *points]])])
    kho.gguf_embedding, prompts, calls = None, [], []

    class Model:
        def __init__(self, *_, **__):
            self.reranking = False

        def vector(self, text):
            raise RuntimeError("no encoder here")

        def token_count(self, text):
            return len(text.split())

        def stream(self, prompt, image, cited=()):
            prompts.append((prompt, list(cited)))
            yield "[THIẾU]"

    def spy(*args, **kwargs):
        calls.append(supplement(*args, **kwargs))
        return calls[-1]

    monkeypatch.setattr(hoi, "Models", Model)
    monkeypatch.setattr(hoi, "Kho", lambda *_: kho)
    monkeypatch.setattr(evidence_gaps, "supplement", spy)
    monkeypatch.setenv("RAG_FLOW_HISTORY", str(tmp_path / "history.db"))
    hoi.execute(SimpleNamespace(question=ASK, mode="search", image=None, date=None, number=None, config=tmp_path / "settings", open=None,
                                doc=None, user="u", session="s", acl=["doc"], rules=None, model="m", models=tmp_path, profile="dev"))
    prompt, cited = prompts[0]
    added = [cid for more in calls for cid in more.ids]
    assert added and set(added) <= set(cited) and all(text in prompt for text in [LEAD, *points])
    assert all(f"#{cid} " in prompt for cid in added)    # Every new passage keeps its source ID. / Mỗi đoạn mới giữ ID nguồn.
    assert max(cited) <= 21    # The copy this user may not read stays out. / Bản sao ngoài quyền không lọt vào.
