"""Read a document's own number ("Số: 6256/QĐ-BQP") from its header block into version metadata.
Đọc số hiệu của chính văn bản ("Số: 6256/QĐ-BQP") từ khối đầu văn bản vào metadata phiên bản."""
import json
import re
import sqlite3

# One-time backfill marker for libraries indexed before this step. / Dấu điền bù một lần cho thư viện nạp trước bước này.
BACKFILL_KEY = "document_number_v1"
PREFIX = re.compile(r"^\s*(?:số|so)\s*[:.]?\s*", re.I)


def normalize(raw):
    """'Số 143 -  - KH/BTGDVTW' → '143-KH/BTGDVTW'; None when no code. / Chuẩn hóa số hiệu; None nếu không có."""
    # Only a line that starts with "Số" is the document's own number; "số 18-NQ/TW còn..." cites another.
    # Chỉ dòng bắt đầu bằng "Số" là số hiệu của chính văn bản; "số 18-NQ/TW còn..." là nhắc văn bản khác.
    if not PREFIX.match(raw or "") or not re.match(r"\s*S", raw):
        return None
    text = PREFIX.sub("", raw)
    text = re.sub(r"\s*-\s*", "-", text)
    text = re.sub(r"-{2,}", "-", text)
    match = re.match(r"\d+[\w./-]*", text)
    if not match:
        return None
    code = match[0].strip("-./")
    # A bare number is a page or list mark, not a document code. / Số trơn là số trang hoặc mục, không phải số hiệu.
    return code if re.search(r"[^\W\d_]", code) else None


def header_number(db, version):
    """Number from the first 'Số / ký hiệu' block on page 1. / Số hiệu từ khối 'Số / ký hiệu' đầu tiên ở trang 1."""
    for (raw,) in db.execute(
            "SELECT raw FROM chunks WHERE version=? AND page=1 "
            "AND json_extract(evidence,'$.block_role')='document_number' ORDER BY id", (version,)):
        code = normalize(raw)
        if code:
            return code
    return None


def record_number(db, version):
    """Store the header number unless metadata already has one; call inside the caller's transaction.
    Ghi số hiệu khi metadata chưa có; gọi trong giao dịch của bên gọi."""
    row = db.execute("SELECT metadata FROM versions WHERE id=?", (version,)).fetchone()
    metadata = json.loads(row[0] or "{}") if row else None
    if metadata is None or metadata.get("document_number") or metadata.get("number"):
        return None
    code = header_number(db, version)
    if code:
        metadata["document_number"] = code
        db.execute("UPDATE versions SET metadata=? WHERE id=?", (json.dumps(metadata, ensure_ascii=False), version))
    return code


def backfill(db):
    """Fill numbers for READY versions once per library. / Điền số hiệu cho các phiên bản READY một lần cho mỗi thư viện."""
    try:
        if db.execute("SELECT 1 FROM database_state WHERE key=?", (BACKFILL_KEY,)).fetchone():
            return
        versions = [vid for (vid,) in db.execute("SELECT id FROM versions WHERE status='READY'")]
    except sqlite3.OperationalError:
        return  # Schema not created yet. / Chưa có schema.
    with db:
        for vid in versions:
            record_number(db, vid)
        db.execute("INSERT OR REPLACE INTO database_state VALUES(?,1)", (BACKFILL_KEY,))
