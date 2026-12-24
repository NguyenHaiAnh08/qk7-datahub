"""Resolve short follow-ups against a recent, still-authorized citation. / Giải đáp câu nối ngắn theo dẫn nguồn gần đây còn quyền đọc."""
import json
import os
import re
import sqlite3
from pathlib import Path
from time import time

from query_helpers import named_document


FOLLOW_UP = re.compile(
    r"\b(?:nói rõ hơn|tiếp tục|nội dung trên|(?:văn bản|tài liệu|đơn vị|cơ quan|"
    r"người|ông|bà|tổ chức|quyết định) (?:này|đó|ấy))\b", re.I
)
TTL = 3600


def _prepare(db):
    db.execute("""CREATE TABLE IF NOT EXISTS session_context(
        owner TEXT PRIMARY KEY, expires INTEGER, payload TEXT NOT NULL)""")


def remember(db, owner, question, answer, ids, *, versions=None, now=None):
    """Store bounded retrieval hints separately from the conversation transcript. / Lưu gợi ý truy xuất có giới hạn riêng với bản ghi hội thoại."""
    _prepare(db)
    now = int(time()) if now is None else now
    db.execute("DELETE FROM session_context WHERE expires<=? OR owner=?", (now, owner))
    if not ids or len(set(ids)) > 32:
        return
    # Candidate names must occur in the answer and will be checked against live evidence. / Tên ứng viên phải có trong đáp án và được đối chiếu lại bằng chứng hiện hành.
    prose = answer.partition("Tài liệu đã dùng")[0][:1600]
    words = re.findall(r"[^\W\d_]+|[^\w\s]", prose)
    groups, current = [], []
    for word in [*words, "."]:
        if word.istitle():
            current.append(word)
        else:
            if 2 <= len(current) <= 8:
                groups.append(" ".join(current))
            current = []
    payload = [question[:400], json.dumps(list(dict.fromkeys(ids))), groups[:12], versions or {}]
    db.execute("INSERT INTO session_context VALUES(?,?,?)", (owner, now + TTL, json.dumps(payload)))


def recall(db, owner, *, now=None):
    """Expired or legacy undated turns cannot influence a new retrieval. / Lượt cũ hết hạn hoặc thiếu ngày không được tác động truy xuất mới."""
    _prepare(db)
    row = db.execute("SELECT payload FROM session_context WHERE owner=? AND expires>?",
                     (owner, int(time()) if now is None else now)).fetchone()
    return json.loads(row[0]) if row else None


def session_question(question, last, kho, scope):
    """Resolve a follow-up only when every cited chunk remains visible. / Chỉ diễn giải câu hỏi nối khi mọi đoạn được dẫn vẫn có quyền xem."""
    if not (last and kho and scope and FOLLOW_UP.search(question)) or named_document(question, scope):
        return question
    previous, payload, *context = last
    ids = json.loads(payload)
    rows = kho.chunks(ids, scope)
    if not ids or set(rows) != set(ids):
        return question
    versions = {row["version"] for row in rows.values()}
    if len(versions) != 1:
        return question
    source = scope[next(iter(versions))]
    if context and context[1] and any(context[1].get(str(cid)) != rows[cid]["version"] for cid in ids):
        return question
    names = [name for name in (context[0] if context else ())
             if any(name in " ".join(row["raw"].split()) for row in rows.values())]
    entity = f" Chủ thể: {names[0]}." if len(set(names)) == 1 else ""
    return f"Tài liệu {source.get('name') or source['doc']}.{entity} Câu trước: {previous}\nCâu tiếp theo: {question}"


def open_history(a):
    """Open the per-data-folder turn history. / Mở lịch sử lượt hỏi theo thư mục dữ liệu."""
    history_path = os.getenv("RAG_FLOW_HISTORY")
    if not history_path:
        data = Path(json.loads(a.config.read_text(encoding="utf-8"))["data"])
        folder = (a.config.resolve().parent / data).resolve()
        folder.mkdir(parents=True, exist_ok=True)
        history_path = folder / "phien.sqlite3"
    history = sqlite3.connect(history_path)
    history.execute("CREATE TABLE IF NOT EXISTS turns(owner,question,answer,sources)")
    return history


def save_turn(history, owner, question, answer, ids, publication_rows):
    """Save the original question, final answer and source IDs for follow-ups, then close.
    Lưu câu hỏi gốc, câu trả lời cuối và ID đoạn để câu nối tiếp tham chiếu, rồi đóng kết nối."""
    with history:
        history.execute("INSERT INTO turns VALUES(?,?,?,?)", (owner, question, answer, json.dumps(ids)))
        remember(history, owner, question, answer, ids,
                 versions={cid: row["version"] for cid, row in publication_rows.items() if cid in ids})
    history.close()
