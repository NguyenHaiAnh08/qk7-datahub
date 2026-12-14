"""Test Python/HTTP communication with temporary data. / Kiểm tra giao tiếp Python và HTTP bằng dữ liệu tạm."""

import hashlib
import json
from threading import Thread
from urllib.request import Request, urlopen

import pytest
import fitz
import app
from web.server.qa import qa_fast
import settings as cfg
from test_performance_patch import offline_engine, insert
from web.server.qa.web_qa import ask, history


@pytest.fixture
def sample_pdf():
    with fitz.open() as pdf:
        for page in range(1, 3):
            pdf.new_page().insert_text((60, 80), f"Page {page}. Deadline 15/10. " + "Report source. " * 10)
        return pdf.tobytes()


def call(engine, session, question, **kwargs):
    rows = qa_fast.turns(session)
    events = []
    request = dict(
        session=session, question=question, after=rows[-1]["id"] if rows else 0
    )
    result = ask(engine, dict(request, **kwargs), lambda k, v: events.append((k, v)))
    assert result["answer"] == "".join(v for k, v in events if k == "delta")
    return result


def test_parent_citations_cache_and_stale_refs(offline_engine):
    engine, model = offline_engine
    doc_id = hashlib.sha256(b"fixture").hexdigest()
    insert(
        engine, doc_id, {1: "Hạn nộp báo cáo là ngày 15/10.", 2: "Nội dung báo cáo."}
    )
    session = qa_fast.new_session()
    a = call(engine, session, "Hạn nộp báo cáo?")
    assert a["confirmed"] and a["parent"] is None
    saved = app.action(engine, "turn-sources", dict(session=session, turn=a["id"]), None, None)
    assert [ref["text"] for ref in saved] == [ref["text"] for ref in a["sources"]]
    calls = len(model.calls)
    hit = call(engine, session, "Hạn nộp báo cáo?")
    assert hit["confirmed"] and hit["status"] == "cache" and len(model.calls) == calls
    linked = call(engine, session, "Nói rõ hơn")
    assert linked["parent"] == hit["id"]
    assert linked["sources"][0]["id"] == hit["sources"][0]["id"]
    assert [r["id"] for r in history(session)[-1]["sources"]] == [
        r["id"] for r in linked["sources"]
    ]
    other = qa_fast.new_session()
    with pytest.raises(ValueError, match="thuộc phiên"):
        call(engine, other, "Xem lại", dev=True, options={"parent": a["id"]})
    with pytest.raises(ValueError, match="muốn hỏi"):
        call(engine, other, "Nói rõ hơn")
    with pytest.raises(ValueError, match="đã thay đổi"):
        ask(
            engine, {"session": session, "question": "Lặp", "after": 0}, lambda *_: None
        )
    engine.collection.update(
        ids=[linked["sources"][0]["id"]],
        documents=["Đã thay đổi."],
        embeddings=[[1, 0.5]],
    )
    with pytest.raises(ValueError, match="mất hoặc thay đổi"):
        call(engine, session, "Nói rõ hơn")
    saved = app.action(engine, "turn-sources", dict(session=session, turn=linked["id"]), None, None)
    assert saved[0]["unavailable"] and "text" not in saved[0]
    assert len(history(session)) == 3 and not history(other)


@pytest.mark.parametrize(
    "reply,expected",
    [
        ([("1. Ý A [1].", "length"), ("2. Ý B [1].", "stop")], "stop"),
        ([("Ý A [1].", "stop")], "stop"),
        ([("1. Ý A [1].", "length"), ("1. Ý A [1].", "stop")], "incomplete"),
        ([("1. Ý A [9].\n2. Ý B [9].", "stop")], "stop"),
    ],
)
def test_server_owns_continuation_and_confirmation(
    offline_engine, monkeypatch, reply, expected
):
    from types import SimpleNamespace

    engine, fake = offline_engine
    insert(engine, "a" * 64, {1: "Báo cáo và phụ lục."})
    replies = iter(reply)
    prompts = []

    def chat(**options):
        prompts.append(options["messages"][-1]["content"])
        text, reason = next(replies)
        return iter(
            [
                SimpleNamespace(
                    message=SimpleNamespace(content=text), done=True, done_reason=reason
                )
            ]
        )
    monkeypatch.setattr(fake, "chat", chat)
    session = qa_fast.new_session()
    result = call(engine, session, "Liệt kê 2 nội dung")
    assert len(prompts) == len(reply)
    for prompt in prompts:
        assert "[1] TÀI LIỆU:" in prompt
    if len(prompts) > 1:
        assert "Tiếp tục câu trả lời" in prompts[1]
    assert result["status"] == expected and result["confirmed"] == (expected == "stop")
    with qa_fast.database() as db:
        assert db.execute("SELECT count(*) FROM answers").fetchone()[0] == int(
            expected == "stop" and "[9]" not in reply[-1][0]
        )


@pytest.fixture
def http_app(offline_engine):
    engine, _ = offline_engine
    with app.ThreadingHTTPServer(("127.0.0.1", 0), app.Handler) as server:
        server.engine = engine
        t = Thread(target=server.serve_forever, daemon=True)
        t.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}"
        finally:
            server.shutdown()
            t.join()


def test_brand_logo_over_http(http_app):
    with urlopen(http_app + "/branding/logo-local.svg") as response:
        assert response.headers.get_content_type() == "image/svg+xml"
        assert response.read() == (cfg.BRANDING_DIR / "logo-local.svg").read_bytes()


def test_stream_and_resume_over_http(http_app, sample_pdf):
    def request(name, data):
        req = Request(
            http_app + "/api/" + name,
            data=json.dumps(data).encode(),
            headers={"X-Local-RAG": "1"},
        )
        with urlopen(req) as resp:
            return [json.loads(line) for line in resp]

    state = request("state", {})[-1]["value"]
    session = state["sessions"][0][0]
    event = request("ask", dict(session=session, after=0, question="Tài liệu nào?"))[-1]
    assert event == {"event": "error", "value": "Cần lập chỉ mục ít nhất một tài liệu."}
    assert request("history", dict(session=session))[-1]["value"] == []
    raw = sample_pdf
    req = Request(
        http_app + "/api/index?name=mau.pdf&mode=auto",
        raw,
        headers={"X-Local-RAG": "1"},
    )
    with urlopen(req) as resp:
        uploaded = [json.loads(line) for line in resp]
    assert uploaded[-1]["value"]["status"] == "added"
    events = request("ask", dict(session=session, after=0, question="Thời hạn nộp?"))
    r = events[-1]["value"]
    assert r["confirmed"] and r["answer"] == "".join(
        e["value"] for e in events if e["event"] == "delta"
    )
    assert request("history", dict(session=session))[-1]["value"][0]["id"] == r["id"]
    source = r["sources"][0]
    with urlopen(http_app + "/pdf?doc=" + source["doc"]) as resp:
        assert resp.read() == raw
    with urlopen(
        http_app + "/preview?doc=" + source["doc"] + "&page=" + str(source["page"])
    ) as resp:
        assert resp.read().startswith(b"\x89PNG")


def test_prior_topic_selects_older_turn_and_second_reference(
    offline_engine, monkeypatch
):
    """Follow-ups may repeat the previous topic and its second citation. / Câu hỏi tiếp nối có thể nhắc lại chủ đề cũ và trích dẫn thứ hai."""
    engine, fake = offline_engine
    doc = "b" * 64
    insert(engine, doc, {1: "Nhiệm vụ và phụ lục.", 2: "Nhiệm vụ tại đơn vị."})
    from types import SimpleNamespace

    texts = iter(
        [
            "Nhiệm vụ tập huấn [2].",
            "Phương hướng phát triển [1].",
            "Chi tiết tập huấn [1].",
        ]
    )

    def chat(**options):
        return iter(
            [
                SimpleNamespace(
                    message=SimpleNamespace(content=next(texts)),
                    done=True,
                    done_reason="stop",
                )
            ]
        )

    monkeypatch.setattr(fake, "chat", chat)
    session = qa_fast.new_session()
    first = call(engine, session, "Nhiệm vụ tập huấn gồm những gì?")
    second = call(engine, session, "Phương hướng phát triển?")
    assert second["parent"] is None
    follow = call(engine, session, "Giải thích nhiệm vụ đó")
    assert follow["parent"] == first["id"]
    assert first["sources"][1]["number"] == 2
    assert follow["sources"][0]["number"] == 1
    assert follow["sources"][0]["id"] == first["sources"][1]["id"]


def test_double_submit_from_two_clients(http_app, sample_pdf):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    def post(path, raw):
        with urlopen(
            Request(http_app + path, raw, headers={"X-Local-RAG": "1"})
        ) as response:
            return [json.loads(line) for line in response][-1]

    raw = sample_pdf
    post("/api/index?name=test.pdf&mode=auto", raw)
    session = post("/api/new", b"{}")["value"]
    payload = json.dumps(dict(session=session, after=0, question="Hạn nộp?")).encode()
    barrier = Barrier(2)

    def submit():
        barrier.wait()
        return post("/api/ask", payload)

    with ThreadPoolExecutor(2) as pool:
        both = [pool.submit(submit) for _ in range(2)]
        assert sorted(f.result()["event"] for f in both) == ["error", "result"]
    assert (
        len(post("/api/history", json.dumps(dict(session=session)).encode())["value"])
        == 1
    )
