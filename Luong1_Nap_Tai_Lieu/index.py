"""Store versioned checkpoints, metadata, FTS5 and HNSW snapshots. / Lưu checkpoint, metadata, FTS5 và ảnh chụp HNSW theo phiên bản."""

import hashlib
import json
import os
import re
import shutil
import sqlite3
import tempfile
from pathlib import Path

from .ingestion_state import PIPELINE_REVISION, initialize

SCHEMA_KEY = "schema_p4_v5"


def local_connect(root):
    """Use WAL so queries can read while workers checkpoint. / Tạo kho WAL để truy vấn vẫn đọc được khi worker ghi checkpoint."""
    root.mkdir(parents=True, exist_ok=True)
    from .transaction_manager import ManagedConnection
    db = sqlite3.connect(root / "index.sqlite3", timeout=30, factory=ManagedConnection)
    db.guard_path = str(root / "write_guard.sqlite3")
    db.row_factory = sqlite3.Row
    # versions lưu mọi lần nạp, active chọn bản phục vụ. pages đánh dấu trang đã ghi xong.
    # chunks giữ nguyên văn, bằng chứng và vector. FTS tra bản chuẩn hóa bằng cùng ID đoạn.
    # Sơ đồ 01 · Bước 7 · Metadata DB · B-tree.
    # SQLite lập chỉ mục theo phiên bản, trang, số hiệu và ngày; ACL nằm trên bản ghi phiên bản.
    db.execute("PRAGMA busy_timeout=30000")
    db.execute("PRAGMA synchronous=FULL")
    # Schema initialization is serialized independently of ingestion. / Tuần tự hóa khởi tạo schema độc lập với quá trình nạp.
    from .ingestion_locks import schema_lock
    try:
        if _schema_ready(db):
            return db
        with schema_lock(root):
            if not _schema_ready(db):
                _initialize_schema(db)
        return db
    except BaseException:
        db.close()
        raise


def connect(root):
    """Use the application writer when available; standalone CLI keeps local guards. / Dùng writer ứng dụng nếu có; CLI riêng giữ khóa cục bộ."""
    from storage.database_client import enabled, WriterConnection
    db=local_connect(root)
    db=WriterConnection(db) if enabled(root) else db
    # Older libraries get their document numbers once. / Thư viện cũ được điền số hiệu văn bản một lần.
    from .document_number import backfill
    backfill(db)
    return db


def _schema_ready(db):
    """Verify the marker and required objects after upgrades. / Kiểm tra dấu nâng cấp và các đối tượng bắt buộc."""
    try:
        return db.execute(
            """SELECT 1 FROM database_state WHERE key=?
               AND EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name='embedding_runs')
               AND EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name='resume_vectors')
               AND EXISTS (SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='clear_resume_status')
               AND EXISTS (SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='clear_resume_deleted')
               AND EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name='search_fields')
               AND EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name='passage_members')
               AND EXISTS (SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='cleanup_passages_removed')
               AND (? OR EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name='search_trigram'))""",
            # Trigram needs SQLite 3.45; older engines run without it. / Trigram cần SQLite 3.45; engine cũ chạy không có nó.
            (SCHEMA_KEY, sqlite3.sqlite_version_info < (3, 45)),
        ).fetchone() is not None
    except sqlite3.OperationalError as exc:
        if 'no such table' not in str(exc):
            raise
        return False


def _initialize_schema(db):
    db.executescript("""
        PRAGMA journal_mode=WAL;
        PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS database_state(key TEXT PRIMARY KEY, value INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS deleted_files(area TEXT NOT NULL, name TEXT NOT NULL,
            PRIMARY KEY(area,name));
        CREATE TABLE IF NOT EXISTS versions(
            id INTEGER PRIMARY KEY, doc TEXT, sha TEXT, original TEXT, name TEXT,
            acl TEXT, metadata TEXT, status TEXT DEFAULT 'QUEUED', error TEXT,
            UNIQUE(doc,sha,acl,metadata));
        CREATE TABLE IF NOT EXISTS active(doc TEXT PRIMARY KEY, version INTEGER);
        CREATE TABLE IF NOT EXISTS pages(
            version INTEGER, page INTEGER, reviews TEXT, PRIMARY KEY(version,page));
        CREATE TABLE IF NOT EXISTS page_reads(
            version INTEGER, page INTEGER, regions TEXT, PRIMARY KEY(version,page));
        CREATE TABLE IF NOT EXISTS chunks(
            id INTEGER PRIMARY KEY, version INTEGER, page INTEGER, raw TEXT,
            normalized TEXT, evidence TEXT, vec BLOB);
        CREATE INDEX IF NOT EXISTS chunks_version ON chunks(version,page);
        CREATE INDEX IF NOT EXISTS versions_document ON versions(doc,status);
        CREATE INDEX IF NOT EXISTS versions_number ON versions(json_extract(metadata,'$.number'));
        CREATE INDEX IF NOT EXISTS versions_date ON versions(json_extract(metadata,'$.date'));
        CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(
            normalized, tokenize='unicode61 remove_diacritics 2');
    """)
    initialize(db)
    from .search_fields import initialize_fields, initialize_trigram
    initialize_fields(db)
    initialize_trigram(db)
    from .passage_builder import initialize as initialize_passages, initialize_cleanup
    initialize_passages(db)
    initialize_cleanup(db)
    with db:
        db.execute("INSERT OR REPLACE INTO database_state VALUES(?,1)", (SCHEMA_KEY,))


# Sơ đồ 01 · Bước 1 · Tiếp nhận PDF hoặc ảnh.
# Khóa doc đến từ --doc; SQLite cấp ID phiên bản sau khi kiểm tra tệp và băm SHA-256.
def enqueue(db, root, source, doc, acl, metadata):
    """Copy and hash the same byte stream so its key matches the saved file. / Sao chép và băm cùng một luồng byte để khóa trùng khớp bản lưu."""
    from .document_io import open_document
    metadata = dict(metadata, ingestion_revision=PIPELINE_REVISION)

    originals = root / "originals"
    originals.mkdir(exist_ok=True)
    digest = hashlib.sha256()
    with tempfile.NamedTemporaryFile(dir=originals, delete=False) as output:
        temp = Path(output.name)
    try:
        with source.open("rb") as stream, temp.open("wb") as output:
            # Read one MiB at a time; copy and SHA-256 share the same bytes. / Đọc từng MiB để bản sao và SHA-256 luôn được tạo từ cùng dãy byte.
            for data in iter(lambda: stream.read(1024*1024), b""):
                output.write(data)
                digest.update(data)
            output.flush()
            os.fsync(output.fileno())
        with open_document(temp, source.suffix) as pdf:
            if pdf.needs_pass or not pdf.page_count:
                raise ValueError("Tài liệu rỗng hoặc cần mật khẩu")
        sha = digest.hexdigest()
        target = originals / (sha + source.suffix.lower())
        # Move files to their final location only after a successful open check. / Chỉ đưa tệp vào vị trí chính thức sau khi đã mở thử thành công.
        with db:
            db.execute("BEGIN IMMEDIATE")
            if not target.is_file():
                os.replace(temp, target)
            # Sort ACLs and JSON keys so input order cannot change deduplication keys. / Sắp ACL và khóa JSON để thứ tự nhập không làm thay đổi khóa chống trùng.
            args = (doc, sha, json.dumps(sorted(set(acl)), ensure_ascii=False),
                    json.dumps(metadata, ensure_ascii=False, sort_keys=True))
            db.execute("""INSERT OR IGNORE INTO versions(id,doc,sha,acl,metadata,original,name)
                          VALUES(1 + max(COALESCE((SELECT max(id) FROM versions),0),
                          COALESCE((SELECT value FROM database_state WHERE key='retired_version'),0)),
                          ?,?,?,?,?,?)""", (*args, str(target), source.name))
            return db.execute("""SELECT id,status FROM versions
                                 WHERE doc=? AND sha=? AND acl=? AND metadata=?""", args).fetchone()
    finally:
        temp.unlink(missing_ok=True)


ORIGINAL_NAME = re.compile(r"[0-9a-f]{64}\.(?:pdf|png|jpe?g|tiff?|webp|bmp)")


def queue_deleted_files(db, root, rows):
    for row in rows:
        db.execute("INSERT OR IGNORE INTO deleted_files VALUES('versions',?)", (str(row["id"]),))
        if row["original"]:
            path = Path(row["original"])
            if path.parent == root / "originals":
                db.execute("INSERT OR IGNORE INTO deleted_files VALUES('originals',?)", (path.name,))


def clean_deleted_files(db, root, *, legacy=False):
    """Remove files only after DB references are cleared; retain queued open files. / Dọn tệp sau khi DB đã gỡ tham chiếu, giữ hàng đợi nếu tệp đang mở."""
    root = root.resolve()
    with db:
        db.execute("BEGIN IMMEDIATE")
        if legacy:
            db.execute("""INSERT OR IGNORE INTO deleted_files SELECT 'versions', CAST(id AS TEXT)
                           FROM versions WHERE status='DELETED'""")
            retired = db.execute("SELECT value FROM database_state WHERE key='retired_version'").fetchone()
            versions = root / "versions"
            if retired and versions.is_dir() and versions.resolve() == versions:
                db.executemany("INSERT OR IGNORE INTO deleted_files VALUES('versions',?)",
                               [(p.name,) for p in versions.iterdir()
                                if re.fullmatch(r"[1-9][0-9]*", p.name) and int(p.name) <= retired[0]])
            originals = root / "originals"
            if originals.is_dir() and originals.resolve() == originals:
                db.executemany("INSERT OR IGNORE INTO deleted_files VALUES('originals',?)",
                               [(p.name,) for p in originals.iterdir() if ORIGINAL_NAME.fullmatch(p.name)])
        for area, name in db.execute("SELECT area,name FROM deleted_files").fetchall():
            path = root / area / name
            if area == "versions" and re.fullmatch(r"[1-9][0-9]*", name):
                referenced = db.execute("SELECT 1 FROM versions WHERE id=? AND status<>'DELETED'", (name,)).fetchone()
            elif area == "originals" and ORIGINAL_NAME.fullmatch(name):
                referenced = db.execute("""SELECT 1 FROM versions WHERE status<>'DELETED'
                    AND (original=? COLLATE NOCASE OR (original IS NULL AND sha=?)) LIMIT 1""",
                    (str(path), name.split(".")[0])).fetchone()
            else:
                continue
            if not referenced:
                try:
                    if path.resolve() != path or path.is_symlink() or path.is_junction():
                        continue
                    if area == "originals":
                        path.unlink(missing_ok=True)
                    elif path.exists():
                        shutil.rmtree(path)
                except OSError:
                    continue
            db.execute("DELETE FROM deleted_files WHERE area=? AND name=?", (area,name))


def checkpoint(db, version, page, chunks, vectors, reviews, regions=None, *, paragraphs=()):
    """Commit each page and both SQL indexes atomically for resume. / Ghi trang và hai chỉ mục SQL trong cùng giao dịch để có thể tiếp tục."""
    with db:
        db.execute('BEGIN IMMEDIATE')
        state=db.execute('SELECT status FROM versions WHERE id=?',(version,)).fetchone()
        if not state or state[0]!='RUNNING':
            from ingestion_services.ingestion_control import ReadingPaused
            raise ReadingPaused()
        # Store each parent and its V5 suggestions once, rather than in every child chunk. / Lưu mỗi đoạn cha và gợi ý V5 một lần, không lặp trong từng đoạn con.
        records=[(version,p['id'],page,json.dumps({k:v for k,v in p.items() if k!='regions'},ensure_ascii=False))
                 for p in paragraphs]
        if records:
            db.executemany('INSERT INTO paragraph_records VALUES(?,?,?,?)',records)
        # Reserve IDs while BEGIN IMMEDIATE owns the write transaction. Bulk IPC avoids two round trips for each sentence and FTS row. / Giữ quyền ghi BEGIN IMMEDIATE khi cấp ID; IPC theo lô giảm lượt trao đổi cho câu và FTS.

        first_id=db.execute('SELECT COALESCE(max(id),0)+1 FROM chunks').fetchone()[0]
        rows=[]; fts=[]
        for identifier,(item,vector) in enumerate(zip(chunks,vectors,strict=True),first_id):
            raw,normalized,evidence=item
            evidence=dict(evidence)
            evidence['linguistic_issue_ids']=[i['issue_id'] for i in evidence.pop('linguistic_issues',[])]
            rows.append((identifier,version,evidence.get('page_start',page),raw,normalized,
                         json.dumps(evidence,ensure_ascii=False),vector.tobytes()))
            fts.append((identifier,normalized))
        if rows:
            db.executemany('INSERT INTO chunks VALUES(?,?,?,?,?,?,?)',rows)
            db.executemany('INSERT INTO search(rowid,normalized) VALUES(?,?)',fts)
        # Commit page completion together with its chunks and FTS rows. / Dấu hoàn tất trang được ghi cùng giao dịch với các đoạn và dòng FTS.
        db.execute("INSERT INTO pages VALUES(?,?,?)",
                   (version, page, json.dumps(reviews, ensure_ascii=False)))
        if regions is not None:
            db.execute("INSERT INTO page_reads VALUES(?,?,?)",
                       (version, page, json.dumps(regions, ensure_ascii=False)))


# Sơ đồ 01 · Bước 8 · Kiểm tra cùng một phiên bản trên ba chỉ mục.
# Đối chiếu trang và FTS trong SQLite, rồi đọc lại tập ID của HNSW.
def publish(db, version, folder, page_count, *, block_pending=True, identity=None):
    """Validate IDs and data before atomically switching the serving pointer. / Xác minh tập ID và dữ liệu rồi chuyển con trỏ phục vụ trong một giao dịch."""
    # Validate physical provenance and unresolved conflicts before constructing FAISS. / Kiểm tra nguồn vật lý và xung đột chưa giải quyết trước khi dựng FAISS.
    pending = [(p, r.get('code','PENDING')) for p, raw in db.execute(
        'SELECT page,reviews FROM pages WHERE version=?',(version['id'],))
        for r in json.loads(raw) if r.get('status')=='PENDING' and r.get('blocking',True)]
    if block_pending and pending:
        from .quality_gate import NeedsReview
        raise NeedsReview(len(pending))
    from .source_integrity import verify_index_provenance
    verify_index_provenance(db,version,page_count)
    import numpy as np

    # Keep vectors in SQLite to rebuild the index after interrupted writes. / SQLite giữ vector để dựng lại chỉ mục nếu chương trình dừng giữa hai lần ghi.
    count, byte_count = db.execute("SELECT count(*),min(length(vec)) FROM chunks WHERE version=?",
                                   (version["id"],)).fetchone()
    if not count:
        raise ValueError("Không có đoạn văn đủ điều kiện lập chỉ mục")
    pages = {r[0] for r in db.execute("SELECT page FROM pages WHERE version=?", (version["id"],))}
    if pages != set(range(1, page_count + 1)):
        raise RuntimeError("Checkpoint chưa đủ trang")
    broken = db.execute("""SELECT count(*) FROM chunks c LEFT JOIN search s ON s.rowid=c.id
                           WHERE c.version=? AND (s.rowid IS NULL OR s.normalized<>c.normalized)""",
                        (version["id"],)).fetchone()[0]
    if broken:
        raise RuntimeError("Chỉ mục FTS không khớp metadata")
    # Validate the source file and every vector length before publication. / Xác nhận tệp gốc và độ dài mọi vector trước khi công bố phiên bản.
    with open(version["original"], "rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != version["sha"]:
            raise ValueError("SHA-256 tệp gốc đã thay đổi")
    if not byte_count or byte_count % 4 or db.execute(
            "SELECT count(*) FROM chunks WHERE version=? AND (vec IS NULL OR length(vec)<>?)",
            (version["id"],byte_count)).fetchone()[0]:
        raise ValueError("Vector thiếu hoặc không đồng nhất kích thước")
    # Mỗi phần tử float32 chiếm 4 byte. Chỉ mục nhị phân gắn từng vector với ID đoạn trong SQLite.
    # Sơ đồ 01 · Bước 7 · Vector DB · Binary + Rescore.
    # Binary index (1 bit/dim) for candidates, float32 rows on disk for exact rescoring. / Chỉ mục nhị phân (1 bit/chiều) tìm ứng viên, hàng float32 trên đĩa để chấm lại chính xác.
    from storage.binary_index import write as write_vectors
    rows = db.execute("SELECT id,vec FROM chunks WHERE version=? ORDER BY id", (version["id"],)).fetchall()
    written = write_vectors(folder, "vectors.faiss", [row["id"] for row in rows],
                            np.stack([np.frombuffer(row["vec"], dtype="<f4") for row in rows]))
    if written != count:
        raise RuntimeError("Chỉ mục vector không khớp tập đoạn")
    # Passage graph serves retrieval; sentences stay the citation unit. / Đồ thị passage phục vụ truy xuất; câu vẫn là đơn vị trích dẫn.
    from .passage_builder import write_graph
    write_graph(db, version["id"], folder)
    manifest = dict(version=version["id"], doc=version["doc"], acl=json.loads(version["acl"]),
                    sha=version["sha"], count=count, embedding=json.loads(version["metadata"])["embedding"],
                    ingestion_revision=PIPELINE_REVISION,
                    ingestion_signature=db.execute('SELECT signature FROM ingestion_runs WHERE version=?',(version['id'],)).fetchone()[0],
                    unresolved_regions=len(pending))
    (folder / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
    with db:
        # Sơ đồ 01 · Bước 8 · READY.
        # Ghi trạng thái và cập nhật con trỏ active trong cùng giao dịch; phiếu duyệt vẫn nằm ở từng trang.
        if not db.execute("UPDATE versions SET status='READY',error=NULL WHERE id=? AND status='RUNNING'",
                          (version["id"],)).rowcount:
            return False
        # The header's own number lets questions name the document. / Số hiệu ở đầu văn bản giúp câu hỏi gọi đúng văn bản.
        from .document_number import record_number
        record_number(db, version["id"])
        from .source_layout.document_identity import record_identity
        from .structure_validation import validate_fields
        if identity is not None:
            record_identity(db,version["id"],identity)
        validate_fields(db,version["id"])
        # Version-ID guards prevent old runs from rolling back the serving pointer. / Điều kiện theo ID ngăn việc chạy lại bản cũ đẩy lùi con trỏ đang phục vụ.
        db.execute("""INSERT INTO active VALUES(?,?) ON CONFLICT(doc) DO UPDATE SET version=excluded.version
                      WHERE excluded.version > active.version""", (version["doc"], version["id"]))
        # Page reads and parent records now own the persisted extraction data. / Bản đọc trang và bản ghi đoạn cha hiện lưu dữ liệu trích bền vững.
        db.execute('DELETE FROM extraction_pages WHERE version=?',(version['id'],))
    return True


def search(db, query, principals, limit):
    """Query active FTS/BM25 and check permissions before returning text. / Tra FTS/BM25 trên bản đang hoạt động và kiểm tra quyền trước khi trả văn bản."""
    # Use one SQL parameter per identity; EXISTS needs any matching ACL. / Tạo một tham số SQL cho mỗi danh tính. EXISTS chỉ cần một giá trị khớp ACL.
    marks = ",".join("?" for _ in principals)
    return db.execute(f"""SELECT v.doc,c.version,c.page,c.raw,c.evidence,
                                  v.original,bm25(search) AS score
                           FROM search JOIN chunks c ON c.id=search.rowid
                           JOIN active a ON a.version=c.version
                           JOIN versions v ON v.id=c.version
                           WHERE search MATCH ? AND EXISTS(
                               SELECT 1 FROM json_each(v.acl) WHERE value IN ({marks}))
                           ORDER BY score LIMIT ?""", (query, *principals, limit))
