"""A reworded answer keeps the model's words unless a fact or the meaning differs from the source.
Câu trả lời diễn đạt lại giữ lời văn của model, trừ khi dữ kiện hoặc ý nghĩa khác nguồn."""
import csv
import json
import sys
import types
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Luong2_Truy_Van"))

import claim_verification  # noqa: E402
import meaning_check  # noqa: E402
from fact_check import WORDING, problems  # noqa: E402
from query_helpers import verified_prose  # noqa: E402
from query_plan import answers_about, on_topic  # noqa: E402

RAW = "Tổ chức sự nghiệp phải công bố báo cáo tài chính hằng năm trên trang thông tin của đơn vị trước ngày 31/3/2027."
OWN = "Mỗi năm, các tổ chức sự nghiệp cần đăng công khai báo cáo tài chính của mình lên trang thông tin đơn vị."


def snapshot(raw=RAW):
    """One authorised chunk. / Một đoạn được phép đọc."""
    return {1: {"name": "test.pdf", "doc": "test"}}, {7: {"version": 1, "page": 1, "raw": raw}}


def claim(text, raw=RAW):
    """A model claim line citing the whole chunk. / Dòng ý của model dẫn trọn đoạn."""
    return json.dumps({"text": text, "sources": [{"id": 7, "quote": raw}]}, ensure_ascii=False)


def verify(text, *, question="Tổ chức sự nghiệp phải công bố báo cáo tài chính ở đâu?", judge=None, reword=None, raw=RAW):
    """verify_lines on one claim, with an optional meaning judge. / Chạy verify_lines cho một ý, có thể kèm bộ xét nghĩa."""
    class Kho:
        """Minimal store. / Kho tối giản."""
        db = types.SimpleNamespace(execute=lambda *a: [])
        snapshot = staticmethod(lambda ids: snapshot(raw))
    _, claims, _, _ = claim_verification.verify_lines(
        Kho(), [claim(text, raw)], [7], {7}, a=types.SimpleNamespace(image=None), q=question, mode="search", overview=False,
        purpose_ids=[], parts=(question,), kinds=("detail",),
        editor=types.SimpleNamespace(judge=judge, reword=reword or (lambda q, quotes, brief=False: {})) if judge else None)
    return claims[0][0] if claims[0] else None


def test_a_rewording_is_published_when_the_judge_agrees_and_quoted_otherwise():
    asked = []
    assert OWN in verify(OWN, judge=lambda doubts: asked.extend(doubts) or set(doubts))
    assert asked == [(OWN, (7,))]
    assert RAW in verify(OWN, judge=lambda doubts: set())
    assert RAW in verify(OWN)


@pytest.mark.parametrize("text", [
    "Các tổ chức sự nghiệp cần đăng công khai báo cáo tài chính trước ngày 30/3/2027.",
    "Các tổ chức sự nghiệp không cần đăng công khai báo cáo tài chính.",
    "Các tổ chức sự nghiệp cần đăng công khai báo cáo tài chính sau ngày 31/3/2027.",
    "Bộ Tài Chính Kế Hoạch cần đăng công khai báo cáo của tổ chức sự nghiệp."])
def test_wrong_facts_never_reach_the_judge(text):
    """Dates, negation, opposites and unknown names are settled by rules. / Ngày, phủ định, trái nghĩa, tên lạ do luật quyết định."""
    def judge(doubts):
        raise AssertionError(doubts)
    assert text not in (verify(text, judge=judge) or "")


def test_a_rejected_sentence_is_written_again_and_checked_again():
    """The rewrite replaces the quote only when it passes too. / Câu viết lại chỉ thay trích dẫn khi cũng qua kiểm chứng."""
    empty = "Để trả lời, tôi xin trích dẫn quy định cụ thể về việc này."
    approve = lambda doubts: set(doubts) - {empty, meaning_check.plain(empty)}
    assert OWN in verify(empty, judge=approve, reword=lambda q, quotes, brief=False: {quotes[0]: OWN})
    announced = "Tổ chức sự nghiệp phải công bố báo cáo tài chính như sau:"
    assert OWN in verify(announced, judge=approve, reword=lambda q, quotes, brief=False: {quotes[0]: OWN})
    wrong = "Báo cáo tài chính phải được đăng trước ngày 30/4/2027."
    assert RAW in verify(empty, judge=approve, reword=lambda q, quotes, brief=False: {quotes[0]: wrong})


def test_swapped_roles_are_sent_to_the_judge():
    """Every word is in the source, yet the two bodies trade places. / Mọi từ đều có trong nguồn nhưng hai cơ quan đổi vai."""
    raw = "Sở Tài chính gửi báo cáo tổng hợp cho Văn phòng Ủy ban trước khi họp."
    text = "Văn phòng Ủy ban gửi báo cáo tổng hợp cho Sở Tài chính trước khi họp."
    question = "Ai gửi báo cáo tổng hợp?"
    asked = []
    shown = verify(text, question=question, raw=raw, judge=lambda doubts: asked.extend(doubts) or set())
    assert asked == [(text, (7,))] and raw in shown and text not in shown


def test_a_word_for_word_request_shows_only_the_source_words():
    question = "Trích nguyên văn quy định về báo cáo tài chính của tổ chức sự nghiệp."
    shown = verify(OWN, question=question, judge=lambda doubts: set(doubts))
    assert RAW in shown and OWN not in shown


def test_talk_about_answering_is_removed_but_named_documents_stay():
    assert meaning_check.plain("Đồng chí, dựa trên các nguồn đã kiểm tra, thu nhập năm 2025 là 4.970 USD.") == "Thu nhập năm 2025 là 4.970 USD."
    assert meaning_check.plain("Đồng chí, theo yêu cầu của người hỏi, tôi xin báo số nhóm quan điểm là 5.") == "Số nhóm quan điểm là 5."
    named = "Theo tài liệu của Bộ Chính trị, có 5 nhóm quan điểm."
    assert meaning_check.plain(named) == named


def test_only_a_retold_denial_counts_as_a_negation_change():
    quote = "Thu nhập bình quân đạt 4.970 USD năm 2025; đời sống Nhân dân không ngừng được nâng lên; nợ công chưa vượt trần cho phép."
    assert "phu_dinh" not in problems("Thu nhập bình quân năm 2025 đạt 4.970 USD.", [quote])
    assert "phu_dinh" in problems("Nợ công vượt trần cho phép.", [quote])


def test_a_name_from_the_surrounding_text_is_only_a_wording_doubt():
    found = problems("Chương trình của Bộ Chính trị có 40 chỉ tiêu.", ["Chính trị thực hiện chương trình có 40 chỉ tiêu."],
                     nearby="Chương trình hành động của Bộ")
    assert "ten_rieng" in found
    found = problems("Chương trình của Bộ Chính Trị có 40 chỉ tiêu.", ["Chương trình có 40 chỉ tiêu."], nearby="hành động của Bộ Chính trị")
    assert set(found) <= WORDING


def test_quotes_of_a_rejected_sentence_must_be_about_the_question():
    """An invented figure citing an unrelated passage says nothing was found. / Số bịa dẫn đoạn không liên quan thì báo chưa tìm thấy."""
    raw = "1. Mục đích: Tổ chức công việc của kho tài liệu công cộng để tra cứu ở trong nước 2 lần."
    question = "Mức phụ cấp công tác nước ngoài là bao nhiêu USD?"
    assert not on_topic(question, raw.replace("trong nước", "trong kho"))
    assert verify("Mức phụ cấp là 50 USD mỗi ngày.", question=question, raw=raw) is None


def test_cached_answers_keep_the_approved_wording():
    line = claim(OWN)
    assert OWN in verified_prose(line, object(), None, [7], snapshot(), approved={(OWN, (7,))})[0]
    # A verdict given on another source does not carry over. / Kết luận trên nguồn khác không được dùng lại.
    assert OWN not in verified_prose(line, object(), None, [7], snapshot(), approved={(OWN, (8,))})[0]
    # Approval never covers a wrong figure. / Việc chấp nhận không bao giờ che được số sai.
    wrong = "Các tổ chức sự nghiệp cần đăng báo cáo tài chính trước ngày 30/3/2027."
    assert wrong not in verified_prose(claim(wrong), object(), None, [7], snapshot(), approved={(wrong, (7,))})[0]


def test_judge_failure_keeps_the_safe_quote(monkeypatch):
    from model_services import llama_runtime

    def broken(*args, **kwargs):
        raise RuntimeError("GENERATOR_SERVER_MISSING")
    monkeypatch.setattr(llama_runtime, "service", broken)
    editor = meaning_check.Editor(None, "auto", None)
    assert editor.judge({OWN: RAW}) is None and editor.reword("Hỏi?", [RAW]) == {}


def test_every_regression_question_is_filled_in():
    with (ROOT / "tests/rag_regression/questions.tsv").open(encoding="utf-8", newline="") as stream:
        assert [row["id"] for row in csv.DictReader(stream, delimiter="\t") if not row["question"].strip() or not row["expected"].strip()] == []


def test_a_role_named_only_in_the_question_is_judged():
    """The greeting names a person; only the question says someone presents. / Câu chào nêu tên; chỉ câu hỏi nói ai đó trình bày."""
    raw = "Kính thưa đồng chí Chủ tịch Nguyễn Văn An,"
    text = "Chuyên đề về môi trường do đồng chí Nguyễn Văn An trình bày."
    asked = []
    shown = verify(text, question="Chuyên đề về môi trường do ai trình bày?", raw=raw,
                   judge=lambda doubts: asked.extend(doubts) or set())
    assert asked == [] and shown is None   # A greeting is no evidence at all. / Lời chào không phải bằng chứng.
    other = "Đồng chí Nguyễn Văn An, Chủ tịch, dự khai mạc."
    assert text not in (verify(text, question="Chuyên đề về môi trường do ai trình bày?", raw=other,
                               judge=lambda doubts: asked.extend(doubts) or set()) or "")
    assert asked == [(text, (7,))]


def test_names_end_at_punctuation_and_completeness_needs_a_source():
    quote = "08h00 - 08h10 | Đồng chí Trần Văn Bình Ủy viên Trung ương Đảng, Phó Trưởng ban Tuyên giáo"
    assert "ten_rieng" not in problems("Đồng chí Trần Văn Bình là Ủy viên Trung ương Đảng, Phó Trưởng ban Tuyên giáo.", [quote])
    assert "ten_rieng" in problems("Đồng chí Trần Văn Minh là Phó Trưởng ban Tuyên giáo.", [quote])
    assert "khang_dinh_them" in problems("Buổi sáng có một chuyên đề duy nhất về đất đai.", ["Buổi sáng | Chuyên đề về đất đai"])
    assert "khang_dinh_them" in problems("Đời sống được cải thiện nhờ đầu tư hạ tầng.", ["Hạ tầng được đầu tư. Đời sống được cải thiện."])


def test_a_listed_point_keeps_its_own_number():
    from list_markers import split_marker

    assert split_marker("(2) Hoàn thiện thể chế") == ("(2) ", "Hoàn thiện thể chế")
    assert split_marker("Một là, rà soát kế hoạch") == ("Một là, ", "rà soát kế hoạch")
    assert split_marker("Hoàn thiện thể chế") == ("", "Hoàn thiện thể chế")


def test_a_sentence_that_only_repeats_the_question_says_nothing():
    from fact_check import repeats_question

    quote, question = ["08h45 | Chuyên đề xây dựng xã hội kỷ cương"], "Trong khung giờ 08h45 có những chuyên đề nào?"
    assert repeats_question("Trong khung giờ 08h45 có hai chuyên đề được trình bày.", quote, question)
    assert not repeats_question("Khung giờ 08h45 có chuyên đề về xã hội kỷ cương.", quote, question)
    assert not repeats_question("Có hai chuyên đề.", quote, "Khung giờ 08h45 có mấy chuyên đề?")
    assert not repeats_question("Đảng viên được dự họp.", ["Đảng viên được dự họp."], "Đảng viên có được dự họp không?")


def test_a_true_answer_about_another_subject_is_not_published():
    """The article asked about must be in the evidence, and the answer must share the question's subject.
    Điều khoản được hỏi phải có trong bằng chứng, và câu trả lời phải cùng chủ đề với câu hỏi."""
    sea = "Đặt ra yêu cầu mới về việc hoàn thiện thể chế quản trị biển."
    rule = "Điều 9: Đảng viên không kê khai tài sản gian dối theo quy định."
    about = lambda question, raw: answers_about(question, [(raw, "", [7])], *snapshot(raw))
    assert not about("Điều 9 của quy định mới yêu cầu đảng viên điều gì về tài sản?", sea)
    assert about("Điều 9 của quy định mới yêu cầu đảng viên điều gì về tài sản?", rule)
    assert not about("Điều 12 của quy định nói gì về tài sản của đảng viên?", rule)
    assert not about("Quy định mới yêu cầu đảng viên kê khai tài sản thế nào?", sea)
    assert about("Quản trị biển?", sea)


def test_the_topic_check_reads_only_the_cited_passages():
    """An article in an uncited candidate, or words only the model wrote, prove nothing about the topic.
    Điều khoản nằm ở ứng viên không được dẫn, hay từ chỉ do model viết, không chứng minh đúng chủ đề."""
    scope = {1: {"name": "chuyen_de.pdf"}}
    rows = {7: {"version": 1, "raw": "Đặt ra yêu cầu mới về việc hoàn thiện thể chế quản trị biển."},
            8: {"version": 1, "raw": "Điều 9: Đảng viên không kê khai tài sản gian dối theo quy định."}}
    question = "Điều 9 của quy định mới yêu cầu đảng viên điều gì về tài sản?"
    model_text = "Điều 9 yêu cầu đảng viên kê khai trung thực tài sản theo quy định mới."
    assert not answers_about(question, [(model_text, "", [7])], scope, rows)
    assert answers_about(question, [(model_text, "", [8])], scope, rows)
    echo = "Quy định mới yêu cầu đảng viên kê khai tài sản trung thực."
    assert not answers_about("Quy định mới yêu cầu đảng viên kê khai tài sản thế nào?", [(echo, "", [7])], scope, rows)


def test_a_named_document_or_name_absent_from_the_cited_passages_is_another_subject():
    """A question naming 99-NQ/TW is not answered by 36-NQ/TW; one naming Bộ Giáo dục và Đào tạo is not answered by a
    programme row whose folded words merely collide (Tuyên giáo, chỉ đạo, Trưởng ban).
    Câu hỏi nêu 99-NQ/TW không được trả lời bằng 36-NQ/TW; câu hỏi nêu Bộ Giáo dục và Đào tạo không được trả lời bằng
    dòng chương trình chỉ trùng từ đã bỏ dấu (Tuyên giáo, chỉ đạo, Trưởng ban)."""
    scope = {1: {"name": "chuyen_de.pdf"}}
    rows = {7: {"version": 1, "raw": "Sau 8 năm thực hiện Nghị quyết số 36-NQ/TW về phát triển bền vững kinh tế biển, "
                                     "thể chế, chính sách, pháp luật về biển tiếp tục được hoàn thiện."},
            8: {"version": 1, "raw": "Nghị quyết số 99-NQ/TW về phát triển hàng không vũ trụ quy định mục tiêu, "
                                     "chính sách và pháp luật về hàng không vũ trụ."},
            9: {"version": 1, "raw": "Phát biểu tiếp thu ý kiến chỉ đạo; THỰC HIỆN: Đồng chí Trịnh Văn Quyết, Trưởng ban "
                                     "Tuyên giáo và Dân vận Trung ương."},
            10: {"version": 1, "raw": "Bộ trưởng Bộ Giáo dục và Đào tạo trình bày báo cáo về đào tạo nhân lực."}}
    asked = "Nghị quyết số 99-NQ/TW về phát triển hàng không vũ trụ quy định những gì?"
    assert not answers_about(asked, [(rows[7]["raw"], "", [7])], scope, rows)
    assert answers_about(asked, [(rows[8]["raw"], "", [8])], scope, rows)
    who = "Ai là Bộ trưởng Bộ Giáo dục và Đào tạo?"
    assert not answers_about(who, [(rows[9]["raw"], "", [9])], scope, rows)
    assert answers_about(who, [(rows[10]["raw"], "", [10])], scope, rows)


@pytest.mark.parametrize("question", [
    # Case, tone marks and the question mark must not change which body is asked.
    # Viết hoa, dấu thanh và dấu hỏi không được làm đổi cơ quan được hỏi.
    "Ai là Bộ trưởng Bộ Giáo dục và Đào tạo?", "ai la bo truong bo giao duc va dao tao",
    "ai la bo truong bo giao duc va dao tao?", "ai là bộ trưởng bộ giáo dục và đào tạo?",
    "AI LÀ BỘ TRƯỞNG BỘ GIÁO DỤC VÀ ĐÀO TẠO?"])
@pytest.mark.parametrize("answer,source,expected", [
    # A shared title and a loose "đào tạo" do not confirm the asked body; a sibling body is another subject.
    # Chức danh chung và cụm "đào tạo" rời không xác nhận cơ quan được hỏi; cơ quan cùng loại khác là chuyện khác.
    ("Ông Nguyễn Văn An là Bộ trưởng Bộ Y tế, phụ trách đào tạo nhân lực.", None, False),
    ("Ong Nguyen Van An la Bo truong Bo Y te, phu trach dao tao nhan luc.", None, False),
    # Sharing the first two words ("Bộ Giao…") is not the same body.
    # Trùng hai chữ đầu ("Bộ Giao…") không phải cùng cơ quan.
    ("Ông Nguyễn Văn An là Bộ trưởng Bộ Giao thông vận tải.", None, False),
    ("ông nguyễn văn an là bộ trưởng bộ giao thông vận tải.", None, False),
    ("Ông Nguyễn Văn An là Bộ trưởng Bộ Giáo dục và Đào tạo.", None, True),
    ("Ong Nguyen Van An la Bo truong Bo Giao duc va Dao tao.", None, True),
    ("ông nguyễn văn an là bộ trưởng bộ giáo dục và đào tạo.", None, True),
    # Reworded: the sentence leaves the body out, the cited source names it.
    # Diễn đạt lại: câu không nhắc tên cơ quan, nguồn được dẫn có nêu.
    ("Ông An đứng đầu ngành giáo dục.", "Bộ trưởng Bộ Giáo dục và Đào tạo Nguyễn Văn An đứng đầu ngành giáo dục.", True),
])
def test_the_asked_body_is_told_from_its_siblings(question, answer, source, expected):
    """Bộ Y tế does not answer for Bộ Giáo dục và Đào tạo, with or without tone marks.
    Bộ Y tế không trả lời thay Bộ Giáo dục và Đào tạo, có dấu hay không dấu."""
    from query_plan import claim_relevant

    claim, rows = (answer, {}, [7]), {7: {"version": 1, "raw": source or answer}}
    assert answers_about(question, [claim], {1: {"name": "doc.pdf"}}, rows) is expected
    assert claim_relevant(question, claim, rows) is expected


@pytest.mark.parametrize("question,names", [
    ("Biển Đông được nhắc đến trong những nội dung nào?", {"bien dong"}),
    ("Mô hình tổ chức của Đảng trước đây và hiện nay khác nhau thế nào?", {"dang"}),
    ("Tại Điều 13, quy định mới bổ sung hành vi gì?", set()),
    ("Giấy phép hành nghề số QY230262 cấp cho ai?", {"qy230262"}),
    # Bodies are checked by their own full name, not as proper names.
    # Cơ quan được kiểm theo tên đầy đủ riêng, không coi là tên riêng.
    ("Ai là Bộ trưởng Bộ Giáo dục và Đào tạo?", set()),
    ("ai la bo truong bo giao duc va dao tao", set()),
    ("Văn phòng Chính phủ làm gì?", set()),
    ("Hội nghị bắt đầu và kết thúc lúc mấy giờ?", set()),
    ("Quy định thi hành Điều lệ Đảng gồm những chương nào?", {"dang gom"}),
])
def test_proper_names_take_runs_and_skip_linking_words(question, names):
    """A lone capital never swallows a linking word, articles are left to their own check.
    Chữ viết hoa đứng riêng không kéo theo từ nối; điều khoản để kiểm riêng."""
    from query_plan import _proper_names

    assert _proper_names(question) == names


@pytest.mark.parametrize("text,bodies", [
    ("Ai là Bộ trưởng Bộ Giáo dục và Đào tạo?", ["bo giao duc va dao tao"]),
    ("ai la bo truong bo giao duc va dao tao?", ["bo giao duc va dao tao"]),
    ("AI LÀ BỘ TRƯỞNG BỘ GIÁO DỤC VÀ ĐÀO TẠO?", ["bo giao duc va dao tao"]),
    # Words that only contain a body head are not bodies.
    # Từ ghép chỉ chứa chữ đầu của cơ quan không phải cơ quan.
    ("Quy định thi hành Điều lệ Đảng gồm những chương nào?", []),
    ("So sánh hai phương án", []),
    ("Cần đồng bộ theo kế hoạch", []),
    ("Hội nghị bắt đầu và kết thúc lúc mấy giờ?", []),
])
def test_body_names_are_full_and_ignore_case_and_punctuation(text, bodies):
    """The asked body is read whole, whatever its case or punctuation.
    Tên cơ quan được đọc trọn, bất kể viết hoa hay dấu câu."""
    from query_plan import _body_names

    assert _body_names(text)[0] == bodies


def test_two_asked_articles_one_answered_is_partial_and_a_wrong_article_is_dropped():
    """Điều 6 answered, Điều 9 reported missing; a sentence calling Điều 6's content Điều 9 is dropped.
    Điều 6 được trả lời, Điều 9 được báo thiếu; câu gán nội dung Điều 6 cho Điều 9 bị loại."""
    from query_plan import article_grounded, unnamed_articles

    scope = {1: {"name": "chuyen_de.pdf"}}
    rows = {7: {"version": 1, "raw": "Tại Điều 6: đảng viên không được mua chuộc người khiếu nại về tài sản."},
            8: {"version": 1, "raw": "Việc kê khai tài sản được thực hiện hằng năm."}}
    question = "Điều 6 và Điều 9 quy định thế nào về tài sản?"
    right = ("Điều 6 cấm mua chuộc người khiếu nại về tài sản.", {}, [7])
    assert answers_about(question, [right], scope, rows)
    assert unnamed_articles(question, [right], scope, rows) == ["9"]
    assert article_grounded(right, scope, rows)
    assert not article_grounded(("Điều 9 cấm mua chuộc người khiếu nại.", {}, [7]), scope, rows)
    # A passage that does not identify the article is no proof of it, even beside another sentence's Điều 6 source.
    # Đoạn không xác định điều khoản thì không chứng minh được, kể cả khi đứng cạnh nguồn Điều 6 của câu khác.
    nine = ("Điều 9 yêu cầu kê khai tài sản hằng năm.", {}, [8])
    assert not article_grounded(nine, scope, rows)
    assert unnamed_articles(question, [right, nine], scope, rows) == ["9"]
    # A continuation under a valid parent heading carries its article. / Đoạn nối dưới đề mục cha hợp lệ mang điều khoản đó.
    rows[8]["evidence"] = json.dumps({"section_path": ["Chương II", "Điều 9. Kê khai tài sản"]}, ensure_ascii=False)
    assert article_grounded(nine, scope, rows)
    # "Điều 6 và 9" names both articles. / "Điều 6 và 9" nêu cả hai điều.
    assert unnamed_articles("Điều 6 và 9 quy định thế nào về tài sản?", [right], scope, rows) == ["9"]
    assert not article_grounded(("Điều 6 và 9 cấm mua chuộc người khiếu nại.", {}, [7]), scope, rows)


def test_a_who_question_is_not_answered_by_the_topic_alone():
    """Ai trình bày needs a person in the answer. / Hỏi ai trình bày thì câu trả lời phải có người."""
    from query_plan import claim_relevant, field_types

    rows = {7: {"version": 1, "raw": "Chuyên đề về phát triển kinh tế biển xanh được giới thiệu tại hội nghị."}}
    for question in ("Ai trình bày chuyên đề về phát triển kinh tế biển xanh?", "Chuyên đề kinh tế biển xanh do ai trình bày?",
                     "ai trinh bay chuyen de kinh te bien xanh"):
        assert "person" in field_types(question)
        assert not claim_relevant(question, (rows[7]["raw"], {}, [7]), rows)
    named = "Chuyên đề kinh tế biển xanh do đồng chí Trần Văn Bình trình bày."
    assert claim_relevant("Ai trình bày chuyên đề về phát triển kinh tế biển xanh?", (named, {}, [7]),
                          {7: {"version": 1, "raw": named}})


TOPICS = ("Luật Đất đai", "đổi mới mô hình phát triển Việt Nam", "bảo vệ môi trường do Bộ quản lý",
          "phát triển ba vùng kinh tế", "chuyển đổi số của Bộ Công an")


@pytest.mark.parametrize("topic", TOPICS)
def test_a_name_inside_the_asked_topic_does_not_answer_who(topic):
    """Capitals, "ba" or "Bộ" that only repeat the topic are not a presenter; a real name or title is.
    Chữ hoa, "ba" hay "Bộ" chỉ lặp chủ đề không phải người trình bày; tên thật hoặc chức danh thì đúng."""
    from query_plan import claim_relevant, unanswered_parts

    question = "Ai trình bày chuyên đề về " + topic + "?"
    bare = "Chuyên đề về " + topic + " được giới thiệu tại hội nghị."
    assert not claim_relevant(question, (bare, {}, [7]), {7: {"version": 1, "raw": bare}})
    assert unanswered_parts((question,), {question: {7}}, [(bare, [7])]) == [question]
    for who in ("đồng chí Phạm Gia Túc", "Bộ trưởng Bộ Công an", "ông Nguyễn Văn An", "Nguyễn Thị Bình"):
        named = "Chuyên đề về " + topic + " do " + who + " trình bày."
        assert claim_relevant(question, (named, {}, [7]), {7: {"version": 1, "raw": named}}), who
        assert unanswered_parts((question,), {question: {7}}, [(named, [7])]) == [], who


@pytest.mark.parametrize("topic", ("Luật Đất đai", "chuyển đổi số của Bộ Công an"))
def test_a_body_question_needs_a_body_and_a_person_question_needs_a_person(topic):
    """Cơ quan nào needs a named body, not a person; Ai needs a person, not a body.
    Hỏi cơ quan nào cần tên cơ quan, không phải người; hỏi ai cần người, không phải cơ quan."""
    from query_plan import field_covered

    body_question = "Cơ quan nào chủ trì chuyên đề về " + topic + "?"
    person_question = "Ai chủ trì chuyên đề về " + topic + "?"
    assert not field_covered("person", "Chuyên đề về " + topic + " được giới thiệu tại hội nghị.", body_question)
    for body in ("Bộ Tài nguyên và Môi trường", "Ủy ban nhân dân tỉnh", "Văn phòng Chính phủ"):
        text = body + " chủ trì chuyên đề về " + topic + "."
        assert field_covered("person", text, body_question), body
        assert not field_covered("person", text, person_question), body
    person = "Ông Nguyễn Văn An chủ trì chuyên đề về " + topic + "."
    assert not field_covered("person", person, body_question)
    assert field_covered("person", person, person_question)


def _relevant(question, answer):
    from query_plan import claim_relevant

    return claim_relevant(question, (answer, {}, [7]), {7: {"version": 1, "raw": answer}})


@pytest.mark.parametrize("question,answer,expected", [
    # A body question is not answered by a person, and "tổ chức nào" is a body question.
    # Hỏi cơ quan không được trả lời bằng người, và "tổ chức nào" là câu hỏi cơ quan.
    ("Tổ chức nào chủ trì hội nghị?", "Nguyễn Văn An chủ trì hội nghị.", False),
    ("Tổ chức nào chủ trì hội nghị?", "Ban Bí thư chủ trì hội nghị.", True),
    # "Đồng chí" with no name, or an office inside a body's name, names no person.
    # "Đồng chí" không kèm tên, hay chức danh nằm trong tên cơ quan, không nêu người nào.
    ("Ai trình bày chuyên đề môi trường?", "Chuyên đề môi trường do đồng chí trình bày.", False),
    ("Ai trình bày chuyên đề môi trường?", "Chuyên đề môi trường do Ban Bí thư trình bày.", False),
    ("Ai trình bày chuyên đề môi trường?", "Chuyên đề môi trường được trình bày tại Hà Nội.", False),
    ("Ai trình bày chuyên đề môi trường?", "Chuyên đề môi trường do ba Bộ phối hợp trình bày.", False),
    # A real name, also one whose surname is a place word, or an office held by one person does.
    # Tên thật, kể cả họ trùng địa danh, hoặc chức danh của một người thì có nêu người.
    ("Ai trình bày chuyên đề môi trường?", "Hà Văn Nam trình bày chuyên đề môi trường.", True),
    ("Ai trình bày chuyên đề môi trường?", "Chuyên đề môi trường do đồng chí Hà Văn Nam trình bày.", True),
    ("Ai trình bày chuyên đề môi trường?", "Đồng chí Bí thư Tỉnh ủy trình bày chuyên đề môi trường.", True),
    ("Ai trình bày chuyên đề môi trường?", "Chuyên đề môi trường do bà Lan trình bày.", True),
    # Abbreviated bodies and places (UBND, TP) or a run after a place noun are not persons; a surname that can
    # also open a body's name (Ngân, Văn, Trung) is a person unless it forms a body noun (Ngân hàng).
    # Cơ quan, địa danh viết tắt (UBND, TP) hay cụm sau danh từ địa danh không phải người; họ trùng từ mở tên cơ quan
    # (Ngân, Văn, Trung) là người, trừ khi thành danh từ cơ quan (Ngân hàng).
    ("Ai chủ trì hội nghị?", "UBND TP Hà Nội chủ trì hội nghị.", False),
    ("Ai chủ trì hội nghị?", "TP Hồ Chí Minh chủ trì hội nghị.", False),
    ("Ai chủ trì hội nghị?", "Ủy ban nhân dân thành phố Hồ Chí Minh chủ trì hội nghị.", False),
    ("Ai chủ trì hội nghị?", "Ngân hàng Nhà nước Việt Nam chủ trì hội nghị.", False),
    ("Ai chủ trì hội nghị?", "Ngân Thị Hoa chủ trì hội nghị.", True),
    ("Ai chủ trì hội nghị?", "Văn Thị Lan chủ trì hội nghị.", True),
    ("Ai chủ trì hội nghị?", "Chủ tịch UBND tỉnh chủ trì hội nghị.", True),
    ("Ai chủ trì hội nghị?", "Đồng chí Nguyễn Văn Nên, Bí thư Thành ủy TP Hồ Chí Minh chủ trì hội nghị.", True),
    ("Cơ quan nào chủ trì hội nghị?", "UBND TP Hà Nội chủ trì hội nghị.", True),
    ("Cơ quan nào chủ trì hội nghị?", "Ngân hàng Nhà nước Việt Nam chủ trì hội nghị.", True),
    ("Cơ quan nào chủ trì hội nghị?", "Ngân Thị Hoa chủ trì hội nghị.", False),
    # Signature blocks write names and bodies in capitals: a capitalised syllable is a word, not an abbreviation.
    # Khối ký viết hoa toàn bộ tên người và cơ quan: âm tiết viết hoa là chữ thường, không phải chữ viết tắt.
    ("Ai chủ trì hội nghị?", "NGUYỄN VĂN AN chủ trì hội nghị.", True),
    ("Ai chủ trì hội nghị?", "Thượng tướng LÊ QUỐC HÙNG chủ trì hội nghị.", True),
    ("Ai chủ trì hội nghị?", "ỦY BAN NHÂN DÂN TỈNH chủ trì hội nghị.", False),
    ("Ai chủ trì hội nghị?", "VĂN PHÒNG CHÍNH PHỦ chủ trì hội nghị.", False),
    ("Ai chủ trì hội nghị?", "UBND TP HCM chủ trì hội nghị.", False),
    ("Cơ quan nào chủ trì hội nghị?", "NGUYỄN VĂN AN chủ trì hội nghị.", False),
    ("Cơ quan nào chủ trì hội nghị?", "BỘ CÔNG AN chủ trì hội nghị.", True),
    ("Cơ quan nào chủ trì hội nghị?", "UBND TP HCM chủ trì hội nghị.", True),
    ("Cơ quan nào chủ trì hội nghị?", "HĐND tỉnh chủ trì hội nghị.", True),
])
def test_who_and_which_body_controls(question, answer, expected):
    """Paired controls for the person/body field. / Cặp đối chứng cho trường người/cơ quan."""
    assert _relevant(question, answer) is expected
