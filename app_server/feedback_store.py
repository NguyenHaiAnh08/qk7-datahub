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
# Columns added in 4.1.0; 4.0.9 databases gain them in place, keeping every row.
# Cột thêm ở 4.1.0; CSDL 4.0.9 được thêm cột tại chỗ, giữ nguyên mọi dòng.
#   turn_metrics/sources: JSON or NULL when not measured. / JSON hoặc NULL khi không đo được.
#   bundle: outbox file the row was packed into. / tệp gửi đi mà dòng đã được đóng gói vào.
#   sent: time GitHub confirmed that file. / thời điểm GitHub xác nhận tệp đó.
COLUMNS = {"turn_metrics": "TEXT", "sources": "TEXT", "bundle": "TEXT", "sent": "TEXT"}


def _connect(root):
    """Open the report database, creating or upgrading it. / Mở CSDL báo cáo, tạo mới hoặc nâng cấp."""
    db = sqlite3.connect(root / "feedback.sqlite3", timeout=10)
    db.execute(SCHEMA)
    have = {row[1] for row in db.execute("PRAGMA table_info(reports)")}
    for name, kind in COLUMNS.items():
        if name not in have:
            db.execute(f"ALTER TABLE reports ADD COLUMN {name} {kind}")
    db.commit()
    return db


def _json(value):
    return None if value is None else json.dumps(value, ensure_ascii=False, sort_keys=True)


def record(root, *, user, job, question, answer, model, note="", turn_metrics=None, sources=None):
    """Store one report; reporting the same answer again updates it and queues it to be sent again.
    Lưu một báo cáo; báo lại cùng câu trả lời thì cập nhật và đưa vào hàng gửi lại."""
    if not question.strip() or not answer.strip():
        raise ValueError("Chỉ báo cáo được câu trả lời đã hoàn tất.")
    created = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with closing(_connect(root)) as db, db:
        db.execute("""INSERT INTO reports(created, user, job, question, answer, model, note, turn_metrics, sources)
                      VALUES(?,?,?,?,?,?,?,?,?)
                      ON CONFLICT(job) DO UPDATE SET note=excluded.note, created=excluded.created,
                          turn_metrics=COALESCE(excluded.turn_metrics, turn_metrics),
                          sources=COALESCE(excluded.sources, sources), bundle=NULL, sent=NULL""",
                   (created, user, job, question, answer, model, (note or "").strip()[:NOTE_LIMIT],
                    _json(turn_metrics), _json(sources)))
        return db.execute("SELECT COUNT(*) FROM reports").fetchone()[0]


def count(root):
    """Number of stored reports. / Số báo cáo đã lưu."""
    return counts(root)[0]


def counts(root):
    """(total, unsent) report counts. / Số báo cáo (tổng, chưa gửi)."""
    if not (root / "feedback.sqlite3").is_file():
        return 0, 0
    with closing(_connect(root)) as db:
        return db.execute("SELECT COUNT(*), COUNT(*) - COUNT(sent) FROM reports").fetchone()


def _rows(db, where, args=()):
    db.row_factory = sqlite3.Row
    rows = [dict(row) for row in db.execute(
        "SELECT id, job, created, user, question, answer, model, note, turn_metrics, sources FROM reports "
        f"WHERE {where} ORDER BY id", args)]
    for row in rows:
        for field in ("turn_metrics", "sources"):
            row[field] = json.loads(row[field]) if row[field] else None
    return rows


def export(root):
    """All reports as JSON Lines, oldest first (local download). / Toàn bộ báo cáo dạng JSON Lines, cũ trước (tải tại máy)."""
    if not (root / "feedback.sqlite3").is_file():
        return b""
    with closing(_connect(root)) as db:
        rows = _rows(db, "1")
    keep = ("created", "user", "question", "answer", "model", "note", "turn_metrics", "sources")
    return "".join(json.dumps({k: row[k] for k in keep}, ensure_ascii=False) + "\n"
                   for row in rows).encode("utf-8")


def pending_bundles(root):
    """Names of packed but unconfirmed outbox files, oldest first. / Tên tệp đã đóng gói nhưng chưa được xác nhận, cũ trước."""
    if not (root / "feedback.sqlite3").is_file():
        return []
    with closing(_connect(root)) as db:
        return [row[0] for row in db.execute(
            "SELECT bundle FROM reports WHERE bundle IS NOT NULL AND sent IS NULL GROUP BY bundle ORDER BY MIN(id)")]


def pack(root, build):
    """Pack every unsent, unpacked row: build(rows) returns the file name; rows are tagged with it atomically.
    Đóng gói các dòng chưa gửi, chưa đóng gói: build(rows) trả tên tệp; các dòng được gắn tên đó trong một giao dịch."""
    if not (root / "feedback.sqlite3").is_file():
        return None
    with closing(_connect(root)) as db, db:
        rows = _rows(db, "bundle IS NULL AND sent IS NULL")
        if not rows:
            return None
        name = build(rows)
        db.executemany("UPDATE reports SET bundle=? WHERE id=? AND bundle IS NULL", [(name, row["id"]) for row in rows])
        return name


def unpack(root, bundle):
    """Release an unsent bundle's rows so they are packed again. / Gỡ các dòng của tệp chưa gửi để đóng gói lại."""
    with closing(_connect(root)) as db, db:
        db.execute("UPDATE reports SET bundle=NULL WHERE bundle=? AND sent IS NULL", (bundle,))


def mark_sent(root, bundle):
    """Mark a bundle's rows as sent, only after GitHub confirmed it. / Đánh dấu đã gửi, chỉ sau khi GitHub xác nhận."""
    sent = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with closing(_connect(root)) as db, db:
        db.execute("UPDATE reports SET sent=? WHERE bundle=? AND sent IS NULL", (sent, bundle))
