"""Each asked object of a "who does what" question needs a named person in the asked role (TQ44 and its kin).
Mỗi đối tượng được hỏi trong câu "ai làm gì" cần một người được nêu tên đúng vai trò được hỏi (TQ44 và ca tương tự)."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Luong2_Truy_Van"))

from claim_verification import with_owners  # noqa: E402
from missing_retry import cell_owners, second_look  # noqa: E402
from query_plan import claim_relevant, unanswered_parts  # noqa: E402
from role_binding import missing_asks, role_asks, unbound, wrong_role  # noqa: E402

TQ44 = "Ai trình bày hai chuyên đề đổi mới mô hình phát triển và quốc gia biển mạnh?"
# The answer M0 measured on db72739b: true sentences, the second about directing, not presenting.
# Câu trả lời M0 đo trên db72739b: các câu đều đúng, nhưng câu sau nói về chỉ đạo, không phải trình bày.
WRONG = ('Đồng chí Nguyễn Thanh Nghị đã trình bày chuyên đề "Nghị quyết về đổi mới mô hình phát triển Việt Nam", trong '
         'khi đồng chí Tổng Bí thư, Chủ tịch nước Tô Lâm đã chỉ đạo triển khai các nội dung quan trọng với tư duy đột '
         'phá về phát triển quốc gia biển mạnh.')
FIRST = "Đồng chí Nguyễn Thanh Nghị trình bày chuyên đề Nghị quyết về đổi mới mô hình phát triển Việt Nam."
SECOND = "Chuyên đề xây dựng Việt Nam trở thành quốc gia biển mạnh cũng do đồng chí Nguyễn Thanh Nghị trình bày."
BOTH = "Đồng chí Nguyễn Thanh Nghị trình bày cả hai chuyên đề."
ROWS = {
    736: {"version": 10, "page": 1, "raw": "08h10 - 08h45 (35 phút) | Chuyên đề “Nghị quyết về đổi mới mô hình phát "
          "triển Việt Nam” | Đồng chí Nguyễn Thanh Nghị Ủy viên Bộ Chính trị, Bí thư Trung ương Đảng"},
    737: {"version": 10, "page": 1, "raw": "Chuyên đề “Nghị quyết về xây dựng và phát triển Việt Nam trở thành quốc "
          "gia biển mạnh”"},
    176: {"version": 2, "page": 2, "raw": "Đồng chí Tổng Bí thư, Chủ tịch nước Tô Lâm đã chỉ đạo triển khai các nội "
          "dung quan trọng với những tư duy đột phá về phát triển quốc gia biển mạnh:"},
}


def test_plural_objects_are_asked_one_by_one():
    roles, objects = role_asks(TQ44)
    assert "trinh bay" in roles and [wording for _, wording in objects] == [
        "chuyên đề đổi mới mô hình phát triển", "quốc gia biển mạnh"]
    # A repeated head noun splits too, also with the object before "do ai". / Lặp danh từ đầu cũng tách, kể cả "do ai".
    assert len(role_asks("Phiên họp buổi sáng và phiên họp buổi chiều do ai chủ trì?")[1]) == 2
    # "và" inside one topic is no list. / "và" trong một chủ đề không phải danh sách.
    assert len(role_asks("Ai trình bày chuyên đề xây dựng và phát triển Việt Nam?")[1]) == 1
    assert role_asks("Hội nghị diễn ra ở đâu?") is None
    # Another ask joined by "và" is no object. / Vế hỏi khác nối bằng "và" không phải đối tượng.
    for question, wording in (
            ("Chuyên đề về đất đai do ai trình bày và người đó giữ chức vụ gì?", "Chuyên đề về đất đai"),
            ("Ai trình bày chuyên đề về đất đai và vào khung giờ nào?", "chuyên đề về đất đai"),
            ("Chuyên đề về đất đai được trình bày lúc nào và do ai trình bày?", "Chuyên đề về đất đai")):
        assert [found for _, found in role_asks(question)[1]] == [wording]


def test_another_role_for_an_asked_object_is_no_answer():
    assert wrong_role(TQ44, WRONG)
    assert wrong_role("Ai chủ trì phiên họp buổi chiều?",
                      "Đồng chí Trần Văn Bình phát biểu khai mạc phiên họp buổi chiều.")
    for right in (FIRST, SECOND, BOTH, FIRST + " " + SECOND):
        assert not wrong_role(TQ44, right)
    # A role the question itself names is no other role. / Vai trò chính câu hỏi nêu không phải vai trò khác.
    assert not wrong_role("Ai phát biểu chỉ đạo Hội nghị?", "Đồng chí Trần Văn Bình chỉ đạo Hội nghị.")


def test_every_object_needs_its_own_presenter():
    assert unbound(TQ44, [WRONG]) == ["Ai trình bày quốc gia biển mạnh?"]
    assert unbound(TQ44, [FIRST]) == ["Ai trình bày quốc gia biển mạnh?"]
    assert unbound(TQ44, [FIRST, SECOND]) == [] and unbound(TQ44, [BOTH]) == []
    # A clause without a named person ties nobody. / Vế không nêu tên người không gắn ai.
    assert unbound(TQ44, [FIRST, "Chuyên đề quốc gia biển mạnh cũng được trình bày tại hội nghị."]) != []
    # One-object questions keep their usual checks. / Câu hỏi một đối tượng giữ cách kiểm cũ.
    assert unbound("Ai trình bày chuyên đề quốc gia biển mạnh?", ["Không liên quan."]) == []


def test_tq44_wrong_sentence_is_rejected_and_the_part_stays_open():
    claim = (WRONG + " [736][176]", {}, [736, 176])
    assert not claim_relevant(TQ44, claim, ROWS)
    assert unanswered_parts([TQ44], {TQ44: {736: 1, 737: 1}}, [(FIRST, [736])]) == [TQ44]
    assert unanswered_parts([TQ44], {TQ44: {736: 1, 737: 1}}, [(FIRST, [736]), (SECOND, [737, 736])]) == []


CONTEXT = [{"trang": 1, "đoạn": [
    {"id": 736, "text": ROWS[736]["raw"]},
    {"id": 737, "text": ROWS[737]["raw"], "row_links": [{"id": 736, "text": "THỰC HIỆN: Đồng chí Nguyễn Thanh Nghị"}]},
    {"id": 176, "text": ROWS[176]["raw"]}]}]


def test_a_merged_cell_row_cites_the_row_holding_the_cell():
    owners = cell_owners(CONTEXT)
    assert owners == {737: [736]}
    line = json.dumps({"text": SECOND, "sources": [{"id": 737, "quote": ROWS[737]["raw"]}]}, ensure_ascii=False)
    sources = json.loads(with_owners([line], owners, ROWS)[0])["sources"]
    assert [ref["id"] for ref in sources] == [737, 736] and sources[1]["quote"] == ROWS[736]["raw"]


def test_a_merged_cell_never_crosses_version_page_or_prompt():
    line = json.dumps({"text": SECOND, "sources": [{"id": 737, "quote": "x"}]}, ensure_ascii=False)
    for rows in ({**ROWS, 736: dict(ROWS[736], version=9)}, {**ROWS, 736: dict(ROWS[736], page=2)},
                 {k: v for k, v in ROWS.items() if k != 736}):
        assert with_owners([line], {737: [736]}, rows) == [line]
    # A link to a row outside the prompt is no owner. / Liên kết tới hàng ngoài prompt không phải chủ ô.
    outside = [{"đoạn": [dict(CONTEXT[0]["đoạn"][1], row_links=[{"id": 999, "text": "..."}])]}]
    assert cell_owners(outside) == {}


def test_an_open_object_is_retried_without_any_missing_mark():
    asked = []

    def ask(still, narrow, ids):
        asked.append(ids)
        return [SECOND + " [737][736]"]

    def check(texts, ids):
        return texts, [(SECOND, {}, [737, 736])], set(ids), ({}, {})
    lines, claims, _, _ = second_look([FIRST + " [736]"], [(FIRST, {}, [736])], {736, 737, 176}, ({}, {}),
                                      parts=[TQ44], evidence={TQ44: {736: 1, 737: 1, 176: 1}}, context=CONTEXT,
                                      ask=ask, check=check, still_open=unanswered_parts)
    assert asked and 737 in asked[0] and 736 in asked[0]
    assert [claim[0] for claim in claims] == [FIRST, SECOND]


def test_a_wrong_role_line_costs_no_meaning_check(monkeypatch):
    """The wrong line never reaches the source check that would ask the model. / Dòng sai vai trò không tới bước gọi model."""
    import claim_verification as cv
    from types import SimpleNamespace

    seen = []

    def prose(line, *args, **kwargs):
        seen.append(cv.said(line))
        return (cv.said(line), {}, [736])
    monkeypatch.setattr(cv, "rebased", lambda kho, lines, allowed: (lines, set()))
    monkeypatch.setattr(cv, "citation_snapshot", lambda kho, ids: ({}, ROWS))
    monkeypatch.setattr(cv, "verified_prose", prose)
    monkeypatch.setattr(cv, "anchored", lambda q, claims, *rest: claims)
    monkeypatch.setattr(cv, "answers_about", lambda *rest, **named: True)
    lines = [json.dumps({"text": text, "sources": [{"id": 736, "quote": "x"}]}, ensure_ascii=False) for text in (WRONG, FIRST)]
    _, claims, _, _ = cv.verify_lines(None, lines, [736], {736}, a=SimpleNamespace(image=None), q=TQ44, mode="search",
                                      overview=False, purpose_ids=[], parts=[TQ44], kinds=())
    assert seen == [FIRST] and claims[0] is None and claims[1][0] == FIRST


def test_a_role_outside_the_list_is_read_from_the_question():
    speech = "Ai đọc diễn văn khai mạc và diễn văn bế mạc?"
    assert [wording for _, wording in role_asks(speech)[1]] == ["diễn văn khai mạc", "diễn văn bế mạc"]
    assert unbound(speech, ["Đồng chí Lê Văn Hải đọc diễn văn khai mạc."]) == ["Ai đọc diễn văn bế mạc?"]
    assert unbound(speech, ["Đồng chí Lê Văn Hải đọc diễn văn khai mạc và diễn văn bế mạc."]) == []
    # An unlisted role is never sure to differ, so nothing is dropped early; the post-check still sees the open part.
    # Vai trò ngoài danh sách không chắc là khác, nên không loại sớm; hậu kiểm vẫn thấy vế còn mở.
    assert not wrong_role(speech, "Đồng chí Lê Văn Hải chủ trì phiên khai mạc.")
    assert unbound(speech, ["Đồng chí Lê Văn Hải chủ trì phiên khai mạc."]) == [
        "Ai đọc diễn văn khai mạc?", "Ai đọc diễn văn bế mạc?"]
    assert not wrong_role("Ai dẫn chương trình hội nghị?", "Đồng chí Lê Văn Hải dẫn chương trình hội nghị.")
    # Who someone is, who holds a right, or the letters AI ask no role. / Hỏi danh tính, quyền, hay chữ AI không hỏi vai trò.
    for question in ("Ai là Giám đốc Sở Y tế?", "Ai có thẩm quyền ký quyết định xử phạt?", "Ứng dụng AI trong y tế là gì?"):
        assert role_asks(question) is None


def test_the_acronym_ai_asks_no_role():
    # Capitals or a technology word before it make "AI" the acronym. / Viết hoa hay từ công nghệ đứng trước biến "AI" thành viết tắt.
    for question in ("AI hỗ trợ phân tích dữ liệu ra sao?",
                     "Ứng dụng AI phát hiện bất thường và cảnh báo rủi ro như thế nào?",
                     "ứng dụng ai phát hiện bất thường và cảnh báo rủi ro như thế nào?",
                     "Hệ thống AI tổng hợp báo cáo tuần ra sao?",
                     "ai hỗ trợ phân tích dữ liệu ra sao?"):
        assert role_asks(question) is None, question
    # Counterexamples: the ask word "ai", also beside the acronym or in a capitalised question.
    # Phản ví dụ: từ hỏi "ai", cả khi đứng cạnh chữ viết tắt hoặc trong câu viết hoa toàn bộ.
    for question, role in (("Ai trình bày chuyên đề về AI?", "trinh bay"),
                           ("Ai phát hiện bất thường trong số liệu quý III?", "phat"),
                           ("AI TRÌNH BÀY CHUYÊN ĐỀ CHUYỂN ĐỔI SỐ?", "trinh bay"),
                           ("Tại hội nghị, ai chủ trì phiên thảo luận?", "chu tri")):
        assert role_asks(question)[0][0] == role, question
    assert wrong_role("Ai trình bày chuyên đề về AI?", "Đồng chí Lê Văn Hải chỉ đạo triển khai chuyên đề về AI.")


def test_voice_words_before_the_role_are_not_the_role():
    for question in ("Ai được giao chủ trì phiên họp?", "Ai được phân công chủ trì phiên họp?",
                     "Ai sẽ chủ trì phiên họp?", "Người nào đã được giao chủ trì phiên họp?",
                     "Phiên họp do ai được giao chủ trì?"):
        assert role_asks(question)[0][0] == "chu tri", question
        assert wrong_role(question, "Đồng chí Lê Văn Hải được giao phát biểu tại phiên họp.")
        assert not wrong_role(question, "Đồng chí Lê Văn Hải được giao chủ trì phiên họp.")
    assert role_asks("Ai được khen thưởng trong đợt thi đua?")[0] == ("khen",)


def test_an_unlisted_role_drops_nothing_early():
    for question, text in (("Ai chịu trách nhiệm tổ chức hội nghị?",
                            "Đồng chí Nguyễn Văn An được giao chủ trì tổ chức hội nghị."),
                           ("Ai đảm nhiệm công tác hậu cần của hội nghị?",
                            "Đồng chí Nguyễn Văn An phụ trách công tác hậu cần của hội nghị."),
                           ("Ai dẫn chương trình hội nghị?", "Đồng chí Nguyễn Văn An chủ trì hội nghị.")):
        assert not wrong_role(question, text), question
    # Not dropped early is not answered: the post-check keeps both parts open.
    # Không loại sớm không có nghĩa là đã trả lời: hậu kiểm vẫn để mở cả hai vế.
    question = "Ai chịu trách nhiệm hội nghị sơ kết và hội nghị tổng kết?"
    assert unbound(question, ["Đồng chí Nguyễn Văn An chủ trì hội nghị sơ kết."]) == [
        "Ai chịu trách nhiệm hội nghị sơ kết?", "Ai chịu trách nhiệm hội nghị tổng kết?"]


def test_a_role_word_inside_an_object_stays_in_the_object():
    # "kết" of "sơ kết" and "kỳ" of "kỳ họp" are no role. / "kết" của "sơ kết", "kỳ" của "kỳ họp" không phải vai trò.
    question = "Ai chủ trì hội nghị sơ kết và hội nghị tổng kết?"
    assert [wording for _, wording in role_asks(question)[1]] == ["hội nghị sơ kết", "hội nghị tổng kết"]
    assert unbound(question, ["Đồng chí Nguyễn Văn An chủ trì hội nghị sơ kết."]) == ["Ai chủ trì hội nghị tổng kết?"]
    question = "Ai ký biên bản kỳ họp thứ nhất và biên bản kỳ họp thứ hai?"
    assert [wording for _, wording in role_asks(question)[1]] == ["biên bản kỳ họp thứ nhất", "biên bản kỳ họp thứ hai"]


SPEECH = "Ai đọc diễn văn khai mạc và diễn văn bế mạc?"
OPEN_BOTH = ["Ai đọc diễn văn khai mạc?", "Ai đọc diễn văn bế mạc?"]


def still_open(question, text):
    # The post-check and the missing note on one verified claim. / Hậu kiểm và lời báo thiếu trên một ý đã xác minh.
    return unanswered_parts([question], {question: {1: 1}}, [(text, [1])]), missing_asks([question], [text], False)


def test_another_role_answers_no_part_of_an_unlisted_role():
    for text in ("Đồng chí Lê Văn Hải chủ trì phiên khai mạc và phiên bế mạc.",
                 "Đồng chí Lê Văn Hải chủ trì cả hai phiên.",
                 "Đồng chí Lê Văn Hải chủ trì phiên khai mạc, còn đồng chí Trần Văn Bình điều hành phiên bế mạc."):
        assert not wrong_role(SPEECH, text)
        assert still_open(SPEECH, text) == ([SPEECH], OPEN_BOTH), text
    for question, text, asks in (
            ("Ai chịu trách nhiệm hội nghị sơ kết và hội nghị tổng kết?", "Đồng chí Nguyễn Văn An chủ trì cả hai hội nghị.",
             ["Ai chịu trách nhiệm hội nghị sơ kết?", "Ai chịu trách nhiệm hội nghị tổng kết?"]),
            ("Ai dẫn chương trình phiên sáng và phiên chiều?", "Đồng chí Nguyễn Văn An phát biểu tại phiên sáng và phiên chiều.",
             ["Ai dẫn chương trình phiên sáng?", "Ai dẫn chương trình phiên chiều?"])):
        assert still_open(question, text) == ([question], asks), question


def test_one_part_right_and_one_wrong_leaves_only_the_wrong_one_open():
    text = "Đồng chí Lê Văn Hải đọc diễn văn khai mạc, còn đồng chí Trần Văn Bình chủ trì phiên bế mạc."
    assert still_open(SPEECH, text) == ([SPEECH], ["Ai đọc diễn văn bế mạc?"])
    question = "Ai chịu trách nhiệm hội nghị sơ kết và hội nghị tổng kết?"
    text = "Đồng chí Nguyễn Văn An chịu trách nhiệm hội nghị sơ kết, còn đồng chí Trần Văn Bình chủ trì hội nghị tổng kết."
    assert still_open(question, text) == ([question], ["Ai chịu trách nhiệm hội nghị tổng kết?"])


def test_the_asked_role_or_a_grounded_wording_answers_every_part():
    for question, text in (
            (SPEECH, "Đồng chí Lê Văn Hải đọc diễn văn khai mạc và diễn văn bế mạc."),
            (SPEECH, "Đồng chí Lê Văn Hải đọc cả hai diễn văn."),
            (SPEECH, "Đồng chí Lê Văn Hải đọc diễn văn khai mạc, còn đồng chí Trần Văn Bình đọc diễn văn bế mạc."),
            # A dictionary wording of the same duty. / Cách nói cùng nhiệm vụ theo từ điển.
            ("Ai chịu trách nhiệm hội nghị sơ kết và hội nghị tổng kết?",
             "Đồng chí Nguyễn Văn An phụ trách hội nghị sơ kết, còn đồng chí Trần Văn Bình đảm nhiệm hội nghị tổng kết."),
            ("Hội nghị sơ kết và hội nghị tổng kết do ai chịu trách nhiệm?",
             "Đồng chí Nguyễn Văn An đảm nhận cả hai hội nghị.")):
        assert still_open(question, text) == ([], []), (question, text)


def test_one_object_answered_by_another_role_stays_open():
    for question, wrong, right in (
            ("Ai đọc diễn văn khai mạc?", "Đồng chí Lê Văn Hải chủ trì phiên khai mạc.",
             "Đồng chí Lê Văn Hải đọc diễn văn khai mạc."),
            ("Ai chịu trách nhiệm tổ chức hội nghị?", "Đồng chí Nguyễn Văn An được giao chủ trì tổ chức hội nghị.",
             "Đồng chí Nguyễn Văn An phụ trách tổ chức hội nghị.")):
        assert not wrong_role(question, wrong)
        assert still_open(question, wrong)[0] == [question] and still_open(question, wrong)[1]
        assert still_open(question, right) == ([], [])
    # A one-part question with no role in the answer keeps its usual checks. / Không nêu vai trò thì giữ cách kiểm cũ.
    assert unbound("Ai đọc diễn văn khai mạc?", ["Diễn văn khai mạc dài 20 phút."]) == []


HAI = "Đồng chí Lê Văn Hải "


def test_each_role_verb_holds_only_its_own_objects():
    # One subject, two roles: each object goes to the verb whose span holds it.
    # Một chủ thể, hai vai trò: mỗi đối tượng thuộc động từ có đoạn chứa nó.
    for text, asks in (("đọc diễn văn khai mạc và chủ trì phiên bế mạc.", ["Ai đọc diễn văn bế mạc?"]),
                       ("chủ trì phiên khai mạc và đọc diễn văn bế mạc.", ["Ai đọc diễn văn khai mạc?"]),
                       ("chủ trì phiên khai mạc, sau đó đọc diễn văn bế mạc.", ["Ai đọc diễn văn khai mạc?"]),
                       ("đọc diễn văn khai mạc và diễn văn bế mạc rồi chủ trì phiên thảo luận.", [])):
        assert still_open(SPEECH, HAI + text) == ([SPEECH] if asks else [], asks), text
    # A listed role works the same. / Vai trò trong danh sách cũng vậy.
    question = "Ai chủ trì phiên họp buổi sáng và phiên họp buổi chiều?"
    assert still_open(question, HAI + "chủ trì phiên họp buổi sáng và phát biểu tại phiên họp buổi chiều.") == (
        [question], ["Ai chủ trì phiên họp buổi chiều?"])
    assert still_open(question, HAI + "phát biểu khai mạc và chủ trì phiên họp buổi sáng, phiên họp buổi chiều.") == (
        [], [])


def test_a_denied_role_answers_nothing():
    for text in ("không đọc cả hai diễn văn.", "không đọc diễn văn khai mạc và diễn văn bế mạc.",
                 "chưa từng đọc diễn văn khai mạc và diễn văn bế mạc."):
        assert still_open(SPEECH, HAI + text) == ([SPEECH], OPEN_BOTH), text
    assert still_open(SPEECH, HAI + "đọc diễn văn khai mạc nhưng không đọc diễn văn bế mạc.") == (
        [SPEECH], ["Ai đọc diễn văn bế mạc?"])
    assert still_open("Ai đọc diễn văn khai mạc?", HAI + "không đọc diễn văn khai mạc.")[0] == ["Ai đọc diễn văn khai mạc?"]
    # A denial of another role keeps the asked one. / Chối vai trò khác không ảnh hưởng vai trò được hỏi.
    assert still_open(SPEECH, HAI + "không chủ trì phiên họp mà đọc diễn văn khai mạc và diễn văn bế mạc.") == ([], [])


def test_not_only_but_also_adds_a_role():
    for text in ("không chỉ đọc diễn văn khai mạc mà còn đọc diễn văn bế mạc.",
                 "không những đọc diễn văn khai mạc mà còn đọc diễn văn bế mạc."):
        assert still_open(SPEECH, HAI + text) == ([], []), text
    assert still_open(SPEECH, HAI + "không chỉ đọc diễn văn khai mạc mà còn chủ trì phiên bế mạc.") == (
        [SPEECH], ["Ai đọc diễn văn bế mạc?"])


def test_a_verb_led_clause_keeps_the_subject_before_it():
    for text in ("đọc diễn văn khai mạc, đồng thời đọc diễn văn bế mạc.",
                 "đọc diễn văn khai mạc nhưng cũng đọc diễn văn bế mạc."):
        assert still_open(SPEECH, HAI + text) == ([], []), text
    # A clause with its own (or no) person keeps none. / Vế có người riêng hoặc không có ai thì không mang chủ thể.
    for text in ("đọc diễn văn khai mạc nhưng chưa ai đọc diễn văn bế mạc.",
                 "đọc diễn văn khai mạc, còn diễn văn bế mạc được đọc sau đó."):
        assert still_open(SPEECH, HAI + text) == ([SPEECH], ["Ai đọc diễn văn bế mạc?"]), text


def test_the_other_role_part_is_retried_and_then_closed():
    first = HAI + "đọc diễn văn khai mạc và chủ trì phiên bế mạc."
    second = "Đồng chí Trần Văn Bình đọc diễn văn bế mạc."
    context = [{"trang": 1, "đoạn": [{"id": 1, "text": first}, {"id": 2, "text": second}]}]
    asked = []

    def ask(still, narrow, ids):
        asked.append(still)
        return [second + " [2]"]

    def check(texts, ids):
        return texts, [(second, {}, [2])], set(ids), ({}, {})
    _, claims, _, _ = second_look([first + " [1]"], [(first, {}, [1])], {1, 2}, ({}, {}), parts=[SPEECH],
                                  evidence={SPEECH: {1: 1, 2: 1}}, context=context, ask=ask, check=check,
                                  still_open=unanswered_parts)
    assert asked and [claim[0] for claim in claims] == [first, second]
    told = [claim[0] for claim in claims]
    assert unanswered_parts([SPEECH], {SPEECH: {1: 1, 2: 1}}, [(text, [1, 2]) for text in told]) == []
    assert missing_asks([SPEECH], told, False) == []
