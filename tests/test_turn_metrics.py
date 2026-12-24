"""Per-turn metrics with a fake worker and a fake llama-server. / Số đo mỗi lượt với worker giả và llama-server giả."""
import json
import subprocess
import sys
from contextlib import contextmanager
from pathlib import Path

import httpx
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "Luong2_Truy_Van"))

from app_server import app_state as app
from app_server import turn_metrics
from ingestion_services import flow_metrics

LEAD = "Về nội dung đồng chí hỏi: “Hạn nộp?”, tôi tìm được trong tài liệu như sau:"
FIELDS = ["schema", "outcome", "total_s", "first_char_s", "retrieval_s", "prompt_s", "generation_s", "verify_s",
          "prompt_tokens", "output_tokens", "prompt_tps", "output_tps", "sources_found", "sources_used",
          "cache", "model", "tier"]


def timings(prompt_n, prompt_ms, predicted_n, predicted_ms):
    return dict(prompt_n=prompt_n, prompt_ms=prompt_ms, predicted_n=predicted_n, predicted_ms=predicted_ms)


def frame(kind, **data):
    return "@flow " + json.dumps(dict(kind=kind, **data), ensure_ascii=False)


def worker(monkeypatch, tmp_path, steps, exit_code=0):
    """Replace the flow worker with a script printing `steps` (frames, or seconds to sleep).
    Thay flow worker bằng script in lần lượt `steps` (khung sự kiện, hoặc số giây chờ)."""
    script = tmp_path / "fake_worker.py"
    script.write_text("import sys, time\n" + "".join(
        f"time.sleep({step})\n" if isinstance(step, (int, float)) else f"print({step!r}, flush=True)\n"
        for step in steps) + f"sys.exit({exit_code})\n", encoding="utf-8")
    real = subprocess.Popen
    monkeypatch.setattr(app.subprocess, "Popen", lambda args, **kw: real([sys.executable, str(script)], **kw))


@pytest.fixture
def chat(monkeypatch):
    monkeypatch.setattr(app, "jobs", {})
    monkeypatch.setenv("RAG_PROFILE", "auto")
    monkeypatch.setenv("RAG_DEVICE_TIER", "pro")
    job = app.new_job("a" * 32, "Hạn nộp?")
    job.update(_owner=object(), generator="auto")
    return job


def test_answered_turn_sums_model_calls_and_skips_opening(monkeypatch, tmp_path, chat):
    worker(monkeypatch, tmp_path, [
        frame("turn", what="cache", state="miss"),
        frame("turn", what="retrieval", seconds=0.4),
        frame("turn", what="sources", found=6),
        frame("turn", what="model", phase="start", model="qwen3/x.gguf"),
        frame("turn", what="model", phase="end", timings=timings(1000, 500, 40, 2000)),
        frame("stage", label="Đối chiếu trích dẫn", invocation=7, started_at=100.0),
        frame("stage", label="Xem trước ý đã kiểm chứng", invocation=8, started_at=100.2),
        frame("metric", label="Xem trước ý đã kiểm chứng", invocation=8, seconds=0.3, ok=True,
              cpu=None, ram=None, io=None),
        frame("metric", label="Đối chiếu trích dẫn", invocation=7, seconds=1.0, ok=True, cpu=None, ram=None, io=None),
        frame("stage", label="Rà soát độ tin cậy nguồn", invocation=9, started_at=102.0),
        frame("metric", label="Rà soát độ tin cậy nguồn", invocation=9, seconds=0.5, ok=True,
              cpu=None, ram=None, io=None),
        # Only the opening so far: not content yet. / Mới có câu mở đầu: chưa phải nội dung.
        frame("verified_preview", text=LEAD + "\n\n"), 0.3,
        frame("verified_preview", text=LEAD + "\n\nHạn nộp là thứ Hai [1]."),
        frame("turn", what="model", phase="start", model=None),
        frame("turn", what="model", phase="end", timings=timings(200, 100, 10, 500)),
        frame("turn", what="sources", used=2),
        frame("answer", text=LEAD + "\n\nHạn nộp là thứ Hai [1]."),
    ])
    turn_metrics.run("a" * 32, "query", [])
    metrics = chat["turn_metrics"]
    assert list(metrics) == FIELDS
    assert chat["status"] == "ready" and chat["text"] == LEAD + "\n\nHạn nộp là thứ Hai [1].\n"
    assert metrics["outcome"] == "ready" and metrics["schema"] == 1
    # Two calls summed; speeds come from the sums. / Hai lần gọi được cộng; tốc độ tính từ tổng.
    assert (metrics["prompt_tokens"], metrics["output_tokens"]) == (1200, 50)
    assert (metrics["prompt_s"], metrics["generation_s"]) == (0.6, 2.5)
    assert metrics["prompt_tps"] == 2000.0 and metrics["output_tps"] == 20.0
    # Nested checks counted once: 100.0–101.0 plus 102.0–102.5. / Bước kiểm lồng nhau chỉ tính một lần.
    assert metrics["verify_s"] == 1.5 and metrics["retrieval_s"] == 0.4
    assert 0.3 <= metrics["first_char_s"] <= metrics["total_s"]
    assert (metrics["sources_found"], metrics["sources_used"], metrics["cache"]) == (6, 2, "miss")
    assert metrics["model"] == "qwen3/x.gguf" and metrics["tier"] == "pro"
    assert "turn_metrics" in app.public_job(chat) and "_turn" not in app.public_job(chat)


def test_cache_hit_has_no_model_figures(monkeypatch, tmp_path, chat):
    worker(monkeypatch, tmp_path, [
        frame("turn", what="cache", state="hit"),
        frame("turn", what="sources", used=1),
        frame("answer", text=LEAD + "\n\nHạn nộp là thứ Hai [1]."),
    ])
    turn_metrics.run("a" * 32, "query", [])
    metrics = chat["turn_metrics"]
    assert metrics["cache"] == "hit" and metrics["outcome"] == "ready" and metrics["first_char_s"] is not None
    # Not measured is null, never 0. / Không đo được là null, không phải 0.
    assert all(metrics[key] is None for key in ("retrieval_s", "prompt_s", "generation_s", "verify_s",
                                                  "prompt_tokens", "output_tokens", "prompt_tps", "output_tps"))
    assert metrics["model"] == "auto" and metrics["sources_found"] is None


def test_cache_off_stays_off(monkeypatch, tmp_path, chat):
    worker(monkeypatch, tmp_path, [frame("turn", what="cache", state="off"), frame("turn", what="cache", state="miss"),
                                   frame("answer", text="Thưa đồng chí, không tìm thấy.")])
    turn_metrics.run("a" * 32, "query", [])
    assert chat["turn_metrics"]["cache"] == "off"
    assert chat["turn_metrics"]["first_char_s"] is not None   # The notice after the address is content. / Lời báo sau xưng hô là nội dung.


def test_failed_turn_and_untimed_call(monkeypatch, tmp_path, chat):
    worker(monkeypatch, tmp_path, [
        frame("turn", what="model", phase="start", model="m"),
        frame("turn", what="model", phase="end", timings=None),
        frame("outcome", error="GENERATOR_TIMEOUT"),
    ], exit_code=1)
    turn_metrics.run("a" * 32, "query", [])
    metrics = chat["turn_metrics"]
    assert chat["status"] == "failed" and metrics["outcome"] == "error"
    assert metrics["first_char_s"] is None and metrics["prompt_tokens"] is None and metrics["total_s"] > 0


def test_cancelled_mid_call_and_mid_check(monkeypatch, tmp_path, chat):
    worker(monkeypatch, tmp_path, [
        frame("turn", what="model", phase="start", model="m"),
        frame("turn", what="model", phase="end", timings=timings(10, 10, 1, 10)),
        frame("turn", what="model", phase="start", model="m"),
        frame("stage", label="Xem trước ý đã kiểm chứng", invocation=3, started_at=1.0),
        30,
    ])
    import threading
    import time

    thread = threading.Thread(target=turn_metrics.run, args=("a" * 32, "query", []))
    thread.start()
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline and not chat.get("_turn", {}).get("verify_open"):
        time.sleep(.02)
    # Cancelled while the second call and a check are running. / Hủy khi lần gọi thứ hai và một bước kiểm đang chạy.
    assert chat["_turn"]["calls"] == 2 and app.cancel_chat("a" * 32, chat["_owner"])
    thread.join(20)
    metrics = chat["turn_metrics"]
    assert chat["status"] == "cancelled" and metrics["outcome"] == "cancelled"
    assert metrics["prompt_tokens"] is None and metrics["verify_s"] is None


def test_queued_cancel_records_once(monkeypatch, chat):
    owner = chat["_owner"]
    assert app.cancel_chat("a" * 32, owner)["turn_metrics"]["outcome"] == "cancelled"
    first = chat["turn_metrics"]
    turn_metrics.run("a" * 32, "query", [])   # The pool still calls it later. / Hàng đợi vẫn gọi sau đó.
    assert chat["turn_metrics"] is first and first["first_char_s"] is None


def test_documents_and_bad_frames_are_left_alone():
    doc = app.new_job("doc-9", "a.pdf")
    event = {"kind": "turn", "what": "model", "phase": "end", "timings": {"prompt_n": "x"}}
    assert turn_metrics.observe(doc, event) is event and "_turn" not in doc
    job = {"id": "b" * 32}
    assert turn_metrics.observe(job, {"kind": "metric"}) == {"kind": "metric"}
    turn_metrics.finish(doc)
    assert "turn_metrics" not in doc


def test_opening_is_not_content():
    assert turn_metrics.content(LEAD + "\n\n") == ""
    assert turn_metrics.content("Thưa đồng chí, ") == ""
    assert turn_metrics.content(LEAD + "\n\nNội dung.") == "Nội dung."
    assert turn_metrics.content("Hạn nộp là thứ Hai.") == "Hạn nộp là thứ Hai."


@pytest.fixture
def events(monkeypatch):
    seen = []
    monkeypatch.setattr(flow_metrics, "event_reporter", lambda kind, **values: seen.append(dict(kind=kind, **values)))
    return seen


def sse(frames):
    return "".join("data: " + json.dumps(item) + "\n\n" for item in frames) + "data: [DONE]\n\n"


def test_llama_stream_reports_timings_of_the_final_frame(monkeypatch, tmp_path, events):
    from model_services import llama_runtime

    final = {"choices": [{"delta": {}, "finish_reason": "stop"}], "timings": timings(321, 160.5, 12, 600.0)}
    body = sse([{"choices": [{"delta": {"content": "Có"}, "finish_reason": None}]}, final])
    client = httpx.Client(transport=httpx.MockTransport(lambda request: httpx.Response(200, text=body)))

    @contextmanager
    def service(root, name, budget):
        yield client, "http://fake"

    monkeypatch.setattr(llama_runtime, "service", service)
    monkeypatch.setattr(llama_runtime, "external_host", lambda: False)
    monkeypatch.setattr(llama_runtime, "model_path", lambda root, name: None)
    budget = type("Budget", (), {"output": 64, "unlimited": False})()
    chunks = list(llama_runtime.stream(tmp_path, "local/x.gguf", budget, "Hỏi?", None))
    assert chunks == [("Có", None), ("", "stop")]
    model = [item for item in events if item.get("what") == "model"]
    assert [item["phase"] for item in model] == ["start", "end"]
    assert model[0]["model"] == "local/x.gguf" and model[1]["timings"] == final["timings"]


def test_stream_closed_early_still_reports_end(monkeypatch, tmp_path, events):
    from model_services.gguf_claim_protocol import stream_claims
    from model_services import generation_usage

    body = sse([{"content": "{", "stop": False}, {"content": "}", "stop": True, "stop_type": "eos",
                                                  "timings": timings(5, 1, 2, 3)}])
    client = httpx.Client(transport=httpx.MockTransport(lambda request: httpx.Response(200, text=body)))

    def generate():
        with generation_usage.call("m") as usage:
            yield from stream_claims(client, "http://fake", "Hỏi?", 16, usage.see)

    stream = generate()
    assert next(stream) == ("{", None)
    stream.close()   # Like the runaway guard cutting the answer. / Như bộ chặn lặp cắt câu trả lời.
    ends = [item for item in events if item.get("phase") == "end"]
    assert len(ends) == 1 and ends[0]["timings"] is None
    assert list(stream_claims(client, "http://fake", "Hỏi?", 16)) == [("{", None), ("}", "eos")]


def test_worker_hooks_report_and_delegate(monkeypatch):
    import session_context
    from ingestion_services import turn_events
    from storage import rag_cache

    sent, detail, saved = [], [], []
    monkeypatch.setattr(flow_metrics, "reporter", lambda label, values: detail.append(label))
    monkeypatch.setattr(flow_metrics, "retrieval_reporter", None)
    monkeypatch.setattr(rag_cache.Cache, "get", rag_cache.Cache.get)
    monkeypatch.setattr(session_context, "save_turn", lambda *args: saved.append(args) or "kept")
    turn_events.install(lambda kind, **data: sent.append(dict(kind=kind, **data)))
    flow_metrics.report("Cache RAG", {"Tầng": "L1/L5", "Kết quả": "Trúng"})
    flow_metrics.report("Tổng hợp bằng chứng", {"Đoạn đưa vào prompt": 4})
    flow_metrics.retrieved("q", 1.0, 1.25)
    assert rag_cache.Cache(None).get(1, "k") is None
    assert session_context.save_turn("h", "o", "q", "a", [3, 5], {}) == "kept" and len(saved) == 1
    assert detail == ["Cache RAG", "Tổng hợp bằng chứng"]
    assert [(item["what"], item.get("state"), item.get("found"), item.get("used"), item.get("seconds"))
            for item in sent] == [("cache", "hit", None, None, None), ("sources", None, 4, None, None),
                                  ("retrieval", None, None, None, 0.25), ("cache", "off", None, None, None),
                                  ("sources", None, None, 2, None)]
