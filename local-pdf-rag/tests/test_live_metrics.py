from contextlib import closing
import sqlite3
from types import SimpleNamespace

from app_server import app_state as app


def sample(seconds, cpu, io, ram, at):
    return dict(seconds=seconds, cpu_seconds=cpu, io=io, ram=ram, sampled_at=at)


def test_metric_invocations_overlap_and_finish_independently(monkeypatch):
    monkeypatch.setattr(app, "gpu", 5)
    job = dict(status="running", rows={}, dev=True)
    for invocation, start in ((1, 100), (2, 101)):
        app.record(job, dict(kind="stage", label="OCR", invocation=invocation, started_at=start,
                             worker=sample(start-100, 0, 0, 10, start)))
    monkeypatch.setattr(app, "gpu", 31)
    app.record(job, dict(kind="sample", worker=sample(2, .5, 4, 30, 102)))
    first, second = job["runs"]["OCR"]
    assert (first["status"], second["status"]) == ("running", "running")
    assert (first["cpu"], second["cpu"]) == (25, 50)
    assert first["ram"] == 30 and first["gpu"] == 31 and first["io"] == 4
    app.record(job, dict(kind="metric", label="OCR", invocation=2, seconds=1, cpu=50, io=4, ram=20, ok=True))
    assert first["status"] == "running" and second["status"] == "done"
    assert job["rows"]["OCR"]["ram"] == 30
    assert "runs" not in app.public_job(job)
    assert app.public_job(job, include_runs=True)["runs"]["OCR"][1]["status"] == "done"
    app.finish_metrics(job, False)
    assert first["status"] == "failed"
    assert job["rows"]["OCR"]["count"] == 2


def install_job(monkeypatch, tmp_path, state):
    path = tmp_path / "index.sqlite3"
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("CREATE TABLE versions (id INTEGER, status TEXT, acl TEXT)")
        db.execute("INSERT INTO versions VALUES(1,?,?)", (state.upper(), '["noi-bo"]'))
    job = dict(id="doc-1", dev=True, status=state, rows={}, runs={})
    monkeypatch.setattr(app, "jobs", {"doc-1":job})
    monkeypatch.setattr(app, "data_root", tmp_path, raising=False)
    monkeypatch.setattr(app, "connect", lambda _: sqlite3.connect(path))
    return job


def test_pause_waits_for_worker_then_keeps_a_separate_row(monkeypatch, tmp_path):
    job = install_job(monkeypatch, tmp_path, "running")
    monkeypatch.setattr(app, "time", SimpleNamespace(time=lambda: 101, perf_counter=lambda: 10))
    job["worker"] = sample(5, 1, 3, 20, 100)
    assert app.control_read("1", "pause") == {"status":"pausing"}
    assert job["runs"][app.PAUSE_STAGE][0]["status"] == "running"
    app.record(job, dict(kind="stage", label="Checkpoint", invocation=1, started_at=102,
                         worker=sample(7, 2, 4, 25, 102)))
    assert job["stage"] == app.PAUSE_STAGE
    app.record(job, dict(kind="metric", label="Checkpoint", invocation=1, seconds=.1, cpu=1, ram=25, io=1, ok=True))
    app.record(job, dict(kind="finished", worker=sample(8, 3, 6, 30, 103)))
    monkeypatch.setattr(app, "time", SimpleNamespace(time=lambda: 103, perf_counter=lambda: 12))
    app.finish_metrics(job, True)
    row = job["rows"][app.PAUSE_STAGE]
    assert row["seconds"] == 2 and row["count"] == 1 and row["errors"] == 0
    assert row["ram"] == 30 and row["io"] == 3
    with closing(sqlite3.connect(tmp_path/"index.sqlite3")) as db:
        assert db.execute("SELECT status FROM versions").fetchone() == ("PAUSED",)


def test_pause_queued_job_records_without_waiting_for_worker(monkeypatch, tmp_path):
    job = install_job(monkeypatch, tmp_path, "queued")
    assert app.control_read("1", "pause") == {"status":"paused"}
    pause = job["runs"][app.PAUSE_STAGE][0]
    assert pause["status"] == "done" and pause["seconds"] >= 0 and pause["ram"] > 0
    assert not job.get("_live")
