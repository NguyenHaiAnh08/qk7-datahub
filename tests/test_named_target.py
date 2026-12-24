"""A question about a document that is not here must not be answered from its neighbours.
Câu hỏi về văn bản không có trong kho không được trả lời bằng văn bản gần chủ đề."""
import pytest

from retrieval_store import ids, library

from named_target import admissible, resolve


@pytest.fixture
def kho():
    subject = dict(kind="sentence", parent_id="p1", block_role="subject")
    return library([
        ("QD 6256.pdf", ["doc"], [(1, "Quyết định số 6256/QĐ-BQP về thành lập ban chỉ đạo", subject), (2, "Ban chỉ đạo gồm năm thành viên.", None)]),
        ("NQ 24.pdf", ["doc"], [(1, "Nghị quyết số 24-NQ/TW về bảo vệ môi trường biển đảo", subject), (2, "Bảo vệ môi trường là nhiệm vụ chung.", None)]),
        ("kin.pdf", ["kin"], [(1, "Quyết định số 7001/QĐ-BQP về kho tàng", subject)])])


@pytest.mark.parametrize("question, status, versions", [
    ("Quyết định 6256/QĐ-BQP quy định gì?", "present", {1}),
    ("quyet dinh so 6256 quy dinh gi", "present", {1}),
    ("nghi quyet 24-NQ/TW de ra muc tieu nao", "present", {2}),
    ("Quyết định 6258/QĐ-BQP quy định gì?", "absent", set()),
    ("Quyết định 625G/QĐ-BQP quy định gì?", "lookalike", {1}),
    ("Quyết định 7001/QĐ-BQP quy định gì?", "absent", set()),       # Closed to this reader / người hỏi không có quyền
    ("Ban chỉ đạo gồm mấy thành viên?", "none", set()),
])
def test_status_of_the_named_document(kho, question, status, versions):
    target = resolve(kho, kho.scope(), question)
    assert (target.status, target.versions) == (status, versions)


def test_a_missing_document_leaves_no_evidence(kho):
    rows = list(kho.chunks([1, 2], kho.scope()).values())
    assert admissible(resolve(kho, kho.scope(), "Quyết định 6258/QĐ-BQP quy định gì?"), rows) == []
    assert ids(admissible(resolve(kho, kho.scope(), "Quyết định 6256/QĐ-BQP quy định gì?"), rows)) == [1, 2]


def test_a_named_subject_only_mentioned_elsewhere_keeps_just_the_passages_naming_it(kho):
    question = "Nghị quyết về phát triển vận tải hàng không giá rẻ đề ra mục tiêu gì?"
    target = resolve(kho, kho.scope(), question)
    assert target.status == "mentioned"
    assert admissible(target, list(kho.chunks([3, 4], kho.scope()).values())) == []


def test_empty_scope_names_nothing(kho):
    assert resolve(kho, {}, "Quyết định 6256/QĐ-BQP").status == "none"


def test_a_scan_without_a_marked_subject_is_known_by_its_first_lines():
    kho = library([("scan01.pdf", ["doc"], [(1, "KẾ HOẠCH", None), (1, "Tổ chức hội thao quân dân khu vực biên giới", None), (2, "Người ký: Lê Văn An", None)])])
    question = "Ai ký Kế hoạch tổ chức hội thao quân dân khu vực biên giới?"
    target = resolve(kho, kho.scope(), question)
    assert target.status == "present"
    assert ids(admissible(target, list(kho.chunks([3], kho.scope()).values()))) == [3]
