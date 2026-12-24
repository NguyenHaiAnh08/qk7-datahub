"""Approximate search: it runs only when needed, repairs the usual damage and never turns one number into another.
Tìm gần đúng: chỉ chạy khi cần, sửa các lỗi thường gặp và không bao giờ biến số này thành số khác."""
import pytest

from retrieval_store import ids, library

from Luong2_Truy_Van.query_repair import Corpus, edits, repair

TEXTS = ["Kế hoạch đào tạo cán bộ quản lý đất đai năm 2025", "Báo cáo tài chính của đơn vị trong quý ba",
         "Quyết định số 6256 về thành lập ban chỉ đạo", "Quyết định số 6258 về thành lập tổ công tác",
         "Hội nghị trực tuyến toàn quốc quán triệt nghị quyết", "Thời tiết miền núi thay đổi thất thường"]


@pytest.fixture
def kho():
    return library([("a.pdf", ["doc"], [(i + 1, text, None) for i, text in enumerate(TEXTS)]),
                    ("mat.pdf", ["kin"], [(1, "Phương án phòng thủ khu vực trọng yếu", None)])])


def find(kho, question, **options):
    return ids(kho.search(question, kho.scope(), None, [], limit=8, fuzzy=True, **options))


@pytest.mark.parametrize("question, expected", [
    ("ke hoach dao tao can bo", 1),              # no marks / không dấu
    ("kế hoách đảo tạo cán bộ", 1),              # wrong marks / sai dấu
    ("báo cáo tàl chlnh quý ba", 2),             # OCR look-alikes / nhầm ký tự kiểu OCR
    ("kếhoạch đàotạo cán bộ", 1),                # joined words / dính từ
    ("hội ng hị trực tuyến toàn quốc", 5),       # split word / tách từ
    ("hội nghj trựv tuyến", 5),                  # typing slips / gõ sai
    ("quyết định số 625G", 3),                   # damaged number / số hiệu bị hỏng
])
def test_damaged_questions_still_lead_to_the_page(kho, question, expected):
    assert find(kho, question)[0] == expected


def test_well_typed_question_never_starts_the_approximate_channel(kho, monkeypatch):
    monkeypatch.setattr(kho, "trigram", lambda *args: pytest.fail("trigram ran"))
    question = "Kế hoạch đào tạo cán bộ năm 2025 nói về gì?"
    assert find(kho, question) == ids(kho.lexical(question, kho.scope(), 8))
    assert not kho.last_repair.weak


def test_a_number_is_never_repaired_into_another_number(kho):
    assert not {"6256", "6258"} & set(edits("6257"))
    fixed = repair("quyết định số 6257", Corpus(kho.db, kho.scope()))
    assert not any(word.isdigit() for options in fixed.variants.values() for words, _ in options for word in words)


def test_repair_only_proposes_words_from_readable_documents(kho):
    fixed = repair("phòng thú trọng yêú khu vục", Corpus(kho.db, kho.scope()))
    assert not fixed.variants          # Those words exist only in the closed document. / Các chữ đó chỉ có trong tài liệu kín.
    assert 7 not in find(kho, "phuong an phong thu khu vuc trong yeu")


@pytest.mark.parametrize("question", ["", "?", "là gì", "@@ ##", '"', "a" * 400, "NEAR( AND OR NOT *"])
def test_odd_questions_do_not_fail(kho, question):
    assert isinstance(find(kho, question), list)


def test_libraries_without_the_new_indexes_keep_exact_search():
    kho = library([("a.pdf", ["doc"], [(1, TEXTS[0], None)])], indexes=False)
    assert find(kho, "kế hoạch đào tạo") == [1]
    assert find(kho, "hoahc") == []


def test_an_unmarked_question_is_not_a_typing_error(kho):
    """"dat dai", "quyet dinh": the corpus only holds the "đ" spelling. / Kho chỉ có cách viết "đ"."""
    assert find(kho, "quan ly dat dai")[0] == 1 and not kho.last_repair.weak
    assert find(kho, "quyet dinh thanh lap to cong tac")[0] == 4 and not kho.last_repair.weak


def test_a_damaged_question_costs_one_keyword_pass(kho, monkeypatch):
    calls, original = [], kho.lexical
    monkeypatch.setattr(kho, "lexical", lambda *a, **k: calls.append(a) or original(*a, **k))
    question, scope = "kế hoạch đàotạo cán bộ", kho.scope()
    rows = kho.keyword(question, scope, 8)
    found = kho.search(question, scope, None, [], lexical=rows, limit=8, fuzzy=True)
    assert ids(found)[0] == 1 and len(calls) == 1 and kho.repaired(rows)


def test_plain_exact_rows_are_never_mistaken_for_repaired_ones(kho):
    question, scope = "kế hoạch đàotạo cán bộ", kho.scope()
    kho.keyword(question, scope, 8)
    plain = kho.lexical(question, scope, 8)
    assert not kho.repaired(plain) and not kho.repaired(None)
    assert ids(kho.search(question, scope, None, [], lexical=plain, limit=8, fuzzy=True))[0] == 1
    assert kho.last_repair.weak
    clean = kho.keyword("kế hoạch đào tạo cán bộ", scope, 8)
    assert ids(clean)[0] == 1 and not kho.repaired(clean)


def test_word_lookup_stays_inside_the_readable_scope(kho):
    everything, kept = [vid for vid, in kho.db.execute("SELECT DISTINCT version FROM chunks")], {}
    whole = Corpus(kho.db, everything, kept=kept)
    assert whole.has("phong")                    # Before the word list is read. / Trước khi đọc danh sách chữ.
    whole.words(["phong"])
    assert whole.has("phong") and not whole.has("khongco")
    public = Corpus(kho.db, kho.scope(), kept=kept)
    public.words(["phong"])
    assert public.has("ke") and not public.has("phong")


def test_better_hits_outside_the_scope_never_crowd_out_readable_ones():
    """Ranking runs before the access check, so many private hits must not eat the limit. / Xếp hạng trước khi xét quyền: nhiều đoạn kín khớp hơn không được chiếm chỗ."""
    kho = library([("kin.pdf", ["kin"], [(n, "phương án phòng thủ khu vực", None) for n in range(1, 60)]),
                   ("mo.pdf", ["doc"], [(1, "phương án sản xuất và một số nội dung khác của đơn vị trong năm tới", None)])])
    for rows in (kho.lexical("phương án phòng thủ", kho.scope(), 4), kho.trigram("phương án phòng thủ", kho.scope(), 4)):
        assert len(rows) == 1 and rows[0]["version"] in kho.scope()


def test_words_no_spelling_explains_are_searched_as_typed_too(kho, monkeypatch):
    calls, original = [], kho.lexical
    monkeypatch.setattr(kho, "lexical", lambda q, scope, limit=32, repaired=None: calls.append(repaired) or original(q, scope, limit, repaired))
    kho.keyword("xyzzy qwrtk plmvb đào wkjhg tfghj vbnmk zxcvq", kho.scope(), 8)
    assert None in calls


def test_a_repaired_question_looks_the_table_up_once(kho, monkeypatch):
    """The words as typed cannot name a row better than their repair does. / Chữ gõ sai không nêu hàng tốt hơn chữ đã sửa."""
    from Luong2_Truy_Van import table_lookup
    asked = []
    monkeypatch.setattr(table_lookup, "rows_about", lambda kho, scope, question, kind: asked.append(question) or [])
    question = "ai trình bày kế hoạch đàotạo cán bộ"
    kho.keyword(question, kho.scope(), 8)
    table_lookup.listed_rows(kho, kho.scope(), question)
    assert len(asked) == 1 and "đao tao" in asked[0]


def test_a_damaged_question_word_is_read_as_one(kho):
    """Documents do not print "nào", yet "đơn vị mào" asks which one. / Tài liệu không in "nào", nhưng "đơn vị mào" vẫn là hỏi đơn vị nào."""
    assert repair("báo cáo tài chính của đơn vị mào", kho._corpus(kho.scope())).text().endswith("nao")
    kept = repair("quyết định số 6256", kho._corpus(kho.scope()))
    assert not kept.variants
