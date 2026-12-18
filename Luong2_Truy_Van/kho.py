"""Use one version scope for every ingestion-store search method. / Đọc kho Luồng 1 qua cùng phạm vi phiên bản cho mọi phương thức tìm."""
import json
import re
import sqlite3
from collections import Counter
from pathlib import Path

from ingestion_services.flow_metrics import stage
from model_services.llama_embedding import embedding_model, embedding_revision
from model_services.dev_models import load as load_model_config
from Luong2_Truy_Van.document_registry import apply_replacements
from Luong2_Truy_Van.resident_indexes import search as dense_search
from model_services.model_client import available, call


class Kho:
    """Keep a read-only connection and filters to avoid mixing versions. / Giữ kết nối chỉ đọc và các bộ lọc để tránh lẫn phiên bản."""

    def __init__(self, config, args):
        """Resolve paths relative to config, matching ingestion. / Lấy đường dẫn tương đối theo config giống Luồng 1."""
        cfg = load_model_config(config)
        self.root = (config.parent / cfg["data"]).resolve()
        self.embedding = cfg["embedding"]
        self.gguf_embedding = embedding_model(cfg)
        self.reranking = cfg["dev_models"].get("rank") != "off"
        # Experiment: LLM reads the question before retrieval. / Thử nghiệm: LLM đọc câu hỏi trước khi truy xuất.
        self.question_intent = bool(cfg.get("llm_question_intent", False))
        self.revision = embedding_revision(cfg)
        # Open SQLite in read-only mode so queries cannot mutate the document store. / Mở SQLite bằng mode=ro để các lệnh truy vấn không thể ghi vào kho tài liệu.
        self.db = sqlite3.connect((self.root / "index.sqlite3").as_uri() + "?mode=ro", uri=True)
        self.db.row_factory = sqlite3.Row
        # Read-only clients may open an index before the writer migrates it. / Client chỉ đọc có thể mở chỉ mục trước khi writer nâng cấp schema.
        self.field_search = self.db.execute(
            "SELECT 1 FROM sqlite_master WHERE name='search_fields' AND type='table'"
        ).fetchone() is not None
        self.args = args

    def scope(self):
        """Select only serving versions with at least one matching ACL label. / Chỉ chọn bản đang phục vụ có ít nhất một nhãn quyền khớp."""
        a = self.args
        # Sơ đồ 02 · Bước 4 · Lọc tập tài liệu READY. Chỉ lấy phiên bản active đúng tài liệu và giao ACL khác rỗng.
        sql = """SELECT v.* FROM active a JOIN versions v ON a.version=v.id AND a.doc=v.doc
                 WHERE v.status='READY' AND EXISTS (SELECT 1 FROM json_each(v.acl)
                 WHERE value IN (SELECT value FROM json_each(?)))"""
        params = [json.dumps(a.acl)]
        as_of = getattr(a, "as_of", None)
        # Add equality constraints for supplied filters and bind SQL values separately. / Mỗi bộ lọc được cung cấp thêm một điều kiện bằng nhau; giá trị được truyền riêng bằng tham số SQL.
        for field, value in [
            ("v.doc", a.doc),
            ("COALESCE(json_extract(v.metadata,'$.issued_at'), json_extract(v.metadata,'$.date'))", a.date),
            ("COALESCE(json_extract(v.metadata,'$.document_number'), json_extract(v.metadata,'$.number'))", a.number),
        ]:
            if value and as_of is None:
                sql += " AND " + field + "=?"
                params.append(value)
        scope = {r["id"]: dict(r) for r in self.db.execute(sql + " ORDER BY v.id", params)}
        if as_of is None:
            return scope
        # Evaluate replacements across the visible corpus before narrowing to a named document. / Xét quan hệ thay thế trên kho được phép trước khi lọc tài liệu có tên.
        selected = {}
        for vid, row in apply_replacements(scope, as_of).items():
            metadata = json.loads(row["metadata"] or "{}")
            if (not a.doc or row["doc"] == a.doc) and (
                not a.date or (metadata.get("issued_at") or metadata.get("date")) == a.date
            ) and (not a.number or (metadata.get("document_number") or metadata.get("number")) == a.number):
                selected[vid] = row
        return selected

    def snapshot(self, ids):
        """Read authorized versions and chunk contents in the same short transaction. / Đọc phiên bản có quyền và nội dung đoạn trong cùng giao dịch ngắn."""
        self.db.execute("BEGIN")
        try:
            scope = self.scope()
            return scope, self.chunks(ids, scope)
        finally:
            self.db.rollback()

    def vector_scope(self, scope, fingerprint):
        """Do not compare an index built by another known encoder fingerprint. / Không so sánh chỉ mục có fingerprint encoder khác đã biết."""
        if not fingerprint:
            return scope
        try:
            rows = self.db.execute("SELECT version,fingerprint FROM embedding_runs WHERE version IN "
                                   "(SELECT value FROM json_each(?))", (json.dumps(list(scope)),))
            fingerprints = dict(rows)
        except sqlite3.OperationalError:
            return scope
        return {vid: row for vid, row in scope.items() if fingerprints.get(vid, fingerprint) == fingerprint}

    def inventory(self):
        """Return each readable document's latest version, including non-READY ones. / Lấy phiên bản mới nhất của mỗi tài liệu có quyền xem, kể cả khi chưa READY."""
        args = self.args
        if getattr(args, "as_of", None) is not None:
            return sorted(self.scope().values(), key=lambda row: (row["name"] or "", row["doc"]))
        return [dict(row) for row in self.db.execute("""
            WITH visible AS (
                SELECT v.*, row_number() OVER (PARTITION BY doc ORDER BY id DESC) AS latest
                FROM versions v
                WHERE v.status<>'DELETED' AND EXISTS (
                    SELECT 1 FROM json_each(v.acl)
                    WHERE value IN (SELECT value FROM json_each(?))
                )
            )
            SELECT * FROM visible
            WHERE latest=1
              AND (? IS NULL OR doc=?)
              AND (? IS NULL OR COALESCE(json_extract(metadata,'$.issued_at'),json_extract(metadata,'$.date'))=?)
              AND (? IS NULL OR COALESCE(json_extract(metadata,'$.document_number'),json_extract(metadata,'$.number'))=?)
            ORDER BY name, doc""",
            (json.dumps(args.acl), args.doc, args.doc, args.date, args.date, args.number, args.number))]

    def chunks(self, ids, scope):
        """Recheck chunk and version IDs before reading content. / Kiểm tra lại ID và phiên bản trước khi lấy nội dung."""
        # Check both chunk and version IDs so cache hints and source opening respect scope. / Kiểm tra đồng thời ID đoạn và ID phiên bản để cả gợi ý cache lẫn thao tác mở nguồn đều tuân theo scope.
        from Luong2_Truy_Van.recent_documents import from_ram
        ids = list(ids)
        # Just-ingested versions are served from RAM; the rest from SQLite. / Phiên bản vừa nạp đọc từ RAM; phần còn lại đọc SQLite.
        found = from_ram("chunks", ids, scope)
        missing = [cid for cid in ids if cid not in found]
        if missing:
            rows = self.db.execute("""SELECT id,version,page,raw,evidence FROM chunks
                WHERE id IN (SELECT value FROM json_each(?))
                AND version IN (SELECT value FROM json_each(?))""",
                (json.dumps(missing), json.dumps(list(scope))))
            found.update({r["id"]: dict(r) for r in rows})
        return found

    def table_chunks(self, scope):
        """Chunks of table rows starting with a time, with the three chunks after each (merged cells).
        Đoạn là hàng bảng bắt đầu bằng giờ, kèm ba đoạn sau mỗi hàng (ô gộp)."""
        rows = self.db.execute("""SELECT id FROM chunks WHERE version IN (SELECT value FROM json_each(?))
            AND raw LIKE '%|%' AND raw GLOB '*[0-9]h[0-9][0-9]*'""", (json.dumps(list(scope)),))
        ids = {cid + step for (cid,) in rows for step in range(4)}
        return list(self.chunks(sorted(ids), scope).values())

    def lexical(self, q, scope, limit=32):
        """Run lexical search without loading an encoder or FAISS. / Tìm theo từ khóa mà không nạp encoder hoặc FAISS."""
        # Sơ đồ 02 · Bước 4 · Tra văn bản theo từ khóa. Lấy tối đa 50 từ của câu hỏi, bỏ trùng,
        # ghép bằng OR và giữ tối đa 32 kết quả theo BM25 trong phạm vi đã lọc.
        terms = re.findall(r"\w+", q)[:50]
        terms = [term for term in terms if len(term) > 1 and term.casefold() not in {
            "và", "của", "là", "gì", "nào", "được", "những", "các", "cho", "trong", "có", "bao", "nhiêu"
        }]
        with stage("FTS · Tìm theo từ khóa"):
            if not terms:
                return []
            # Retain all keyword matches and boost explicit phrases and document numbers. / Giữ mọi kết quả từ khóa, tăng điểm cụm rõ ràng và số hiệu văn bản.
            phrases = re.findall(r'["“]([^"”\n]{3,160})["”]|(\b\d+[-/]\s*[\w]+(?:[-/][\w]+)+)', q)
            exact = [" ".join(re.findall(r"\w+", quoted or number)) for quoted, number in phrases[:8]]
            # Adjacent content words keep Vietnamese phrases together without a new tokenizer. / Giữ cụm tiếng Việt bằng cặp từ nội dung liền nhau, không thêm tokenizer.
            tokens = re.findall(r"\w+", q)[:50]
            kept = set(terms)
            pairs = [f"{a} {b}" for a, b in zip(tokens, tokens[1:]) if a in kept and b in kept]
            expr = " OR ".join(f'"{t}"' for t in dict.fromkeys([*terms, *filter(None, exact), *pairs]))
            table = "search_fields" if self.field_search else "search"
            score = "bm25(search_fields,1,3,2)" if self.field_search else "bm25(search)"
            rows = self.db.execute(f"""SELECT c.id FROM {table} JOIN chunks c ON c.id={table}.rowid
                WHERE {table} MATCH ? AND c.version IN (SELECT value FROM json_each(?))
                ORDER BY {score}, c.id LIMIT ?""", (expr, json.dumps(list(scope)), limit))
            ids = [r[0] for r in rows]
            chunks = self.chunks(ids, scope)
            return [chunks[cid] for cid in ids if cid in chunks]

    def search(self, q, scope, vector, hints, *, lexical=None, limit=32, fingerprint=None):
        """Fuse BM25, HNSW and source hints by chunk ID with RRF. / Hợp nhất BM25, HNSW và gợi ý nguồn bằng RRF theo chunk_id."""
        ranks = [[row["id"] for row in (self.lexical(q, scope, limit) if lexical is None else lexical)]]
        # Sơ đồ 02 · Bước 4 · Tra văn bản theo ngữ nghĩa. Tìm HNSW riêng cho từng phiên bản được phép,
        # sau đó gộp điểm từ các đồ thị trước khi chọn 32 ứng viên vector.
        dense = []
        excluded = 0
        self.dense_incomplete = False
        if vector is not None:
            with stage("HNSW · Tìm theo ngữ nghĩa"):
                versions = [vid for vid, doc in self.vector_scope(scope, fingerprint).items()
                            if json.loads(doc["metadata"]).get("embedding") == self.revision]
                excluded = len(scope) - len(versions)
                if versions:
                    try:
                        dense, failed = (call("dense", [versions, vector.tolist(), limit], timeout=10)
                                         if available() else dense_search(self.root, versions, vector, limit))
                        excluded += failed
                    except (OSError, RuntimeError):
                        excluded += len(versions)
            if excluded:
                self.dense_incomplete = True
                from ingestion_services.flow_metrics import report

                report("HNSW", {"Phiên bản chỉ tra từ khóa": excluded})
        with stage("RRF · Hợp nhất thứ hạng"):
            ranks.append([i for _, i in sorted(dense, reverse=True)[:limit]])
            # History hints fill empty ranks only, without boosting earlier sources again. / Gợi ý lịch sử chỉ điền các vị trí còn trống, tránh nâng lại hạng của nguồn ở lượt trước.
            fused = Counter()
            for rank in ranks:
                for pos, cid in enumerate(rank, 1):
                    fused[cid] += 1 / (60 + pos)
            ids = list(dict.fromkeys([cid for cid, _ in fused.most_common(limit)] + hints))[:limit]
            rows = self.chunks(ids, scope)
            return [rows[cid] for cid in ids if cid in rows]


def open_source(kho, scope, cid):
    """Open the cited page of the original file. / Mở đúng trang của bản gốc được dẫn."""
    import webbrowser

    row = kho.chunks([cid], scope).get(cid) if kho else None
    if not row:
        raise SystemExit("Nguồn đã đổi phiên bản hoặc ngoài quyền hiện tại.")
    path = Path(scope[row["version"]]["original"])
    if not path.is_file():
        raise SystemExit("Thiếu tệp gốc của nguồn.")
    webbrowser.open(path.resolve().as_uri() + f"#page={row['page']}")
