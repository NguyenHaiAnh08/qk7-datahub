"""
chunk_store.py - Kho đoạn văn bản của AI, lưu bằng SQLite + chỉ mục toàn văn FTS5.

Đây chỉ là BẢN CHỈ MỤC PHỤ để AI tìm: dữ liệu gốc vẫn nằm trong SQL Server.
Thay cho tệp metadata_chunks.json (phải nạp hết vào RAM và quét cả kho mỗi câu hỏi).
"""

import json
import math
import os
import re
import sqlite3
import threading
import unicodedata
from collections import Counter
from typing import Any, Dict, Iterable, List, Optional

DB_NAME = "chunks.sqlite3"
LEGACY_JSON = "metadata_chunks.json"
MIGRATED_JSON = "metadata_chunks.migrated.json"
CANDIDATES = 200  # số đoạn FTS5 lọc ra để chấm điểm lại


def fold_text(text: str) -> str:
    """Bỏ dấu tiếng Việt (Đ thành D) và chữ hoa/thường để so số hiệu: ND và NĐ coi như nhau."""
    s = unicodedata.normalize("NFD", str(text or "")).replace("đ", "d").replace("Đ", "D")
    return "".join(ch for ch in s if unicodedata.category(ch) != "Mn").lower()


def tokenize(text: str) -> List[str]:
    """Tách từ tiếng Việt và chữ số, giữ dấu gạch nối (cho số hiệu ví dụ 123/QĐ-BGH)."""
    if not text:
        return []
    return re.findall(r'[a-zA-Z0-9àáảãạăắằẳẵặâấầẩẫậèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵđ\-]+', text.lower())


def _nfc(text: Any) -> str:
    return unicodedata.normalize("NFC", str(text or ""))


class ChunkStore:
    def __init__(self, storage_path: str):
        self.path = os.path.join(storage_path, DB_NAME)
        # Nạp tài liệu chạy ở luồng phụ còn tìm kiếm chạy ở luồng chính: dùng chung kết nối, khoá từng thao tác
        self._lock = threading.RLock()
        self._db = sqlite3.connect(self.path, check_same_thread=False, timeout=30)
        self._db.execute("PRAGMA journal_mode=WAL")
        self._db.execute("PRAGMA synchronous=NORMAL")
        with self._db:
            self._db.execute("""CREATE TABLE IF NOT EXISTS chunks(
                id INTEGER PRIMARY KEY, chunk_id TEXT, file_id TEXT, level INTEGER NOT NULL,
                page INTEGER NOT NULL, words INTEGER NOT NULL, folded TEXT NOT NULL, data TEXT NOT NULL)""")
            self._db.execute("CREATE INDEX IF NOT EXISTS ix_chunks_file ON chunks(file_id)")
            self._db.execute("CREATE INDEX IF NOT EXISTS ix_chunks_level ON chunks(level, words)")
            # tokenchars '-' giữ nguyên cụm như "QĐ-BGH"; giữ dấu tiếng Việt để không lẫn nghĩa
            self._db.execute("""CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
                code, title, body, lv, tokenize="unicode61 remove_diacritics 0 tokenchars '-'")""")
            self._db.execute("CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT)")
        # Đoạn đã xoá bị ghi đè bằng số 0, không nằm lại trong tệp SQLite
        self._db.execute("PRAGMA secure_delete=ON")
        try:
            with self._db:
                self._db.execute("INSERT INTO chunks_fts(chunks_fts, rank) VALUES('secure-delete', 1)")
        except sqlite3.DatabaseError:
            pass  # SQLite cũ hơn 3.42 chưa có tuỳ chọn này cho chỉ mục toàn văn
        self._migrate_legacy(storage_path)

    def _migrate_legacy(self, storage_path: str) -> None:
        """Chuyển kho JSON cũ sang SQLite đúng một lần. Lỗi đọc thì dừng hẳn, không coi là kho rỗng."""
        legacy = os.path.join(storage_path, LEGACY_JSON)
        with self._lock:
            done = self._db.execute("SELECT 1 FROM meta WHERE key='migrated'").fetchone()
            if not done and os.path.exists(legacy):
                with open(legacy, "r", encoding="utf-8") as f:
                    old = json.load(f)
                with self._db:
                    self._insert(old)
                    self._db.execute("INSERT INTO meta VALUES('migrated', ?)", (str(len(old)),))
                print(f"[ChunkStore] Đã chuyển {len(old)} đoạn từ {LEGACY_JSON} sang {DB_NAME}.")
            elif not done:
                with self._db:
                    self._db.execute("INSERT INTO meta VALUES('migrated', '0')")
            # Đổi tên để tệp cũ không bị hiểu nhầm là kho đang dùng
            if os.path.exists(legacy):
                os.replace(legacy, os.path.join(storage_path, MIGRATED_JSON))

    def _insert(self, chunks: Iterable[Dict[str, Any]]) -> None:
        for c in chunks:
            code, title, text = c.get("document_code", ""), c.get("title", ""), c.get("text", "")
            folded = "\n".join(fold_text(v) for v in (code, title, c.get("file_id", ""), text))
            cur = self._db.execute(
                "INSERT INTO chunks(chunk_id, file_id, level, page, words, folded, data) VALUES(?,?,?,?,?,?,?)",
                (str(c.get("chunk_id", "")), c.get("file_id"), int(c.get("security_level_id", 1)),
                 int(c.get("page", 1)), len(tokenize(f"{code} {title} {text}")), folded,
                 json.dumps(c, ensure_ascii=False)))
            self._db.execute("INSERT INTO chunks_fts(rowid, code, title, body, lv) VALUES(?,?,?,?,?)",
                             (cur.lastrowid, _nfc(code), _nfc(title), _nfc(text),
                              f"cap{int(c.get('security_level_id', 1))}"))

    def _delete(self, file_id: str) -> int:
        self._db.execute("DELETE FROM chunks_fts WHERE rowid IN (SELECT id FROM chunks WHERE file_id=?)", (file_id,))
        return self._db.execute("DELETE FROM chunks WHERE file_id=?", (file_id,)).rowcount

    def replace(self, chunks: List[Dict[str, Any]]) -> None:
        """Thay toàn bộ đoạn của các tài liệu có trong danh sách, trong một giao dịch."""
        with self._lock, self._db:
            for fid in {c["file_id"] for c in chunks if "file_id" in c}:
                self._delete(fid)
            self._insert(chunks)

    def delete_file(self, file_id: str) -> int:
        with self._lock:
            with self._db:
                removed = self._delete(file_id)
            # Ép ghi vào tệp chính và xoá tệp ghi tạm (WAL), nếu không chữ đã xoá còn nằm trong đó
            if removed:
                self._db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            return removed

    def clear(self) -> None:
        with self._lock, self._db:
            self._db.execute("DELETE FROM chunks_fts")
            self._db.execute("DELETE FROM chunks")

    def has_level_below(self, file_id: str, level: int) -> bool:
        with self._lock:
            return self._db.execute("SELECT 1 FROM chunks WHERE file_id=? AND level<? LIMIT 1",
                                    (file_id, int(level))).fetchone() is not None

    def count(self) -> int:
        with self._lock:
            return self._db.execute("SELECT COUNT(*) FROM chunks").fetchone()[0]

    def file_ids(self) -> List[str]:
        with self._lock:
            return [r[0] for r in self._db.execute("SELECT DISTINCT file_id FROM chunks WHERE file_id IS NOT NULL")]

    def document_chunks(self, file_id: str, max_level: int) -> List[Dict[str, Any]]:
        with self._lock:
            rows = self._db.execute("SELECT data FROM chunks WHERE file_id=? AND level<=? ORDER BY page, id",
                                    (file_id, int(max_level))).fetchall()
        return [json.loads(r[0]) for r in rows]

    def find_containing(self, folded_terms: List[str]) -> List[Dict[str, Any]]:
        """Các đoạn có chứa một trong các số hiệu (đã bỏ dấu), ở mọi cấp mật. Người gọi phải tự lọc cấp."""
        terms = [t for t in folded_terms if t]
        if not terms:
            return []
        where = " OR ".join("instr(folded, ?) > 0" for _ in terms)
        with self._lock:
            rows = self._db.execute(f"SELECT data FROM chunks WHERE {where} ORDER BY id", terms).fetchall()
        return [json.loads(r[0]) for r in rows]

    def keyword_search(self, query: str, max_level: int, file_id: Optional[str] = None,
                       limit: int = 15) -> List[Dict[str, Any]]:
        """
        Tìm theo từ khoá, chỉ trong các đoạn có cấp mật <= max_level (lọc ngay trong câu SQL).
        FTS5 lọc nhanh CANDIDATES đoạn ứng viên, rồi chấm lại bằng BM25 của hệ thống: số hiệu nặng 2,5 lần,
        tiêu đề 1,8 lần, chứa nguyên cụm câu hỏi được cộng 5 điểm.
        """
        query_tokens = tokenize(unicodedata.normalize("NFC", query or ""))
        words = [w.replace('"', "") for w in query_tokens]
        if not words:
            return []
        # Cấp mật được lọc hai lần: ngay trong chỉ mục FTS5 (cột lv) và ở bảng chunks
        levels = " OR ".join(f'"cap{n}"' for n in range(0, int(max_level) + 1))

        def match(expr: str) -> str:
            return f"{{code title body}} : ({expr}) AND lv : ({levels})"

        scope = " FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.rowid WHERE chunks_fts MATCH ? AND c.level <= ?"
        extra: List[Any] = [int(max_level)]
        stats = "SELECT COUNT(*), AVG(words) FROM chunks WHERE level <= ?"
        if file_id:
            scope += " AND c.file_id = ?"
            extra.append(file_id)
            stats += " AND file_id = ?"
        pick = "SELECT c.id" + scope + " ORDER BY bm25(chunks_fts, 2.5, 1.8, 1.0, 0.0), c.id LIMIT ?"
        unique = list(dict.fromkeys(words))
        any_word = " OR ".join(f'"{w}"' for w in unique)
        phrase = '"' + " ".join(words) + '"'
        with self._lock:
            total, avg_words = self._db.execute(stats, extra).fetchone()
            if not total:
                return []
            ids = set()
            for expr in (phrase, any_word):
                ids.update(r[0] for r in self._db.execute(pick, [match(expr)] + extra + [CANDIDATES]))
            # Số đoạn chứa từng từ, tính trên toàn bộ phần kho người hỏi được xem (không chỉ ứng viên)
            df = {}
            for w in unique:
                if file_id:
                    row = self._db.execute("SELECT COUNT(*)" + scope, [match(f'"{w}"')] + extra).fetchone()
                else:
                    row = self._db.execute("SELECT COUNT(*) FROM chunks_fts WHERE chunks_fts MATCH ?",
                                           (match(f'"{w}"'),)).fetchone()
                df[w] = row[0]
            marks = ",".join("?" * len(ids))
            rows = self._db.execute(f"SELECT data FROM chunks WHERE id IN ({marks}) ORDER BY id", sorted(ids)).fetchall()
        return self._rank(query, words, [json.loads(r[0]) for r in rows], df, total, avg_words)[:limit]

    @staticmethod
    def _rank(query: str, words: List[str], candidates: List[Dict[str, Any]], df: Dict[str, int],
              total: int, avg_words: float) -> List[Dict[str, Any]]:
        k1, b = 1.5, 0.75
        clean_q = " ".join(unicodedata.normalize("NFC", query).lower().split())
        scored = []
        for c in candidates:
            code, title = c.get("document_code", ""), c.get("title", "")
            content = f"{code} {title} {c.get('text', '')}"
            tokens = tokenize(content)
            counts, in_code, in_title = Counter(tokens), set(tokenize(code)), set(tokenize(title))
            score = 0.0
            for w in words:
                if w not in counts:
                    continue
                f, n = counts[w], df.get(w) or 1
                idf = math.log(1 + (total - n + 0.5) / (n + 0.5))
                term = idf * f * (k1 + 1) / max(0.001, f + k1 * (1 - b + b * len(tokens) / max(1.0, avg_words or 1.0)))
                score += term * (2.5 if w in in_code else 1.8 if w in in_title else 1.0)
            if clean_q in " ".join(content.lower().split()):
                score += 5.0
            if score > 0.05:
                item = dict(c)
                item["score"] = round(score, 4)
                scored.append(item)
        scored.sort(key=lambda x: x["score"], reverse=True)
        return scored
