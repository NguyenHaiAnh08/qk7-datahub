"""Wrong-answer reports: capture, upgrade, scrubbing and sending through a fake GitHub CLI.
Báo sai: thu thập, nâng cấp CSDL, làm sạch và gửi qua GitHub CLI giả (không gọi mạng)."""
import json
import sqlite3
import subprocess
import sys
import threading
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app_server import feedback_capture, feedback_github, feedback_report, feedback_store  # noqa: E402

REPO = feedback_github.REPO
TAG = feedback_github.TAG


class FakeGh:
    """Simulates gh for the commands the sender uses. / Giả lập gh cho các lệnh bộ gửi dùng."""
    def __init__(self):
        self.logged_in, self.push, self.online = True, True, True
        self.release = None            # None or {"prerelease": bool, "assets": {name: bytes}}
        self.drop_after_upload = 0     # Times the confirmation read goes offline. / Số lần mất mạng khi đọc xác nhận.
        self.calls, self.gate = [], None

    def __call__(self, argv, **kwargs):
        assert argv[0] == "gh.exe" and kwargs["env"]["GH_HOST"] == "github.com" and kwargs["env"]["GH_PROMPT_DISABLED"] == "1"
        args = argv[1:]
        self.calls.append(args)
        if self.gate:
            self.gate.wait(5)
        def done(code=0, out="", err=""):
            return subprocess.CompletedProcess(argv, code, out, err)
        if not self.online:
            return done(1, err="error connecting to api.github.com")
        if args[:2] == ["auth", "status"]:
            return done() if self.logged_in else done(1, err="You are not logged into any GitHub hosts. Run gh auth login")
        if args[0] == "api":
            assert args[1] == f"repos/{REPO}"
            return done(out="true\n" if self.push else "false\n")
        assert args[1] in ("view", "create", "upload") and args[2] == TAG and REPO in args
        if args[1] == "create":
            assert "--prerelease" in args and "--latest=false" in args
            if self.release:
                return done(1, err="a release with the same tag name already exists")
            self.release = {"prerelease": True, "assets": {}}
            return done()
        if self.release is None:
            return done(1, err="release not found")
        if args[1] == "upload":
            path = Path(args[3])
            if path.name in self.release["assets"]:
                return done(1, err=f"asset under the same name already exists: [{path.name}]")
            self.release["assets"][path.name] = path.read_bytes()
            if self.drop_after_upload:
                self.drop_after_upload -= 1
                self.online = False
            return done()
        if "isPrerelease" in args:
            return done(out="true\n" if self.release["prerelease"] else "false\n")
        return done(out="".join(name + "\n" for name in self.release["assets"]))


@pytest.fixture
def gh(monkeypatch):
    fake = FakeGh()
    monkeypatch.setattr(feedback_github.subprocess, "run", fake)
    monkeypatch.setitem(feedback_report._state, "state", "idle")
    for key in ("error", "message", "file"):
        monkeypatch.setitem(feedback_report._state, key, None)
    return fake


def send(root):
    feedback_report.export(root, gh="gh.exe")
    feedback_report._thread.join(10)
    return feedback_report.status(root)


def report(root, job="j1", note="", text="Thưa đồng chí, 1.200 công trình.\n", **extra):
    return feedback_report.record(root, {"id": job, "name": "Có bao nhiêu công trình xanh?", "text": text,
                                         "generator": "qwen3.5/4b", **extra}, "local", note)


def test_v409_database_is_upgraded_in_place_without_losing_rows(tmp_path):
    with sqlite3.connect(tmp_path / "feedback.sqlite3") as db:
        db.execute(feedback_store.SCHEMA)
        db.execute("INSERT INTO reports(created,user,job,question,answer,model,note) VALUES('2026-12-01','local','old','Hỏi?','Đáp.',NULL,'cũ')")
    db.close()
    assert feedback_store.counts(tmp_path) == (1, 1)
    assert report(tmp_path) == 2
    rows = [json.loads(line) for line in feedback_store.export(tmp_path).decode().splitlines()]
    assert rows[0]["note"] == "cũ" and rows[0]["turn_metrics"] is None and rows[0]["sources"] is None


def test_turn_metrics_follow_contract_and_missing_values_stay_null(tmp_path):
    metrics = {"schema": 1, "outcome": "ready", "total_s": 3.5, "first_char_s": None, "secret": "x"}
    report(tmp_path, turn_metrics=metrics)
    report(tmp_path, job="j2")
    rows = [json.loads(line) for line in feedback_store.export(tmp_path).decode().splitlines()]
    assert rows[0]["turn_metrics"]["total_s"] == 3.5 and rows[0]["turn_metrics"]["first_char_s"] is None
    assert "secret" not in rows[0]["turn_metrics"] and set(rows[0]["turn_metrics"]) == set(feedback_capture.METRIC_FIELDS)
    assert rows[0]["turn_metrics"]["prompt_tokens"] is None   # Missing field: null, never 0. / Thiếu: null, không 0.
    assert rows[1]["turn_metrics"] is None


def test_retrieved_sources_come_from_the_saved_turn_without_folders(tmp_path):
    answer = "Thưa đồng chí, 1.200 công trình."
    with sqlite3.connect(tmp_path / "phien.sqlite3") as db:
        db.execute("CREATE TABLE turns(owner,question,answer,sources)")
        db.execute("INSERT INTO turns VALUES('s','Có bao nhiêu công trình xanh?',?,?)", (answer, json.dumps([7, 3, 99])))
    db.close()
    with sqlite3.connect(tmp_path / "index.sqlite3") as db:
        db.execute("CREATE TABLE versions(id INTEGER PRIMARY KEY, name TEXT)")
        db.execute("CREATE TABLE chunks(id INTEGER PRIMARY KEY, version INTEGER, page INTEGER, raw TEXT)")
        db.execute(r"INSERT INTO versions VALUES(2, 'C:\Users\an\Tai lieu\bao_cao.pdf')")
        db.executemany("INSERT INTO chunks VALUES(?,?,?,?)", [(7, 2, 4, "Đoạn bảy " * 200), (3, 2, 1, "Đoạn ba")])
    db.close()
    report(tmp_path, text=answer + "\n")
    row = json.loads(feedback_store.export(tmp_path).decode())
    assert [(s["rank"], s["chunk"], s["page"], s["name"]) for s in row["sources"]] == [(1, 7, 4, "bao_cao.pdf"), (2, 3, 1, "bao_cao.pdf")]
    assert len(row["sources"][0]["excerpt"]) == feedback_capture.EXCERPT_LIMIT
    assert feedback_capture.retrieved_sources(tmp_path, "khác", "câu khác") is None
    # A "not found" answer cites nothing, yet the passages it saw are kept. / Câu "chưa tìm thấy" không dẫn gì nhưng vẫn giữ các đoạn đã xem.
    with sqlite3.connect(tmp_path / "phien.sqlite3") as db:
        db.execute("INSERT INTO turns VALUES('s','Hỏi?','Chưa tìm thấy.','[]')")
    db.close()
    assert feedback_capture.retrieved_sources(tmp_path, "Hỏi?", "Chưa tìm thấy.\n") == []
    seen = feedback_capture.retrieved_sources(tmp_path, "Hỏi?", "Chưa tìm thấy.\n", retrieved=[3, 7, 3, 99])
    assert [(s["chunk"], s["cited"]) for s in seen] == [(3, False), (7, False)]
    assert [s["cited"] for s in feedback_capture.retrieved_sources(tmp_path, "x", "không lưu", retrieved=[7])] == [None]


def test_sent_file_has_no_paths_account_names_or_emails(tmp_path, gh, monkeypatch):
    monkeypatch.setattr(feedback_report, "_names", lambda: ["vanan"])
    report(tmp_path, note=r"Xem C:\Users\vanan\Desktop\a.pdf và \\may\chia\b.pdf, mail an.b@vi-du.vn, /home/vanan/x")
    assert send(tmp_path)["state"] == "sent"
    data = next(iter(gh.release["assets"].values())).decode()
    for leak in ("vanan", "Users", "@vi-du.vn", "\\\\may", "/home", '"user"', "local"):
        assert leak not in data
    assert "[đường dẫn]" in data and "[email]" in data


def test_send_creates_a_prerelease_never_latest_and_marks_sent_only_when_confirmed(tmp_path, gh):
    report(tmp_path)
    status = send(tmp_path)
    assert status["state"] == "sent" and status["unsent"] == 0 and status["total"] == 1 and status["error"] is None
    assert status["public"] is True and status["destination"].endswith(f"{REPO}/releases") and not status["can_send"]
    creates = [c for c in gh.calls if c[:2] == ["release", "create"]]
    assert len(creates) == 1 and "--prerelease" in creates[0] and "--latest=false" in creates[0]
    assert not any(arg in ("--latest", "--latest=true") for call in gh.calls for arg in call)
    assert Path(status["file"]).is_file()
    assert send(tmp_path)["message"] == "Không có báo cáo mới để gửi." and len(gh.release["assets"]) == 1


def test_offline_keeps_reports_and_retry_sends_the_same_file_once(tmp_path, gh):
    report(tmp_path)
    gh.online = False
    status = send(tmp_path)
    assert (status["state"], status["error"], status["unsent"], status["can_send"]) == ("error", "offline", 1, True)
    assert Path(status["file"]).is_file() and "giữ tại máy" in status["message"]
    gh.online = True
    report(tmp_path, job="j2")                       # New report between attempts. / Báo cáo mới giữa hai lần.
    status = send(tmp_path)
    assert status["state"] == "sent" and status["unsent"] == 0 and len(gh.release["assets"]) == 2


def test_lost_confirmation_is_retried_without_a_duplicate(tmp_path, gh):
    report(tmp_path)
    gh.drop_after_upload = 1
    status = send(tmp_path)
    assert status["state"] == "error" and status["unsent"] == 1   # Uploaded but not confirmed. / Đã tải nhưng chưa xác nhận.
    gh.online = True
    assert send(tmp_path)["state"] == "sent" and len(gh.release["assets"]) == 1


@pytest.mark.parametrize("setup, code", [
    (lambda g: setattr(g, "logged_in", False), "not_logged_in"),
    (lambda g: setattr(g, "push", False), "no_permission"),
    (lambda g: setattr(g, "release", {"prerelease": False, "assets": {}}), "release_not_prerelease"),
])
def test_refused_sends_export_a_local_file_and_say_why(tmp_path, gh, setup, code):
    report(tmp_path)
    setup(gh)
    status = send(tmp_path)
    assert (status["state"], status["error"], status["unsent"]) == ("error", code, 1)
    assert status["message"] == feedback_report.MESSAGES[code] and Path(status["file"]).is_file()
    assert not (gh.release or {}).get("assets")


def test_missing_gh_exports_locally(tmp_path, gh, monkeypatch):
    monkeypatch.setattr(feedback_github, "find_gh", lambda: None)
    report(tmp_path)
    feedback_report.export(tmp_path)
    feedback_report._thread.join(10)
    status = feedback_report.status(tmp_path)
    assert status["error"] == "gh_missing" and Path(status["file"]).is_file() and not gh.calls


def test_pressing_twice_runs_one_send(tmp_path, gh):
    report(tmp_path)
    gh.gate = threading.Event()
    first = feedback_report.export(tmp_path, gh="gh.exe")
    thread = feedback_report._thread
    second = feedback_report.export(tmp_path, gh="gh.exe")
    assert first["state"] == second["state"] == "sending" and not second["can_send"]
    assert feedback_report._thread is thread
    gh.gate.set()
    thread.join(10)
    assert feedback_report.status(tmp_path)["state"] == "sent" and len(gh.release["assets"]) == 1


def test_reporting_again_after_send_queues_the_update(tmp_path, gh):
    report(tmp_path)
    send(tmp_path)
    report(tmp_path, note="Thêm ghi chú")
    assert feedback_store.counts(tmp_path) == (1, 1)
    assert send(tmp_path)["unsent"] == 0 and len(gh.release["assets"]) == 2


def test_lost_outbox_file_is_repacked(tmp_path, gh):
    report(tmp_path)
    gh.online = False
    Path(send(tmp_path)["file"]).unlink()
    gh.online = True
    assert send(tmp_path)["state"] == "sent" and feedback_store.counts(tmp_path) == (1, 0)


def test_http_routes_keep_contract_and_stay_local(tmp_path, gh, monkeypatch):
    """Live handler: old POST /api/feedback, status shape, confirmation, remote refusal. / Kiểm tra route thật."""
    import http.client
    from http.server import ThreadingHTTPServer
    from app_server import app_http, app_state
    from app_server.app_access import Principal

    monkeypatch.setattr(app_state, "data_root", tmp_path, raising=False)
    monkeypatch.setitem(app_state.jobs, "a" * 32, {"id": "a" * 32, "status": "ready", "name": "Hỏi?", "text": "Đáp.\n",
                                                  "turn_metrics": {"schema": 1, "outcome": "ready", "total_s": 2.0}})
    monkeypatch.setattr(feedback_github, "find_gh", lambda: "gh.exe")
    server = ThreadingHTTPServer(("127.0.0.1", 0), app_http.Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    host = f"127.0.0.1:{server.server_address[1]}"

    def call(method, path, body=None):
        conn = http.client.HTTPConnection(host, timeout=10)
        data = json.dumps(body).encode() if body is not None else None
        conn.request(method, path, data, {"Origin": "http://" + host, "X-RAG": "1", "Content-Type": "application/json"})
        reply = conn.getresponse()
        return reply.status, json.loads(reply.read())
    try:
        assert call("POST", "/api/feedback", {"job": "a" * 32, "note": "sai"}) == (200, {"saved": True, "count": 1})
        code, status = call("GET", "/api/feedback/status")
        assert code == 200 and set(status) == {"total", "unsent", "state", "error", "message", "destination", "public",
                                               "can_send", "file"}
        assert (status["total"], status["unsent"], status["state"], status["can_send"]) == (1, 1, "idle", True)
        assert call("POST", "/api/feedback/export", {})[0] == 400       # No confirmation. / Chưa xác nhận.
        assert call("POST", "/api/feedback/export", {"confirm": True})[1]["state"] == "sending"
        feedback_report._thread.join(10)
        assert call("GET", "/api/feedback/status")[1]["state"] == "sent"
        row = json.loads(next(iter(gh.release["assets"].values())))
        assert row["turn_metrics"]["total_s"] == 2.0 and row["turn_metrics"]["first_char_s"] is None

        class Lan:   # Remote read-only listener. / Truy cập từ xa chỉ đọc.
            def principal(self, header): return Principal("lan:an", ("noi-bo",))
            def admit(self, key, limit): return True
        server.lan_access = Lan()
        assert call("GET", "/api/feedback/status")[0] == 403
        assert call("POST", "/api/feedback/export", {"confirm": True})[0] == 403
    finally:
        server.shutdown()
        server.server_close()


@pytest.mark.parametrize("failure, code", [
    (sqlite3.OperationalError("database is locked"), "store_failed"),
    (json.JSONDecodeError("hỏng", "{", 0), "unexpected"),
    (RuntimeError("bất ngờ"), "unexpected"),
])
def test_any_failure_ends_sending_with_a_code_and_can_retry(tmp_path, gh, monkeypatch, failure, code):
    report(tmp_path)
    def boom(*args):
        raise failure
    monkeypatch.setattr(feedback_store, "pending_bundles", boom)
    status = send(tmp_path)
    assert (status["state"], status["error"], status["can_send"]) == ("error", code, True)
    assert status["message"] == feedback_report.MESSAGES[code]
    monkeypatch.undo()
    monkeypatch.setattr(feedback_github.subprocess, "run", gh)
    assert send(tmp_path)["state"] == "sent"          # The button works again. / Nút bấm lại được.


def test_account_names_are_replaced_only_as_whole_words(monkeypatch):
    monkeypatch.setattr(feedback_report.getpass, "getuser", lambda: "anh")
    monkeypatch.setenv("USERNAME", "admin")
    monkeypatch.setenv("USER", "user")
    monkeypatch.setenv("COMPUTERNAME", "Minh")
    monkeypatch.setattr(feedback_report.Path, "home", classmethod(lambda cls: Path("C:/Users/vanan")))
    names = feedback_report._names()
    assert set(names) == {"Minh", "vanan"}             # Short and generic names are skipped. / Bỏ tên ngắn và tên chung.
    text = "Thưa anh, ông Minh và Thanh Minh Khánh gửi user admin; vanandoc khác vanan. Hỏi minh bạch?"
    assert feedback_report.scrub(text, names) == ("Thưa anh, ông [người dùng] và Thanh [người dùng] Khánh gửi user admin; "
                                                  "vanandoc khác [người dùng]. Hỏi minh bạch?")
    assert feedback_report.scrub("Thanh Khánh, anh ấy, administrator", names) == "Thanh Khánh, anh ấy, administrator"
    assert feedback_report.scrub(r"C:\Users\anh\a.pdf", names) == "[đường dẫn]"
