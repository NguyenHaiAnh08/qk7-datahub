"""A doubted rewording is published only with a verdict; without one the verbatim quote stands.
Câu diễn đạt lại còn nghi chỉ được phát khi đã có kết luận; không có kết luận thì giữ nguyên văn."""
import contextlib
import json
import sys
import types
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Luong2_Truy_Van"))

import claim_verification  # noqa: E402
import meaning_check  # noqa: E402
from fact_check import borrowed, problems, reordered  # noqa: E402
from query_helpers import verified_prose  # noqa: E402

# A word only the question holds ("thí điểm") is put into a claim the passage never makes.
# Từ chỉ câu hỏi có ("thí điểm") được đưa vào khẳng định mà đoạn nguồn không nói.
QUESTION = "Quy định thí điểm những nội dung gì và có bao nhiêu chương?"
RAW = "Quy định lần này được chia thành 08 chương theo 07 nhóm nội dung bám sát Điều lệ Đảng."
BORROWED = "Quy định thí điểm 08 chương theo 07 nhóm nội dung bám sát Điều lệ Đảng."
# Every word is in the source, yet the two bodies trade places; the question asks the time, so no role gate sees it.
# Mọi từ đều có trong nguồn nhưng hai cơ quan đổi vai; câu hỏi hỏi thời điểm nên không cổng vai trò nào thấy.
SWAP_RAW = "Sở Tài chính gửi báo cáo tổng hợp cho Văn phòng Ủy ban trước khi họp."
SWAPPED = "Văn phòng Ủy ban gửi báo cáo tổng hợp cho Sở Tài chính trước khi họp."
SWAP_QUESTION = "Báo cáo tổng hợp được gửi khi nào?"


def snapshot(raw):
    """One authorised chunk. / Một đoạn được phép đọc."""
    return {1: {"name": "test.pdf", "doc": "test"}}, {7: {"version": 1, "page": 1, "raw": raw}}


def claim(text, raw):
    """A model claim line citing the whole chunk. / Dòng ý của model dẫn trọn đoạn."""
    return json.dumps({"text": text, "sources": [{"id": 7, "quote": raw}]}, ensure_ascii=False)


def checked(text, raw, question, editor=None):
    """verify_lines on one claim with the given editor: (lines, claims). / Chạy verify_lines cho một ý: (dòng, ý)."""
    class Kho:
        """Minimal store. / Kho tối giản."""
        db = types.SimpleNamespace(execute=lambda *a: [])
        snapshot = staticmethod(lambda ids: snapshot(raw))
    lines, claims, _, _ = claim_verification.verify_lines(
        Kho(), [claim(text, raw)], [7], {7}, a=types.SimpleNamespace(image=None), q=question, mode="search", overview=False,
        purpose_ids=[], parts=(question,), kinds=("detail",), editor=editor)
    return lines, claims


def verify(text, raw, question, editor):
    """The published text of one claim, or None. / Văn bản được phát của một ý, hoặc None."""
    claims = checked(text, raw, question, editor)[1]
    return claims[0][0] if claims[0] else None


def judging(judge):
    """An editor whose judge is `judge` and who writes nothing new. / Editor xét bằng `judge`, không viết câu mới."""
    return types.SimpleNamespace(judge=judge, reword=lambda q, quotes, brief=False: {})


def failing_editor(monkeypatch, error):
    """A real Editor whose model service raises `error` on every request. / Editor thật mà dịch vụ model luôn lỗi."""
    from model_services import llama_runtime

    def post(*args, **kwargs):
        raise error

    @contextlib.contextmanager
    def service(*args, **kwargs):
        yield types.SimpleNamespace(post=post), "http://127.0.0.1:1"
    monkeypatch.setattr(llama_runtime, "service", service)
    return meaning_check.Editor(None, "auto", None)


def test_the_cases_are_doubts_no_rule_settles():
    """Only the meaning check can catch them. / Chỉ bước xét nghĩa bắt được các câu này."""
    assert problems(BORROWED, [RAW], [RAW], QUESTION) == [] and borrowed(BORROWED, [RAW], QUESTION)
    assert problems(SWAPPED, [SWAP_RAW], [SWAP_RAW], SWAP_QUESTION) == [] and reordered(SWAPPED, [SWAP_RAW])


@pytest.mark.parametrize("text, raw, question", [(BORROWED, RAW, QUESTION), (SWAPPED, SWAP_RAW, SWAP_QUESTION)])
def test_no_verdict_keeps_the_quote(monkeypatch, text, raw, question):
    """No editor, a judge with no verdict, a failed or a timed-out model: the quote, never the unjudged sentence.
    Không editor, xét không ra kết luận, model lỗi hoặc quá giờ: trích nguyên văn, không phát câu chưa xét."""
    for editor in (None, judging(lambda doubts: None), failing_editor(monkeypatch, RuntimeError("GENERATOR_SERVER_MISSING")),
                   failing_editor(monkeypatch, TimeoutError("timed out"))):
        shown = verify(text, raw, question, editor)
        assert shown and raw in shown and text not in shown


@pytest.mark.parametrize("text, raw, question", [(BORROWED, RAW, QUESTION), (SWAPPED, SWAP_RAW, SWAP_QUESTION)])
def test_a_working_judge_decides_as_before(text, raw, question):
    """Approved stands as written, denied gives the quote. / Được duyệt giữ lời văn, bị bác thì trích nguyên văn."""
    asked = []
    assert text in verify(text, raw, question, judging(lambda doubts: asked.extend(doubts) or set(doubts)))
    assert asked == [(text, (7,))]
    shown = verify(text, raw, question, judging(lambda doubts: set()))
    assert raw in shown and text not in shown


def test_an_undoubted_rewording_needs_no_verdict():
    """A shortened source sentence with nothing to doubt is published without an editor.
    Câu nguồn rút gọn không có gì để nghi được phát mà không cần editor."""
    raw = "Tổ chức sự nghiệp phải công bố báo cáo tài chính hằng năm trên trang thông tin của đơn vị trước ngày 31/3/2027."
    text = "Tổ chức sự nghiệp phải công bố báo cáo tài chính hằng năm."
    assert text in verify(text, raw, "Tổ chức sự nghiệp phải công bố gì hằng năm?", None)


def test_the_live_preview_never_shows_an_unjudged_sentence():
    """The preview checks without a model, so a doubted line ends its settled prefix.
    Bản xem trước kiểm không có model, nên dòng còn nghi chặn phần đầu đã chắc chắn."""
    from answer_stream import settled_prefix

    assert settled_prefix(*checked(BORROWED, RAW, QUESTION), QUESTION, ("detail",)) == ([], [])


def test_a_cached_answer_replays_a_doubted_sentence_only_with_its_approval():
    """Cache replay has no judge: only the stored approval lets the wording stand.
    Phát lại cache không có bộ xét: chỉ kết luận đã lưu mới giữ được lời văn."""
    line = claim(BORROWED, RAW)
    assert BORROWED in verified_prose(line, object(), None, [7], snapshot(RAW), question=QUESTION,
                                      approved={(BORROWED, (7,))})[0]
    replayed = verified_prose(line, object(), None, [7], snapshot(RAW), question=QUESTION)[0]
    assert RAW in replayed and BORROWED not in replayed
