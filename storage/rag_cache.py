"""Small persistent disk cache; failures do not block corpus access or queries. / Cache persistent nhỏ trên đĩa. Lỗi cache không chặn kho hoặc lượt hỏi."""
import hashlib
import json
from pathlib import Path
import sqlite3
from time import time


LIMITS = {1: 512, 2: 1024, 3: 512, 4: 192, 5: 384, 6: 512}
TTL = {1: 86400, 2: 7 * 86400, 3: 86400, 4: 86400, 5: 86400, 6: 30 * 86400}
PAYLOAD = {1: 128, 2: 24_000, 3: 8_000, 4: 96_000, 5: 24_000, 6: 12_000}


def key(*value):
    """Hash a stable JSON representation for a cache key. / Băm biểu diễn JSON ổn định để tạo khóa cache."""
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


class Cache:
    def __init__(self, root):
        """Resolve the optional persistent cache database. / Xác định cơ sở dữ liệu cache bền vững tùy chọn."""
        self.path = Path(root) / "rag_cache.sqlite3" if root is not None else None

    def open(self):
        """Open the bounded SQLite cache and initialize its schema. / Mở cache SQLite có giới hạn và khởi tạo schema."""
        db = sqlite3.connect(self.path, timeout=.2)
        try:
            db.execute("PRAGMA cache_size=-1024")
            db.execute("PRAGMA max_page_count=16384")
            db.execute("""CREATE TABLE IF NOT EXISTS cache (
                        layer INTEGER, id TEXT, payload TEXT, updated INTEGER,
                        PRIMARY KEY(layer,id)) WITHOUT ROWID""")
        except sqlite3.Error:
            db.close()
            raise
        return db

    def get(self, layer, id_):
        """Read an unexpired payload from the requested layer. / Đọc payload chưa hết hạn ở tầng được yêu cầu."""
        if self.path is None or not self.path.is_file():
            return None
        try:
            from contextlib import closing

            with closing(self.open()) as db:
                row = db.execute("SELECT payload FROM cache WHERE layer=? AND id=? AND updated>=?",
                                 (layer, id_, int(time()) - TTL[layer])).fetchone()
                return json.loads(row[0]) if row else None
        except (sqlite3.Error, OSError, ValueError):
            return None

    def put(self, layer, id_, value):
        """Save a bounded payload and evict stale layer entries. / Lưu payload có giới hạn và loại mục cũ trong tầng."""
        if self.path is None:
            return
        payload = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
        if len(payload.encode()) > PAYLOAD[layer]:
            return
        try:
            from contextlib import closing

            with closing(self.open()) as db, db:
                db.execute("DELETE FROM cache WHERE layer=? AND updated<?", (layer, int(time()) - TTL[layer]))
                db.execute("INSERT OR REPLACE INTO cache VALUES(?,?,?,?)", (layer, id_, payload, int(time())))
                db.execute("""DELETE FROM cache WHERE layer=? AND id IN
                           (SELECT id FROM cache WHERE layer=? ORDER BY updated DESC,id LIMIT -1 OFFSET ?)""",
                           (layer, layer, LIMITS[layer]))
        except (sqlite3.Error, OSError):
            pass


def summary(db, version, cache, *, revision=None, is_heading=None):
    """Cache representative source IDs across pages while retaining document order. / Cache ID nguồn đại diện qua các trang, giữ thứ tự tài liệu."""
    id_ = key("summary-v2", version, revision)
    hit = cache.get(6, id_)
    if hit:
        return hit
    import re

    pages = [row[0] for row in db.execute(
        "SELECT DISTINCT page FROM chunks WHERE version=? ORDER BY page", (version,))]
    if len(pages) > 12:
        pages = [pages[round(i * (len(pages) - 1) / 11)] for i in range(12)]
    if is_heading is None:
        is_heading = re.compile(r"^\s*(?:[IVXLCDM]+[.]|CHƯƠNG|PHẦN)\s+\S", re.I).match
    opening, continuation, sections, middle = [], [], [], []
    for page in pages:
        rows = db.execute("SELECT id,raw FROM chunks WHERE version=? AND page=? ORDER BY id LIMIT 80",
                          (version, page)).fetchall()
        meaningful = [cid for cid, raw in rows if len(raw.strip()) >= 24]
        opening.extend(meaningful[:1])
        continuation.extend(meaningful[1:2])
        anchor = max(2, len(meaningful) // 2)
        middle.extend(meaningful[anchor:anchor + 2])
        for i, (_, text) in enumerate(rows):
            if is_heading(text):
                sections.extend(cid for cid, _ in rows[i:i + 2])
    result = list(dict.fromkeys(opening + sections + continuation + middle))[:64]
    if result:
        cache.put(6, id_, result)
    return result
