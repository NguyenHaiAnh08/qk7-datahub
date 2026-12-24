"""Group consecutive sentences into token-bounded, overlapping passages. / Gom các câu liên tiếp thành đoạn ngữ nghĩa có giới hạn token và chồng lấn.

Sentences stay the citation unit; passages are the retrieval and prompt unit.
Câu vẫn là đơn vị trích dẫn; passage là đơn vị truy xuất và đưa vào prompt.
"""
import json
from .passage_context import contextual, PASSAGE_BYTES

# Token sizes follow the prompt budget's 3-bytes-per-token estimate. / Kích thước token theo ước lượng 3 byte/token của ngân sách prompt.
TARGET_TOKENS = 250
LIMIT_TOKENS = PASSAGE_BYTES // 3
OVERLAP_TOKENS = 64
OVERLAP_SENTENCES = 2
SCHEMA = """
CREATE TABLE IF NOT EXISTS passages(
    id INTEGER PRIMARY KEY, version INTEGER NOT NULL, page_start INTEGER, page_end INTEGER,
    first_chunk INTEGER, last_chunk INTEGER, heading TEXT, text TEXT NOT NULL, vec BLOB);
CREATE INDEX IF NOT EXISTS passages_version ON passages(version, first_chunk);
CREATE TABLE IF NOT EXISTS passage_members(
    chunk INTEGER NOT NULL, passage INTEGER NOT NULL, core INTEGER NOT NULL,
    PRIMARY KEY(chunk, passage)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS passage_members_passage ON passage_members(passage);
"""
# Passages follow their version on every delete path; the last two statements purge older leftovers.
# Passage đi theo phiên bản ở mọi đường xóa; hai lệnh cuối dọn phần sót của thư viện cũ.
CLEANUP = """
BEGIN IMMEDIATE;
CREATE TRIGGER IF NOT EXISTS cleanup_passages_deleted AFTER UPDATE OF status ON versions
WHEN NEW.status='DELETED' BEGIN
    DELETE FROM passage_members WHERE passage IN (SELECT id FROM passages WHERE version=NEW.id);
    DELETE FROM passages WHERE version=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS cleanup_passages_removed AFTER DELETE ON versions BEGIN
    DELETE FROM passage_members WHERE passage IN (SELECT id FROM passages WHERE version=OLD.id);
    DELETE FROM passages WHERE version=OLD.id;
END;
DELETE FROM passages WHERE version NOT IN (SELECT id FROM versions WHERE status IS NOT 'DELETED');
DELETE FROM passage_members WHERE passage NOT IN (SELECT id FROM passages);
COMMIT;
"""


def initialize(db):
    """Create passage tables beside chunks. / Tạo bảng passage cạnh bảng chunks."""
    db.executescript(SCHEMA)


def initialize_cleanup(db):
    """Tie passages to their version's lifetime; needs the versions table. / Gắn passage với vòng đời phiên bản; cần bảng versions."""
    db.executescript(CLEANUP)


def tokens(text):
    """Estimate tokens like the evidence budget does. / Ước lượng token giống ngân sách bằng chứng."""
    return max(1, len(text.encode("utf-8")) // 3)


def _boundary(previous, row):
    """Never mix headings, administrative blocks or different tables. / Không trộn tiêu đề, khối hành chính hay bảng khác nhau."""
    a, b = previous["evidence"], row["evidence"]
    if b.get("kind") in ("heading", "administrative_block") or a.get("kind") == "administrative_block":
        return True
    if (a.get("kind") == "table_row") != (b.get("kind") == "table_row"):
        return True
    if any(a.get(k)!=b.get(k) for k in ("section_id","section_path","document_title")):
        return True
    return a.get("kind") == "table_row" and (
        a.get("table_id",a.get("parent_id"))!=b.get("table_id",b.get("parent_id"))
        or a.get("group_key")!=b.get("group_key") or a.get("is_header")!=b.get("is_header"))


def _input_text(row):
    # Table rows embed with their column labels; prose embeds as printed. / Hàng bảng mã hóa kèm nhãn cột; văn xuôi mã hóa đúng như in.
    if row["evidence"].get("kind") == "table_row":
        return row["evidence"].get("row_context") or row.get("normalized") or row["raw"]
    return row["raw"]


def build_passages(rows, *, target=TARGET_TOKENS, limit=LIMIT_TOKENS, overlap=OVERLAP_TOKENS):
    """Return passages as lists of (row, core) in source order. / Trả passage dạng danh sách (câu, thuộc lõi) theo thứ tự nguồn."""
    passages, current, size = [], [], 0
    for row in rows:
        combined = tokens(describe(current+[(row,True)],bounded=False)["text"])
        # Keep an oversized source unit alone. / Giữ riêng đơn vị nguồn tự nó vượt ngưỡng.
        hard = bool(current) and _boundary(current[-1][0], row)
        # Keep split clauses of one sentence together when they still fit.
        # Chỉ tách các vế cùng câu khi vượt ngưỡng cứng.
        sentence=row["evidence"].get("sentence_id")
        same=sentence and current and current[-1][0]["evidence"].get("sentence_id")==sentence
        full = bool(current) and (combined > limit or not same and combined > target and size >= target // 2)
        if hard or full:
            passages.append(current)
            carry = []
            if not hard:
                # Repeat the last one or two sentences so a fact on the edge keeps its context. / Lặp lại một hai câu cuối để dữ kiện ở mép giữ được ngữ cảnh.
                for item, is_core in reversed(current[-OVERLAP_SENTENCES:]):
                    if not is_core: break
                    spent = sum(tokens(_input_text(r)) for r, _ in carry)
                    if item["evidence"].get("kind") == "heading" or spent + tokens(_input_text(item)) > overlap:
                        break
                    carry.insert(0, (item, False))
            while carry and tokens(describe(carry+[(row,True)],bounded=False)["text"])>limit:
                carry.pop(0)
            current = carry
        current.append((row, True))
        size = tokens(describe(current)["text"]) if hard or full else combined
    if current:
        passages.append(current)
    return passages


def describe(members,*,bounded=True):
    """Embedding input and stored fields of one passage. / Đầu vào embedding và các trường lưu của một passage."""
    rows = [row for row, _ in members]
    heading = next((r["evidence"].get("heading") for r in rows if r["evidence"].get("heading")), None)
    body = " ".join(_input_text(r) for r in rows)
    text = contextual(body,dict(rows[0]["evidence"],heading=heading),budget=PASSAGE_BYTES if bounded else None)
    pages = [ref["page"] for r in rows for ref in r["evidence"].get("source_refs") or [r]]
    return dict(page_start=min(pages), page_end=max(pages),
                first_chunk=rows[0]["id"], last_chunk=rows[-1]["id"], heading=heading, text=text)


def version_rows(db, version):
    """Read a version's sentences in source order. / Đọc các câu của một phiên bản theo thứ tự nguồn."""
    return [dict(id=i, page=p, raw=raw, normalized=norm or raw, evidence=json.loads(ev))
            for i, p, raw, norm, ev in db.execute(
                "SELECT id,page,raw,normalized,evidence FROM chunks WHERE version=? ORDER BY id", (version,))]


def store_passages(db, version, encode):
    """Rebuild and embed all passages of one version. / Dựng lại và mã hóa mọi passage của một phiên bản.

    Tables come from index schema setup: the app's WriterConnection has no executescript.
    Bảng do bước khởi tạo schema tạo sẵn: WriterConnection của ứng dụng không có executescript.
    """
    from ingestion_services.flow_metrics import stage
    from .incremental_vectors import matching_vectors, encode_missing
    with stage('Passage assembly'):
        groups = build_passages(version_rows(db, version))
        described = [describe(members) for members in groups]
        items = [(d["text"], d["text"], None) for d in described]
        # Same input and encoder within this version. / Cùng đầu vào và bộ mã hóa trong phiên này.
        reused = matching_vectors(db, version, items) if items else {}
    vectors = encode_missing(items, reused, encode) if items else []
    with stage('Passage checkpoint'), db:
        db.execute("DELETE FROM passage_members WHERE passage IN (SELECT id FROM passages WHERE version=?)", (version,))
        db.execute("DELETE FROM passages WHERE version=?", (version,))
        for members, d, vector in zip(groups, described, vectors, strict=True):
            pid = db.execute("INSERT INTO passages(version,page_start,page_end,first_chunk,last_chunk,heading,text,vec) "
                             "VALUES(?,?,?,?,?,?,?,?)", (version, d["page_start"], d["page_end"], d["first_chunk"],
                                                         d["last_chunk"], d["heading"], d["text"], vector.tobytes())).lastrowid
            db.executemany("INSERT INTO passage_members VALUES(?,?,?)",
                           [(row["id"], pid, int(core)) for row, core in members])
        from .structure_validation import validate_members
        validate_members(db,version)
    return len(groups)


def write_graph(db, version, folder):
    """Write the passage binary index next to the sentence index. / Ghi chỉ mục nhị phân passage cạnh chỉ mục câu."""
    import numpy as np
    from storage.binary_index import paths, write

    rows = db.execute("SELECT id,vec FROM passages WHERE version=? ORDER BY id", (version,)).fetchall()
    if not rows:
        # Older versions keep the sentence-only search. / Bản cũ chỉ tìm theo câu.
        for target in (folder / "passages.faiss", *paths(folder, "passages.faiss")):
            target.unlink(missing_ok=True)
        return 0
    matrix = np.stack([np.frombuffer(vec, dtype="<f4") for _, vec in rows])
    return write(folder, "passages.faiss", [pid for pid, _ in rows], matrix)
