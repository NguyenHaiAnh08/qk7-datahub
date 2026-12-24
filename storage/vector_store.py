"""Opt-in bounded persistent embedding cache; no raw source text is stored. / Cache embedding bền vững tùy chọn, có giới hạn và không lưu chữ nguồn."""
from contextlib import closing
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import sqlite3
import time


# Same encoder space, distinct document input for reuse. / Cùng không gian vector, tách khóa tái sử dụng.
COMPACT_INPUT = "compact-v1:"


def embedding_fingerprint(revision, identity):
    """Bind reusable vectors to an immutable encoder and output representation. / Gắn vector dùng lại với encoder bất biến và dạng đầu ra."""
    if identity:
        return hashlib.sha256(repr((revision, identity, "l2-f32-v1")).encode()).hexdigest()


@lru_cache(maxsize=8)
def checkpoint_fingerprint(folder):
    """Hash actual model and tokenizer bytes once per resident-model lifetime. / Băm byte trọng số và tokenizer thật một lần trong vòng đời model thường trú."""
    root=Path(folder).resolve()
    digest=hashlib.sha256()
    files=sorted(p for p in root.rglob('*') if p.is_file() and p.suffix.lower() in
                 {'.json','.safetensors','.bin','.pt','.model','.txt','.onnx','.data','.tiktoken'})
    if not files: raise ValueError('EMPTY_MODEL_FINGERPRINT')
    for path in files:
        with path.open('rb') as stream:
            value=hashlib.file_digest(stream,'sha256').hexdigest()
        digest.update(json.dumps([path.relative_to(root).as_posix(),value]).encode())
    return digest.hexdigest()


class PersistentVectors:
    """SQLite cache is separate from the authoritative index database. / Cache SQLite tách khỏi cơ sở dữ liệu chỉ mục chính thức."""
    def __init__(self,path,max_mb=128):
        """Set the location and size limit of the persistent vector cache. / Đặt đường dẫn và dung lượng tối đa cho cache vector bền vững."""
        self.path=Path(path)
        self.path.parent.mkdir(parents=True,exist_ok=True)
        self.limit=max(1,int(max_mb))*1024**2
        with closing(self._connect()) as db,db:
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('CREATE TABLE IF NOT EXISTS vectors(key BLOB PRIMARY KEY, value BLOB NOT NULL, touched INTEGER NOT NULL) WITHOUT ROWID')
            db.execute('CREATE INDEX IF NOT EXISTS vector_age ON vectors(touched)')

    def _connect(self):
        """Open the local embedding cache database. / Mở cơ sở dữ liệu cache embedding cục bộ."""
        return sqlite3.connect(self.path,timeout=.5)

    def get(self,key):
        """Load a compatible cached vector by fingerprint. / Đọc vector tương thích theo fingerprint."""
        try:
            with closing(self._connect()) as db:
                row=db.execute('SELECT value FROM vectors WHERE key=?',(key,)).fetchone()
                return row[0] if row else None
        except sqlite3.Error:
            return None

    def put_many(self,values):
        """Cache misses or disk errors never invalidate authoritative vectors. / Cache thiếu hoặc lỗi đĩa không làm mất hiệu lực vector chính thức."""
        if not values:return
        try:
            with closing(self._connect()) as db,db:
                db.executemany('INSERT OR REPLACE INTO vectors VALUES(?,?,?)',
                               [(k,v,time.time_ns()) for k,v in values if len(v)<=self.limit])
                total=db.execute('SELECT COALESCE(sum(length(value)+64),0) FROM vectors').fetchone()[0]
                while total>self.limit:
                    rows=db.execute('SELECT key,length(value)+64 FROM vectors ORDER BY touched LIMIT 128').fetchall()
                    if not rows:break
                    db.executemany('DELETE FROM vectors WHERE key=?',[(r[0],) for r in rows])
                    total-=sum(r[1] for r in rows)
        except sqlite3.Error:
            return
