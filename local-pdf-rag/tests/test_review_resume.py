"""Resume a reviewed version by id / Chạy tiếp bản đã xác minh khi gọi đúng mã."""
import sqlite3

import Luong1_Nap_Tai_Lieu.__main__ as runner


def database():
    """Two versions waiting for review / Hai bản đang chờ xác minh."""
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.execute("CREATE TABLE versions(id INTEGER PRIMARY KEY,name,status,error)")
    db.executemany("INSERT INTO versions VALUES(?,?,?,NULL)",
                   [(1, "a.pdf", "NEEDS_REVIEW"), (2, "b.pdf", "NEEDS_REVIEW"), (3, "c.pdf", "QUEUED")])
    return db


def run(monkeypatch, tmp_path, selected):
    """Record which versions the worker opens / Ghi lại các bản worker mở."""
    opened = []
    monkeypatch.setattr("Luong1_Nap_Tai_Lieu.vision.Vision", lambda *a: object())
    monkeypatch.setattr(runner, "Embedder", lambda *a: object())
    monkeypatch.setattr(runner, "run_version", lambda db, root, version, *a: opened.append(version["id"]))
    runner.process(database(), tmp_path, tmp_path, {"embedding": "e"}, selected)
    return opened


def test_selected_review_version_runs(monkeypatch, tmp_path):
    # After review the app asks for this exact version. / Sau xác minh, app gọi đúng bản này.
    assert run(monkeypatch, tmp_path, 1) == [1]


def test_unselected_run_skips_review_versions(monkeypatch, tmp_path):
    # A general run must not reopen versions still awaiting review. / Lượt chạy chung không mở lại bản đang chờ xác minh.
    assert run(monkeypatch, tmp_path, None) == [3]
