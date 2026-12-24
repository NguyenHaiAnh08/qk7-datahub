"""Bounded CPU lookahead for the next queued PDF. / Trích trước có giới hạn cho PDF đang chờ."""
from contextlib import closing
from pathlib import Path
from threading import Lock
import json
import shutil
import sqlite3
import tempfile
import time
from uuid import uuid4

import psutil


class Lookahead:
    """Use spare pool time without opening another index worker. / Tận dụng pool rảnh, không thêm worker lập chỉ mục."""

    def __init__(self, root, pool, prepare):
        self.root, self.pool, self.prepare = root, pool, prepare
        self.lock = Lock()
        self.pending = {}
        self.temp = tempfile.TemporaryDirectory(dir=root, prefix="prefetch-")

    @staticmethod
    def key(source, version, page, request):
        stat = source.stat()
        return (source, version, page, stat.st_size, stat.st_mtime_ns, request["models"],
                json.dumps(request["config"], sort_keys=True))

    def schedule(self, request):
        """Only speculate on pristine queued PDFs. / Chỉ trích trước PDF mới chưa có checkpoint."""
        cfg = request["config"]
        limit = min(2, int(cfg.get("prefetch_pages", 0)))
        if limit < 1 or not cfg.get("gguf_embedding") or psutil.virtual_memory().available < 2 * 1024**3:
            return
        with self.lock:
            with closing(sqlite3.connect((self.root/"index.sqlite3").as_uri()+"?mode=ro", uri=True)) as db:
                for key, (future, path, started) in list(self.pending.items()):
                    row = db.execute("SELECT status FROM versions WHERE id=?", (key[1],)).fetchone()
                    if future.done() and (not row or row[0] not in ("QUEUED","RUNNING") or time.time()-started>300):
                        self.pending.pop(key)
                        shutil.rmtree(path)
                row = db.execute("""SELECT id,original FROM versions v WHERE status='QUEUED'
                    AND NOT EXISTS(SELECT 1 FROM extraction_pages WHERE version=v.id)
                    ORDER BY id LIMIT 1""").fetchone()
            if not row:
                return
            version, name = row
            source = Path(name).resolve()
            if source.suffix.lower() != ".pdf" or not source.is_relative_to(self.root/"originals"):
                return
            for n in range(1, limit+1):
                key = self.key(source, version, n, request)
                if key in self.pending or len(self.pending) >= limit:
                    continue
                path = Path(self.temp.name)/uuid4().hex
                path.mkdir()
                future = self.pool.submit(self.prepare, path.name, str(source), str(path),
                                          cfg, request["models"], n, version, False)
                self.pending[key] = (future, path, time.time())

    def take(self, source, folder, version, request):
        """Reuse only identical inputs, never replace existing artifacts. / Chỉ dùng khi đầu vào khớp, không ghi đè."""
        key = self.key(source, version, int(request["page"]), request)
        with self.lock:
            item = self.pending.pop(key, None)
        if not item:
            return None
        future, path, started = item
        try:
            value = future.result()
            if not value or len(json.dumps(value).encode()) > request["config"].get("prefetch_bytes", 4194304):
                return None
            files = [f for f in path.rglob("*") if f.is_file()]
            if any((folder/f.relative_to(path)).exists() for f in files):
                return None
            for f in files:
                target = folder/f.relative_to(path)
                target.parent.mkdir(parents=True, exist_ok=True)
                with f.open("rb") as src, target.open("xb") as dst:
                    shutil.copyfileobj(src, dst)
            return value, started
        finally:
            shutil.rmtree(path)

    def close(self):
        self.temp.cleanup()
