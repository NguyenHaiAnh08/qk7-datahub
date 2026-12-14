"""Group consecutive sentences into token-bounded, overlapping passages. / Gom các câu liên tiếp thành đoạn ngữ nghĩa có giới hạn token và chồng lấn.

Sentences stay the citation unit; passages are the retrieval and prompt unit.
Câu vẫn là đơn vị trích dẫn; passage là đơn vị truy xuất và đưa vào prompt.
"""
import json
import os

# Token sizes follow the prompt budget's 3-bytes-per-token estimate. / Kích thước token theo ước lượng 3 byte/token của ngân sách prompt.
TARGET_TOKENS = 250
LIMIT_TOKENS = 384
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


def initialize(db):
    """Create passage tables beside chunks. / Tạo bảng passage cạnh bảng chunks."""
    db.executescript(SCHEMA)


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
    return a.get("kind") == "table_row" and a.get("parent_id") != b.get("parent_id")


def _input_text(row):
    # Table rows embed with their column labels; prose embeds as printed. / Hàng bảng mã hóa kèm nhãn cột; văn xuôi mã hóa đúng như in.
    return row["normalized"] if row["evidence"].get("kind") == "table_row" else row["raw"]


def build_passages(rows, *, target=TARGET_TOKENS, limit=LIMIT_TOKENS, overlap=OVERLAP_TOKENS):
    """Return passages as lists of (row, core) in source order. / Trả passage dạng danh sách (câu, thuộc lõi) theo thứ tự nguồn."""
    passages, current, size = [], [], 0
    for row in rows:
        cost = tokens(_input_text(row))
        # A passage holding only overlap never closes alone. / Passage chỉ có phần chồng lấn thì không đóng riêng.
        fresh = any(core for _, core in current)
        hard = fresh and _boundary(current[-1][0], row)
        full = fresh and size + cost > target and (size >= target // 2 or size + cost > limit)
        if hard or full:
            passages.append(current)
            carry = []
            if not hard:
                # Repeat the last one or two sentences so a fact on the edge keeps its context. / Lặp lại một hai câu cuối để dữ kiện ở mép giữ được ngữ cảnh.
                for item, _ in reversed(current[-OVERLAP_SENTENCES:]):
                    spent = sum(tokens(_input_text(r)) for r, _ in carry)
                    if item["evidence"].get("kind") == "heading" or spent + tokens(_input_text(item)) > overlap:
                        break
                    carry.insert(0, (item, False))
            current, size = carry, sum(tokens(_input_text(r)) for r, _ in carry)
        elif current and _boundary(current[-1][0], row):
            current, size = [], 0
        current.append((row, True))
        size += cost
    if current:
        passages.append(current)
    return passages


def describe(members):
    """Embedding input and stored fields of one passage. / Đầu vào embedding và các trường lưu của một passage."""
    rows = [row for row, _ in members]
    heading = next((r["evidence"].get("heading") for r in rows if r["evidence"].get("heading")), None)
    body = " ".join(_input_text(r) for r in rows)
    text = (heading + "\n" + body) if heading and not body.startswith(heading) else body
    return dict(page_start=min(r["page"] for r in rows), page_end=max(r["page"] for r in rows),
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
    groups = build_passages(version_rows(db, version))
    described = [describe(members) for members in groups]
    vectors = encode([(d["text"], d["text"], None) for d in described]) if described else []
    with db:
        db.execute("DELETE FROM passage_members WHERE passage IN (SELECT id FROM passages WHERE version=?)", (version,))
        db.execute("DELETE FROM passages WHERE version=?", (version,))
        for members, d, vector in zip(groups, described, vectors, strict=True):
            pid = db.execute("INSERT INTO passages(version,page_start,page_end,first_chunk,last_chunk,heading,text,vec) "
                             "VALUES(?,?,?,?,?,?,?,?)", (version, d["page_start"], d["page_end"], d["first_chunk"],
                                                         d["last_chunk"], d["heading"], d["text"], vector.tobytes())).lastrowid
            db.executemany("INSERT INTO passage_members VALUES(?,?,?)",
                           [(row["id"], pid, int(core)) for row, core in members])
    return len(groups)


def write_graph(db, version, folder):
    """Write the passage HNSW graph next to the sentence graph. / Ghi đồ thị HNSW passage cạnh đồ thị câu."""
    import faiss
    import numpy as np

    rows = db.execute("SELECT id,vec FROM passages WHERE version=? ORDER BY id", (version,)).fetchall()
    target = folder / "passages.faiss"
    if not rows:
        target.unlink(missing_ok=True)  # Older versions keep the sentence-only search. / Bản cũ chỉ tìm theo câu.
        return 0
    matrix = np.stack([np.frombuffer(vec, dtype="<f4") for _, vec in rows])
    graph = faiss.IndexIDMap2(faiss.IndexHNSWFlat(matrix.shape[1], 32, faiss.METRIC_INNER_PRODUCT))
    faiss.downcast_index(graph.index).hnsw.efConstruction = 80
    graph.add_with_ids(matrix, np.array([pid for pid, _ in rows], dtype=np.int64))
    temporary = folder / "passages.tmp"
    faiss.write_index(graph, str(temporary))
    with temporary.open("rb+") as stream:
        os.fsync(stream.fileno())
    os.replace(temporary, target)
    restored = faiss.read_index(str(target))
    if faiss.vector_to_array(restored.id_map).tolist() != [pid for pid, _ in rows]:
        raise RuntimeError("Chỉ mục HNSW passage không khớp")
    return len(rows)
