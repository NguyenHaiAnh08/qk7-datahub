"""A generation cut for looping reads like one cut at the output cap; a retry that fills every part clears the mark.
Lượt sinh bị cắt vì lặp được xử lý như chạm trần token ra; lượt hỏi lại bù đủ mọi vế thì bỏ dấu có thể thiếu."""
import re
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Luong2_Truy_Van"))
sys.path.insert(0, str(ROOT))

import hoi  # noqa: E402
from hoi import TRUNCATED_NOTE  # noqa: E402
from ingestion_services import flow_metrics  # noqa: E402
import missing_retry  # noqa: E402
from runaway_guard import cut_short, loop_stop  # noqa: E402

CODE, YEAR = "Folio code 123.", "Folio recorded in 2025."
SOURCES = {7: dict(id=7, version=1, page=1, raw=CODE, evidence="{}"),
           8: dict(id=8, version=1, page=2, raw=YEAR, evidence="{}")}
MISSING = "Chưa tìm thấy đủ bằng chứng"
LOOP = loop_stop("khoảng trắng liên tiếp ≥64")
DONE = ("stop", None)
CUT = (LOOP, "khoảng trắng liên tiếp ≥64")
CAP = ("length", None)
# A two-part question: the open year part is named to the user. / Câu hỏi hai vế: vế năm còn mở được nêu cho người dùng.
TWO_PARTS = "Mã hồ sơ là gì và năm lưu hồ sơ là năm nào?"
VI_CODE, VI_YEAR = "Mã hồ sơ là 123.", "Năm lưu hồ sơ là 2025."
OPEN_NOTE = "Chưa xác định được: Năm lưu hồ sơ là năm nào?"


@pytest.fixture
def ask(monkeypatch, tmp_path, capsys):
    """Run hoi.execute with one scripted model pass per generation: (lines, (last_stop, runaway)).
    Chạy hoi.execute với mỗi lượt sinh một kịch bản: (các dòng, (lý do dừng, vòng lặp))."""
    class Store:
        embedding = "test"
        gguf_embedding = None

        def __init__(self, *args):
            pass

        def scope(self):
            return {1: {"doc": "Folio", "metadata": "{}"}}

        def chunks(self, ids, allowed):
            return {cid: SOURCES[cid] for cid in ids if cid in SOURCES and allowed}

    class Model:
        passes, calls = [], 0

        def __init__(self, *args, **kwargs):
            self.last_stop = self.runaway = None

        def vector(self, q):
            import numpy as np
            return np.ones((1, 4))

        def token_count(self, text):
            return len(text.split())

        def stream(self, *args):
            lines, (stop, runaway) = Model.passes[min(Model.calls, len(Model.passes) - 1)]
            Model.calls += 1
            self.last_stop, self.runaway = stop, runaway
            yield from lines

    monkeypatch.setattr(hoi, "Models", Model)
    monkeypatch.setattr(hoi, "Kho", Store)
    monkeypatch.setattr(hoi, "gather", lambda *a, **k: (
        [dict(id=cid, version=1, page=SOURCES[cid]["page"], text=SOURCES[cid]["raw"]) for cid in (7, 8)], {7: .9, 8: .9}))
    monkeypatch.setenv("RAG_FLOW_HISTORY", str(tmp_path / "history.db"))
    # The year is the part to answer; a code-only answer leaves the year part open.
    # Năm là vế cần trả lời; chỉ nêu mã thì vế hỏi năm còn mở.
    monkeypatch.setattr(hoi, "unanswered_parts", lambda parts, by, found: [] if any(
        "2025" in text for text, _ in found) else [part for part in parts if re.search(r"year|[Nn]ăm", part)])
    # The narrowed retry gets both rows, whatever the first prompt packed. / Lượt hỏi lại thu hẹp có cả hai hàng.
    monkeypatch.setattr(missing_retry, "narrowed", lambda still, context, used=(), lists=None: [dict(
        context[0], đoạn=[dict(context[0]["đoạn"][0], id=cid, text=SOURCES[cid]["raw"]) for cid in (7, 8)])])
    results = []
    original = hoi.report
    monkeypatch.setattr(hoi, "report", lambda label, values=None, *rest, **kw: (
        results.append(values) if label == "Kết quả" else None, original(label, values, *rest, **kw))[1])
    args = SimpleNamespace(question="Folio code and recorded year?", mode="search", image=None, date=None,
                           number=None, config=tmp_path / "settings", open=None, doc=None, user="u", session="s",
                           acl=["a"], rules=None, model="m", models=tmp_path, profile="dev")

    def run(*passes, question="Folio code and recorded year?", previews=None):
        Model.passes, Model.calls, args.question = list(passes), 0, question
        results.clear()
        # A list for `previews` turns on the streaming path and collects what it showed.
        # Truyền danh sách `previews` thì bật đường stream và gom những gì nó đã hiện.
        monkeypatch.setattr(flow_metrics, "event_reporter", None if previews is None else (
            lambda kind, **values: previews.append(values["text"]) if kind == "verified_preview" else None))
        hoi.execute(args)
        # Parts left open (shown or not) also keep the answer out of the cache. / Vế còn thiếu cũng chặn lưu cache.
        return capsys.readouterr().out.rstrip("\n"), Model.calls, results[-1]["Vế còn thiếu"]
    return run


def test_cut_short_reads_the_shared_stop_reason():
    assert cut_short(SimpleNamespace(last_stop=LOOP, runaway="x"))
    assert cut_short(SimpleNamespace(last_stop="length", runaway=None))
    assert not cut_short(SimpleNamespace(last_stop="stop", runaway=None))
    assert not cut_short(SimpleNamespace())


def test_a_cut_with_no_line_ends_as_no_evidence_not_an_error(ask):
    final, calls, _ = ask(([], CUT))
    # Every pass, the retry too, is cut with nothing kept: the user is told no verified answer was found.
    # Mọi lượt, cả lượt hỏi lại, đều bị cắt và không giữ dòng nào: người dùng được báo chưa tìm thấy đủ bằng chứng.
    assert MISSING.lower() in final.lower() and "Chưa thể sinh câu trả lời" not in final
    assert TRUNCATED_NOTE not in final   # No answer, nothing to call incomplete. / Không có trả lời thì không báo dở.
    assert CODE not in final and calls >= 1


def test_a_cut_after_complete_lines_reads_like_the_output_cap(ask):
    both = [f"{CODE} [7]", f"{YEAR} [8]"]
    cut, _, cut_open = ask((both, CUT))
    cap, _, cap_open = ask((both, CAP))
    done, _, done_open = ask((both, DONE))
    # Same as the cap: marked possibly incomplete; a finished pass is not.
    # Như chạm trần: bị đánh dấu có thể thiếu; lượt viết xong thì không.
    assert (cut, cut_open) == (cap, cap_open) and cut_open > 0 == done_open
    assert CODE in cut and "2025" in cut
    # Every part answered, yet the list may stop early: the user reads the note once; a finished pass has none.
    # Mọi vế đã trả lời nhưng danh sách có thể dừng sớm: người dùng đọc lời báo một lần; lượt viết xong thì không có.
    assert _shown(cut) == 1 and _shown(done) == 0
    assert cut.replace("\n" + TRUNCATED_NOTE, "") == done


def test_a_retry_that_fills_the_open_part_clears_the_mark(ask):
    filled_after_cut, calls, cut_open = ask(([f"{CODE} [7]"], CUT), ([f"{YEAR} [8]"], DONE))
    filled_after_done, _, done_open = ask(([f"{CODE} [7]"], DONE), ([f"{YEAR} [8]"], DONE))
    assert calls == 2                    # The open part was asked again. / Vế mở được hỏi lại.
    assert (filled_after_cut, cut_open) == (filled_after_done, done_open) and cut_open == 0
    assert CODE in filled_after_cut and "2025" in filled_after_cut
    assert _shown(filled_after_cut) == 0   # A finished retry that fills clears it. / Hỏi lại xong và bù đủ thì bỏ.


def test_a_cut_retry_keeps_the_part_open(ask):
    cut_retry, calls, cut_open = ask(([f"{CODE} [7]"], DONE), ([], CUT))
    empty_retry, _, empty_open = ask(([f"{CODE} [7]"], DONE), ([], DONE))
    assert calls == 2 and cut_open == empty_open > 0
    assert CODE in cut_retry and "2025" not in cut_retry
    # The open part is reported either way; the cut never turns into an error or a wrong claim,
    # only adds the note, which an empty finished retry does not.
    # Vế mở được báo trong cả hai trường hợp; bị cắt không thành lỗi hay ý sai, chỉ thêm lời báo,
    # lượt hỏi lại viết xong mà rỗng thì không.
    assert cut_retry.replace("\n" + TRUNCATED_NOTE, "") == empty_retry and "Chưa thể sinh câu trả lời" not in cut_retry
    assert _shown(cut_retry) == 1 and _shown(empty_retry) == 0


def test_a_cut_first_pass_with_the_part_still_open_after_retry_stays_marked(ask):
    still_open, calls, still = ask(([f"{CODE} [7]"], CUT), ([], DONE))
    assert calls == 2 and still > 0
    assert CODE in still_open and "2025" not in still_open and "Chưa thể sinh câu trả lời" not in still_open
    assert _shown(still_open) == 1


@pytest.fixture
def ask_two(ask, monkeypatch):
    """The same scripted run on a two-part Vietnamese question and sources.
    Cùng lượt chạy kịch bản trên câu hỏi và nguồn tiếng Việt hai vế."""
    monkeypatch.setitem(SOURCES[7], "raw", VI_CODE)
    monkeypatch.setitem(SOURCES[8], "raw", VI_YEAR)
    return lambda *passes: ask(*passes, question=TWO_PARTS)


def _notes(text):
    return [line for line in text.splitlines() if line.startswith("Chưa xác định được")]


def _shown(text):
    """How often the incomplete note is shown, checking it is a line of its own, last before the source list.
    Số lần lời báo dở được hiện, kèm kiểm nó là một dòng riêng, cuối cùng trước danh mục nguồn."""
    lines = [line for line in text.split("\n\n")[0].splitlines() if line.strip()]
    if TRUNCATED_NOTE in lines:
        assert lines[-1] == TRUNCATED_NOTE and "[" not in TRUNCATED_NOTE
    return text.count(TRUNCATED_NOTE)


@pytest.mark.parametrize("passes", [
    (([f"{VI_CODE} [7]"], CUT), ([], DONE)),     # Cut, retry finds nothing. / Bị cắt, hỏi lại không có gì.
    (([f"{VI_CODE} [7]"], CUT), ([], CUT)),      # Cut twice. / Bị cắt cả hai lượt.
    (([f"{VI_CODE} [7]"], DONE), ([], CUT)),     # Retry cut. / Lượt hỏi lại bị cắt.
    (([f"{VI_CODE} [7]"], CAP), ([], DONE)),     # Output cap, same handling. / Chạm trần, xử lý như nhau.
])
def test_an_open_part_left_by_a_cut_is_named_to_the_user(ask_two, passes):
    final, calls, still = ask_two(*passes)
    # The exact line the user reads, once, after the kept answer.
    # Đúng dòng người dùng đọc, một lần, sau phần trả lời được giữ.
    assert calls == 2 and still > 0 and "123" in final and "2025" not in final
    assert _notes(final) == [OPEN_NOTE] and _shown(final) == 1


@pytest.mark.parametrize("passes", [
    (([f"{VI_CODE} [7]", f"{VI_YEAR} [8]"], DONE),),                  # Finished in one pass. / Viết xong một lượt.
    (([f"{VI_CODE} [7]"], CUT), ([f"{VI_YEAR} [8]"], DONE)),          # Cut, retry fills. / Bị cắt, hỏi lại bù đủ.
    (([f"{VI_CODE} [7]"], DONE), ([f"{VI_YEAR} [8]"], DONE)),         # Retry fills. / Hỏi lại bù đủ.
])
def test_no_open_part_note_once_every_part_is_answered(ask_two, passes):
    final, _, still = ask_two(*passes)
    assert still == 0 and "123" in final and "2025" in final
    assert _notes(final) == [] and _shown(final) == 0


def test_a_cut_after_every_part_names_no_part_only_the_note(ask_two):
    # Both parts answered before the cut: no part is called unknown, the cut is told once.
    # Cả hai vế đã trả lời trước khi bị cắt: không vế nào bị báo chưa xác định, việc bị cắt được báo một lần.
    final, _, still = ask_two(([f"{VI_CODE} [7]", f"{VI_YEAR} [8]"], CUT))
    assert still > 0   # Still kept out of the cache. / Vẫn không lưu cache.
    assert "123" in final and "2025" in final and _notes(final) == [] and _shown(final) == 1


@pytest.mark.parametrize("passes", [
    (([f"{CODE} [7]", f"{YEAR} [8]"], CUT),),
    (([f"{CODE} [7]"], CUT), ([], DONE)),
    (([f"{CODE} [7]", f"{YEAR} [8]"], DONE),),
    (([f"{CODE} [7]"], CUT), ([f"{YEAR} [8]"], DONE)),
])
def test_the_streaming_path_ends_on_the_same_answer_and_never_previews_the_note(ask, passes):
    previews = []
    streamed, _, streamed_open = ask(*passes, previews=previews)
    plain, _, plain_open = ask(*passes)
    # The final answer replaces the preview, so both paths end alike; the note is never a previewed claim.
    # Câu cuối thay bản xem trước nên hai đường kết thúc giống nhau; lời báo không bao giờ là ý xem trước.
    assert (streamed, streamed_open) == (plain, plain_open)
    assert not any(TRUNCATED_NOTE in text for text in previews)
