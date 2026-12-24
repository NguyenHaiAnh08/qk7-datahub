"""End to end: a finished turn's metrics and sources reach the sent report file.
Đầu-cuối: số đo và nguồn của lượt đã xong đi tới tệp báo cáo được gửi.

Fake flow worker (section A) and fake GitHub CLI; no model, no network.
Worker giả (mục A) và GitHub CLI giả; không chạy model, không gọi mạng."""
import http.client
import json
import sqlite3
import threading
from http.server import ThreadingHTTPServer

from test_feedback_report import gh  # noqa: F401  (fixture)
from test_turn_metrics import LEAD, chat, frame, timings, worker  # noqa: F401  (fixture)

from app_server import app_http, app_state, feedback_github, feedback_report, turn_metrics

ANSWER = LEAD + "\n\nHạn nộp là thứ Hai [1]."


def _seed_sources(root):
    # What the real worker leaves behind: the saved turn and the indexed passages.
    # Những gì worker thật để lại: lượt đã lưu và các đoạn đã lập chỉ mục.
    with sqlite3.connect(root / "phien.sqlite3") as db:
        db.execute("CREATE TABLE turns(owner,question,answer,sources)")
        db.execute("INSERT INTO turns VALUES('s','Hạn nộp?',?,?)", (ANSWER, json.dumps([5])))
    db.close()
    with sqlite3.connect(root / "index.sqlite3") as db:
        db.execute("CREATE TABLE versions(id INTEGER PRIMARY KEY, name TEXT)")
        db.execute("CREATE TABLE chunks(id INTEGER PRIMARY KEY, version INTEGER, page INTEGER, raw TEXT)")
        db.execute("INSERT INTO versions VALUES(1, 'quy_che.pdf')")
        db.executemany("INSERT INTO chunks VALUES(?,?,?,?)", [(5, 1, 2, "Hạn nộp là thứ Hai."), (9, 1, 3, "Khác.")])
    db.close()


def test_finished_turn_is_reported_with_metrics_and_sources_then_sent(monkeypatch, tmp_path, chat, gh):
    monkeypatch.delenv("RAG_FLOW_HISTORY", raising=False)
    worker(monkeypatch, tmp_path, [
        frame("turn", what="cache", state="miss"), frame("turn", what="retrieval", seconds=0.4),
        frame("turn", what="sources", found=2, ids=[9, 5]), frame("turn", what="model", phase="start", model="qwen3/x.gguf"),
        frame("turn", what="model", phase="end", timings=timings(1000, 500, 40, 2000)),
        frame("turn", what="sources", used=1), frame("answer", text=ANSWER),
    ])
    turn_metrics.run("a" * 32, "query", [])
    assert chat["status"] == "ready" and "turn_metrics" in chat and chat["_retrieved"] == [9, 5]
    assert "_retrieved" not in app_state.public_job(chat)
    _seed_sources(tmp_path)
    monkeypatch.setattr(app_state, "data_root", tmp_path, raising=False)
    monkeypatch.setattr(feedback_github, "find_gh", lambda: "gh.exe")
    server = ThreadingHTTPServer(("127.0.0.1", 0), app_http.Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    host = f"127.0.0.1:{server.server_address[1]}"

    def call(method, path, body=None):
        conn = http.client.HTTPConnection(host, timeout=10)
        conn.request(method, path, json.dumps(body).encode() if body is not None else None,
                     {"Origin": "http://" + host, "X-RAG": "1"})
        reply = conn.getresponse()
        return reply.status, json.loads(reply.read())
    try:
        assert call("POST", "/api/feedback", {"job": "a" * 32, "note": "sai hạn"}) == (200, {"saved": True, "count": 1})
        assert call("POST", "/api/feedback/export", {"confirm": True})[0] == 200
        feedback_report._thread.join(10)
        status = call("GET", "/api/feedback/status")[1]
        assert (status["state"], status["unsent"], status["error"]) == ("sent", 0, None)
    finally:
        server.shutdown()
        server.server_close()
    row = json.loads(next(iter(gh.release["assets"].values())))
    assert row["turn_metrics"] == chat["turn_metrics"]
    assert (row["turn_metrics"]["prompt_tokens"], row["turn_metrics"]["sources_found"],
            row["turn_metrics"]["sources_used"], row["turn_metrics"]["cache"]) == (1000, 2, 1, "miss")
    # Prompt order from the worker event; the answer cites chunk 5 only. / Thứ tự prompt từ sự kiện worker; câu trả lời chỉ dẫn đoạn 5.
    assert [(s["rank"], s["chunk"], s["page"], s["name"], s["cited"]) for s in row["sources"]] == [
        (1, 9, 3, "quy_che.pdf", False), (2, 5, 2, "quy_che.pdf", True)]
    assert row["note"] == "sai hạn" and row["answer"].strip() == ANSWER


def test_worker_sends_prompt_chunk_ids_with_the_source_count(monkeypatch):
    """The existing source report carries its chunk ids to the server. / Báo cáo nguồn sẵn có mang ID đoạn lên máy chủ."""
    from ingestion_services import flow_metrics, turn_events
    sent = []
    monkeypatch.setattr(flow_metrics, "reporter", None)
    monkeypatch.setattr(flow_metrics, "retrieval_reporter", None)
    import session_context
    from storage import rag_cache
    monkeypatch.setattr(rag_cache.Cache, "get", rag_cache.Cache.get)
    monkeypatch.setattr(session_context, "save_turn", session_context.save_turn)
    turn_events.install(lambda kind, **data: sent.append(dict(kind=kind, **data)))
    flow_metrics.report("Tổng hợp bằng chứng", {"Đoạn đưa vào prompt": 3, "ID đoạn": [12, "7", "x"]})
    flow_metrics.report("Tổng hợp bằng chứng", {"Đoạn đưa vào prompt": 0})
    assert [(e["found"], e["ids"]) for e in sent] == [(3, [12, 7]), (0, [])]
