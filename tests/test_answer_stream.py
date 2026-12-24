"""Live preview of verified claims / Bản xem trước các ý đã kiểm chứng trong lúc sinh."""
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Luong2_Truy_Van"))
sys.path.insert(0, str(ROOT))

import hoi
from answer_stream import settled_prefix
from app_server import app_state
from ingestion_services import flow_metrics

TEXT = "Folio code 123."
YEAR = "Recorded in 2025"
SOURCES = {7: dict(id=7, version=1, page=1, raw=TEXT, evidence="{}"),
           8: dict(id=8, version=1, page=2, raw=YEAR, evidence="{}")}


@pytest.fixture
def ask(monkeypatch, tmp_path, capsys):
    """Run hoi.execute on a two-row store with a scripted model; return (final answer, previews).
    Chạy hoi.execute trên kho hai hàng với model viết sẵn; trả (câu trả lời cuối, các bản xem trước)."""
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
        script = []

        def __init__(self, *args, **kwargs):
            pass

        def vector(self, q):
            import numpy as np
            return np.ones((1, 4))

        def token_count(self, text):
            return len(text.split())

        def stream(self, *args):
            yield from self.script

    items = [dict(id=7, version=1, page=1, text=TEXT), dict(id=8, version=1, page=2, text=YEAR)]
    monkeypatch.setattr(hoi, "Models", Model)
    monkeypatch.setattr(hoi, "Kho", Store)
    monkeypatch.setattr(hoi, "gather", lambda *a, **k: (items, {7: .9, 8: .9}))
    monkeypatch.setenv("RAG_FLOW_HISTORY", str(tmp_path / "history.db"))
    args = SimpleNamespace(question="Folio code and year?", mode="search", image=None, date=None, number=None,
                           config=tmp_path / "settings", open=None, doc=None, user="u", session="s", acl=["a"],
                           rules=None, model="m", models=tmp_path, profile="dev")

    def run(script, live=True):
        Model.script = script
        events = []
        monkeypatch.setattr(flow_metrics, "event_reporter",
                            (lambda kind, **values: events.append((kind, values))) if live else None)
        hoi.execute(args)
        return capsys.readouterr().out.rstrip("\n"), [v["text"] for kind, v in events if kind == "verified_preview"]
    return run


def test_preview_shows_only_verified_claims_and_the_answer_is_unchanged(ask):
    script = ["Folio code 123. [7]", "Unsupported attribution 2025 [7]", "Dòng ngoài nguồn.", "Recorded in 2025 [8]"]
    plain, none = ask(script, live=False)
    final, previews = ask(script)
    # The final answer is the same with or without the preview. / Câu cuối giống hệt khi không có bản xem trước.
    assert final == plain and none == []
    assert previews and "Folio code 123. [1]" in previews[0]
    for text in previews:
        assert "Unsupported attribution" not in text and "Dòng ngoài nguồn" not in text
        assert "[7]" not in text and "[8]" not in text
        # Each preview is the final answer's own beginning here. / Ở đây mỗi bản xem trước là phần đầu câu cuối.
        assert final.startswith(text)


def test_a_rejected_claim_stops_the_preview_until_the_final_answer(ask):
    # The second line fails its checks, so nothing after it is previewed. / Dòng hai không qua kiểm chứng nên không xem trước phần sau.
    final, previews = ask(["Folio code 123. [7]", "Unsupported attribution 2025 [7]", "Recorded in 2025 [8]"])
    assert previews and all("2025" not in text for text in previews)
    assert "Recorded in 2025" in final


def test_a_previewed_claim_dropped_later_leaves_only_the_final_answer(ask, monkeypatch):
    """A later step (here the source review) drops a previewed claim: the app shows the final text alone.
    Bước sau (ở đây rà soát nguồn) bỏ một ý đã xem trước: ứng dụng chỉ còn câu trả lời cuối."""
    monkeypatch.setattr(hoi, "review_answer", lambda output, *a, **k: ["Chưa tìm thấy đủ bằng chứng."])
    final, previews = ask(["Folio code 123. [7]"])
    assert previews and "Folio code 123" in previews[-1] and "Folio code 123" not in final
    job = {"text": ""}
    for text in previews:
        app_state.record(job, {"kind": "verified_preview", "text": text})
    app_state.record(job, {"kind": "answer", "text": final})
    assert job["text"] == final + "\n"


def test_no_receiver_means_no_preview_work(ask, monkeypatch):
    calls = []
    monkeypatch.setattr(hoi, "verify_lines", lambda *a, **k: calls.append(1) or (a[1], [None] * len(a[1]), a[3], ({}, {})))
    ask(["Folio code 123. [7]"], live=False)
    quiet = len(calls)
    ask(["Folio code 123. [7]"])
    # Without a receiver only the answer's own checks run. / Không có nơi nhận thì chỉ chạy các lần kiểm của câu trả lời.
    assert len(calls) - quiet == quiet + 1


def test_settled_prefix_stops_at_quote_stand_ins_and_long_points():
    claim = ("Folio code 123. [7]", {}, [7])
    quote = ('{"text": "Mã khác", "sources": [{"id": 7, "quote": "Folio code 123."}]}', ("Folio code 123. [7]", {}, [7]))
    lines, claims = settled_prefix(["Mở đầu", "Folio code 123. [7]", quote[0], "Sau [8]"],
                                   [None, claim, quote[1], ("Sau [8]", {}, [8])], "Folio?", ["detail"])
    assert lines == ["Mở đầu", "Folio code 123. [7]"]
    long = " ".join(["từ"] * 30) + " [7]"
    assert settled_prefix([long], [(long, {}, [7])], "Liệt kê các ý?", ["list"])[0] == []
    assert settled_prefix([long], [(long, {}, [7])], "Folio?", ["detail"])[0] == [long]
