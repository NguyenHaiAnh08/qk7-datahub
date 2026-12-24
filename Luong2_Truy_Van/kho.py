"""Use one version scope for every ingestion-store search method. / Đọc kho Luồng 1 qua cùng phạm vi phiên bản cho mọi phương thức tìm."""
import json
import re
import sqlite3
from collections import Counter
from pathlib import Path

from ingestion_services.flow_metrics import stage
from model_services.llama_embedding import embedding_model, embedding_revision
from dev_mode.stage_models import load as load_model_config
from Luong2_Truy_Van.document_registry import apply_replacements
from Luong2_Truy_Van.query_repair import STOP_TERMS, Corpus, bar_variants, closeness, repair, unmarked
from Luong2_Truy_Van.resident_indexes import search as dense_search
from model_services.model_client import available, call

MAX_TRIGRAMS = 60
RRF = 10   # Small constant: the first ranks matter most here. / Hằng số nhỏ: các hạng đầu quan trọng nhất ở bước này.
DEPTH = 32   # Exact hits ranked for fusion, beyond the candidate limit. / Số kết quả chính xác được xếp hạng để hợp nhất, vượt giới hạn ứng viên.
CLEAR = 0.2    # Closeness at which a row is taken as explained by the repaired words. / Mức gần để coi một đoạn là hợp với chữ đã sửa.
FUZZY_POOL = 32   # Candidates each approximate channel offers for re-ranking. / Số ứng viên mỗi kênh gần đúng đưa ra để xếp lại.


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
        self.trigram_search = self.db.execute(
            "SELECT 1 FROM sqlite_master WHERE name='search_trigram' AND type='table'"
        ).fetchone() is not None
        self.args = args
        # A document the reader filtered on stays the only one; a name merely found in the question does not. / Tài liệu người dùng chọn lọc thì giữ duy nhất; tên chỉ nhận ra trong câu hỏi thì không.
        self.filtered_doc, self._listed_in = args.doc, {}

    def scope(self):
        """Readable versions, narrowed to the named document plus those whose table lists its subject.
        Các phiên bản được đọc, thu về tài liệu được gọi tên cùng những tài liệu có bảng nêu đúng chủ đề đó."""
        a = self.args
        named, question = a.doc, getattr(a, "question", None)
        if not named or not question or named == getattr(self, "filtered_doc", named):
            return self._scope(named)
        everything = self._scope(None)
        key = (named, tuple(everything))
        if key not in self._listed_in:
            from table_lookup import companions
            self._listed_in[key] = companions(self, everything, question, named)
        return {vid: row for vid, row in everything.items() if row["doc"] == named or row["doc"] in self._listed_in[key]}

    def _scope(self, doc):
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
            ("v.doc", doc),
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
            if (not doc or row["doc"] == doc) and (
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
        from storage.vector_store import COMPACT_INPUT
        compatible = {fingerprint, COMPACT_INPUT + fingerprint}
        return {vid: row for vid, row in scope.items() if fingerprints.get(vid, fingerprint) in compatible}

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

    def _corpus(self, scope):
        """Word lookups for this scope, sharing one word list per connection. / Bộ tra chữ theo phạm vi, dùng chung một danh sách chữ mỗi kết nối."""
        self._words = getattr(self, "_words", {})
        return Corpus(self.db, scope, kept=self._words)

    def _match_terms(self, q, terms, scope, repaired=None):
        """Words, quoted phrases, numbers and word pairs to match, plus the spellings a repair proposes.
        Từ, cụm trong ngoặc, số hiệu và cặp từ cần khớp, thêm các cách viết do bước sửa đề xuất."""
        # Retain all keyword matches and boost explicit phrases and document numbers. / Giữ mọi kết quả từ khóa, tăng điểm cụm rõ ràng và số hiệu văn bản.
        phrases = re.findall(r'["“]([^"”\n]{3,160})["”]|(\b\d+[-/]\s*[\w]+(?:[-/][\w]+)+)', q)
        exact = [" ".join(re.findall(r"\w+", quoted or number)) for quoted, number in phrases[:8]]
        # Adjacent content words keep Vietnamese phrases together without a new tokenizer. / Giữ cụm tiếng Việt bằng cặp từ nội dung liền nhau, không thêm tokenizer.
        tokens = re.findall(r"\w+", q)[:50]
        kept = set(terms)
        # An unmarked question may mean "đ" wherever it says "d"; the index keeps the two apart. / Câu không dấu viết "d" có thể là "đ"; chỉ mục phân biệt hai chữ này.
        barred = bar_variants([t.casefold() for t in terms], self._corpus(scope)) if self.field_search and unmarked(q) else set()
        spelled = {t: [t] + ["đ" + t[1:]] * (t[:1] in "dD" and "đ" + t[1:].casefold() in barred) for t in kept}
        words = [form for t in terms for form in spelled[t]]
        pairs = [f"{x} {y}" for a, b in zip(tokens, tokens[1:]) if a in kept and b in kept for x in spelled[a] for y in spelled[b]]
        return list(dict.fromkeys([*words, *filter(None, exact), *pairs, *(repaired.phrases() if repaired else ())]))

    def _ranked(self, table, score, expr, scope, limit):
        """Best readable chunk ids for an FTS expression. / Các đoạn được phép đọc khớp nhất với biểu thức FTS."""
        # Rank first, then check access row by row until enough: reading every matching chunk doubled the cost. LIMIT -1 keeps the inner order.
        # Xếp hạng trước rồi mới xét quyền từng dòng đến khi đủ: đọc mọi đoạn khớp làm chi phí gấp đôi. LIMIT -1 giữ thứ tự bên trong.
        return [cid for cid, in self.db.execute(f"""SELECT c.id FROM (SELECT rowid AS id FROM {table} WHERE {table} MATCH ?
            ORDER BY {score}, rowid LIMIT -1) f CROSS JOIN chunks c ON c.id=f.id
            WHERE c.version IN (SELECT value FROM json_each(?)) LIMIT ?""", (expr, json.dumps(list(scope)), limit))]

    def lexical(self, q, scope, limit=32, repaired=None):
        """Run lexical search without loading an encoder or FAISS. / Tìm theo từ khóa mà không nạp encoder hoặc FAISS."""
        # Sơ đồ 02 · Bước 4 · Tra văn bản theo từ khóa. Lấy tối đa 50 từ của câu hỏi, bỏ trùng,
        # ghép bằng OR và giữ tối đa 32 kết quả theo BM25 trong phạm vi đã lọc.
        terms = re.findall(r"\w+", q)[:50]
        terms = [term for term in terms if len(term) > 1 and term.casefold() not in STOP_TERMS]
        with stage("FTS · Tìm theo từ khóa"):
            if not terms:
                return []
            expr = " OR ".join(f'"{t}"' for t in self._match_terms(q, terms, scope, repaired))
            table = "search_fields" if self.field_search else "search"
            score = "bm25(search_fields,1,3,2)" if self.field_search else "bm25(search)"
            ids = self._ranked(table, score, expr, scope, max(limit, DEPTH))
            if not repaired:
                self._deeper = (q, tuple(scope), limit), ids[limit:]
            ids = ids[:limit]
            chunks = self.chunks(ids, scope)
            return [chunks[cid] for cid in ids if cid in chunks]

    def trigram(self, q, scope, limit=32):
        """Find chunks sharing many 3-character pieces with the question, so a character OCR got wrong still matches.
        Tìm đoạn có nhiều cụm 3 ký tự trùng với câu hỏi, nên chữ mà OCR đọc sai một ký tự vẫn khớp."""
        if not getattr(self, "trigram_search", False):
            return []
        with stage("Trigram · Tìm gần đúng theo ký tự"):
            # Judge stop words on the original text, then fold "đ" like the index does. / Xét từ dừng trên văn bản gốc rồi đổi "đ" như chỉ mục.
            words = [w for w in re.findall(r"\w+", q)[:50] if len(w) > 2 and w.casefold() not in STOP_TERMS]
            pieces = dict.fromkeys(
                w.replace("đ", "d").replace("Đ", "D").casefold()[i:i + 3]
                for w in words for i in range(len(w) - 2))
            if not pieces:
                return []
            expr = " OR ".join(f'"{piece}"' for piece in list(pieces)[:MAX_TRIGRAMS])
            ids = self._ranked("search_trigram", "bm25(search_trigram)", expr, scope, limit)
            chunks = self.chunks(ids, scope)
            return [chunks[cid] for cid in ids if cid in chunks]

    def keyword(self, q, scope, limit=32):
        """One keyword pass: the exact words, or the repaired ones when the corpus cannot place some of them.
        Một lượt từ khóa: theo đúng chữ, hoặc theo chữ đã sửa khi có chữ kho không khớp nổi."""
        self.last_repair = self._answered = None
        if not getattr(self, "trigram_search", False) or not getattr(self, "field_search", False):
            return self.lexical(q, scope, limit)
        fixed = self.last_repair = repair(q, self._corpus(scope))
        rows = [] if fixed.weak else self.lexical(q, scope, limit)
        if not rows:
            rows = self._nearest(q, scope, fixed, [], limit)
            # `search` must not repeat this work when handed this very list. / `search` không làm lại khi nhận đúng danh sách này.
            self._answered = rows
        return rows

    def repaired(self, rows):
        """Whether these very rows came from repaired words: good for finding a page, never proof of a fact.
        Chính các đoạn này có tìm bằng chữ đã sửa không: dùng để tìm trang, không dùng làm bằng chứng cho dữ kiện."""
        return rows is not None and rows is getattr(self, "_answered", None)

    def approximate(self, q, scope, exact, limit=32):
        """Exact hits as they are; only when the question holds words the corpus cannot place, search again by near spelling.
        Giữ nguyên kết quả chính xác; chỉ khi câu hỏi có chữ mà kho không khớp nổi mới tìm thêm theo cách viết gần."""
        if self.repaired(exact):
            return exact
        self.last_repair = None
        if not getattr(self, "trigram_search", False) or not getattr(self, "field_search", False):
            return exact
        fixed = self.last_repair = repair(q, self._corpus(scope))
        return exact if exact and not fixed.weak else self._nearest(q, scope, fixed, exact, limit)

    def _nearest(self, q, scope, fixed, exact, limit):
        """Rows ranked by the repaired words and by closeness to the question. / Các đoạn xếp theo chữ đã sửa và độ gần với câu hỏi."""
        near = self.lexical(q, scope, FUZZY_POOL, fixed) if fixed.variants or not exact else exact
        # Character pieces are the last resort, for words no spelling explains. / Cụm ký tự là cách cuối, cho chữ không có cách viết nào giải thích được.
        enough = near and (fixed.settled or fixed.variants and len(near) >= FUZZY_POOL)
        pieces = [] if enough else self.trigram(q, scope, FUZZY_POOL)
        score = {row["id"]: closeness(fixed, row["raw"]) for row in [*near, *exact, *pieces]}
        if fixed.weak and max(score.values(), default=0) < CLEAR:
            # No row is explained by the repaired words: ask the words as typed and the character pieces too. / Không đoạn nào hợp với chữ đã sửa: tra thêm chữ như đã gõ và cụm ký tự.
            exact = exact or self.lexical(q, scope, limit)
            pieces = pieces or ([] if fixed.settled else self.trigram(q, scope, FUZZY_POOL))
        pool = {row["id"]: row for row in [*near, *exact, *pieces]}
        with stage("Xếp hạng theo cách viết gần"):
            # Keyword rank and closeness by bounded edits vote together; either alone misplaced right answers. / Hạng từ khóa và độ gần theo số lần sửa cùng bỏ phiếu; dùng riêng từng cái đều xếp sai một số câu đúng.
            score.update((cid, closeness(fixed, row["raw"])) for cid, row in pool.items() if cid not in score)
            nearest = {cid: pos for pos, cid in enumerate(sorted(pool, key=lambda cid: -score[cid]))}
            votes = {cid: 1 / (RRF + pos) + 1 / (RRF + nearest[cid]) for pos, cid in enumerate(pool)}
            return sorted(pool.values(), key=lambda row: -votes[row["id"]])[:limit]

    def search(self, q, scope, vector, hints, *, lexical=None, limit=32, fingerprint=None, fuzzy=False):
        """Fuse BM25, HNSW and source hints by chunk ID with RRF. / Hợp nhất BM25, HNSW và gợi ý nguồn bằng RRF theo chunk_id."""
        exact = (self.keyword if fuzzy else self.lexical)(q, scope, limit) if lexical is None else lexical
        keyword = [row["id"] for row in (self.approximate(q, scope, exact, limit) if fuzzy else exact)]
        if vector is not None:
            # Exact hits just past the limit still vote: with the vector channel agreeing, they were often the right page. / Kết quả chính xác ngay sau giới hạn vẫn được bỏ phiếu: khi kênh vector cũng chọn thì thường là trang đúng.
            asked, deeper = getattr(self, "_deeper", None) or (None, [])
            keyword += [cid for cid in deeper if cid not in keyword] if asked == (q, tuple(scope), limit) else []
        ranks = [(1.0, keyword)]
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
            ranks.append((1.0, [i for _, i in sorted(dense, reverse=True)[:limit]]))
            # History hints fill empty ranks only, without boosting earlier sources again. / Gợi ý lịch sử chỉ điền các vị trí còn trống, tránh nâng lại hạng của nguồn ở lượt trước.
            fused = Counter()
            for weight, rank in ranks:
                for pos, cid in enumerate(rank, 1):
                    fused[cid] += weight / (60 + pos)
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
