"""Wrong-answer reports kept beside the library for later evaluation.
Lưu báo cáo trả lời sai cạnh kho dữ liệu để đánh giá về sau."""
import json
import sqlite3
from contextlib import closing
from datetime import datetime, timezone

NOTE_LIMIT = 2000   # Characters kept from a user's note. / Số ký tự ghi chú được giữ.
SCHEMA = """CREATE TABLE IF NOT EXISTS reports(
    id INTEGER PRIMARY KEY, created TEXT NOT NULL, user TEXT NOT NULL, job TEXT NOT NULL UNIQUE,
    question TEXT NOT NULL, answer TEXT NOT NULL, model TEXT, note TEXT NOT NULL DEFAULT '')"""


def _connect(root):
    """Open the report database, creating it on first use. / Mở CSDL báo cáo, tạo khi dùng lần đầu."""
    db = sqlite3.connect(root / "feedback.sqlite3", timeout=10)
    db.execute(SCHEMA)
    return db


def record(root, *, user, job, question, answer, model, note=""):
    """Store one report; reporting the same answer again updates its note. / Lưu một báo cáo; báo lại cùng câu trả lời thì cập nhật ghi chú."""
    if not question.strip() or not answer.strip():
        raise ValueError("Chỉ báo cáo được câu trả lời đã hoàn tất.")
    created = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with closing(_connect(root)) as db, db:
        db.execute("""INSERT INTO reports(created, user, job, question, answer, model, note) VALUES(?,?,?,?,?,?,?)
                      ON CONFLICT(job) DO UPDATE SET note=excluded.note, created=excluded.created""",
                   (created, user, job, question, answer, model, (note or "").strip()[:NOTE_LIMIT]))
        return db.execute("SELECT COUNT(*) FROM reports").fetchone()[0]


def count(root):
    """Number of stored reports. / Số báo cáo đã lưu."""
    if not (root / "feedback.sqlite3").is_file():
        return 0
    with closing(_connect(root)) as db:
        return db.execute("SELECT COUNT(*) FROM reports").fetchone()[0]


def export(root):
    """All reports as JSON Lines, oldest first. / Toàn bộ báo cáo dạng JSON Lines, cũ trước."""
    if not (root / "feedback.sqlite3").is_file():
        return b""
    with closing(_connect(root)) as db:
        db.row_factory = sqlite3.Row
        rows = db.execute("SELECT created, user, question, answer, model, note FROM reports ORDER BY id")
        return "".join(json.dumps(dict(row), ensure_ascii=False) + "\n" for row in rows).encode("utf-8")
