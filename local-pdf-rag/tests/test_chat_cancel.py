"""Cancelling a question stops its worker. / Hủy câu hỏi sẽ dừng worker của nó."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app_server import app_state as app


class FakeProc:
    """Stand-in for the flow worker process. / Tiến trình worker giả."""

    def __init__(self):
        self.stopped = False

    def poll(self):
        return 0 if self.stopped else None

    def terminate(self):
        self.stopped = True


def test_cancel_running_and_queued_questions(monkeypatch):
    monkeypatch.setattr(app, "jobs", {})
    owner, other = object(), object()
    running = app.new_job("a" * 32, "Câu hỏi?")
    running.update(status="running", _owner=owner, _proc=FakeProc())
    queued = app.new_job("b" * 32, "Câu khác?")
    queued.update(_owner=owner)
    # Another user cannot cancel it. / Người khác không hủy được.
    assert app.cancel_chat("a" * 32, other) is None and not running["_proc"].stopped
    assert app.cancel_chat("a" * 32, owner)["status"] == "running"
    assert running["_proc"].stopped and running["_cancelled"]
    assert app.cancel_chat("b" * 32, owner)["status"] == "cancelled"
    # Documents are paused, never cancelled here. / Tài liệu dùng tạm dừng, không hủy ở đây.
    app.new_job("doc-1", "a.pdf").update(_owner=owner)
    assert app.cancel_chat("doc-1", owner) is None


def test_cancelled_worker_ends_as_cancelled(monkeypatch, tmp_path):
    """A terminated worker is reported as cancelled, not failed. / Worker bị dừng được báo là đã hủy, không phải lỗi."""
    import subprocess

    monkeypatch.setattr(app, "jobs", {})
    job = app.new_job("c" * 32, "Câu hỏi?")
    job["_cancelled"] = True
    script = tmp_path / "slow.py"
    script.write_text("import time\ntime.sleep(30)\n", encoding="utf-8")
    real = subprocess.Popen
    monkeypatch.setattr(app.subprocess, "Popen", lambda args, **kw: real([sys.executable, str(script)], **kw))
    app.run("c" * 32, "query", [])
    assert job["status"] == "cancelled" and job["stage"] == "Đã hủy" and "_proc" not in job


def test_pause_all_only_touches_matching_documents(monkeypatch):
    """Dev mode pause/resume all. / Dev mode tạm dừng/tiếp tục tất cả."""
    monkeypatch.setattr(app, "jobs", {})
    for version, status in [(1, "running"), (2, "queued"), (3, "ready"), (4, "paused")]:
        app.new_job(f"doc-{version}", f"{version}.pdf")["status"] = status
    app.new_job("d" * 32, "Câu hỏi?")["status"] = "running"
    calls = []

    def control(version, action, dev=False):
        calls.append((version, action))
        if version == "2":
            raise ValueError("Tài liệu đã đổi trạng thái.")

    monkeypatch.setattr(app, "control_read", control)
    assert app.control_all("pause") == {"changed": 1, "skipped": 1}
    assert sorted(calls) == [("1", "pause"), ("2", "pause")]
    calls.clear()
    assert app.control_all("resume") == {"changed": 1, "skipped": 0} and calls == [("4", "resume")]
