"""Keep just-ingested documents in RAM for fast questions (experimental).
Giữ tài liệu vừa nạp trong RAM để hỏi đáp nhanh (thử nghiệm).

Runs inside the long-lived model process. When a version turns READY its vector
graphs, sentences and passages are loaded once; question workers then read them
over IPC and fall back to SQLite for anything missing or stale.
Chạy trong tiến trình model sống suốt phiên. Khi một phiên bản chuyển READY, đồ thị
vector, câu và passage được nạp một lần; worker hỏi đáp đọc qua IPC, thiếu hoặc cũ
thì đọc lại SQLite.
"""
from contextlib import closing
import sqlite3


def identity(root, version):
    """Change marker: the version's graph files / Dấu thay đổi: tệp đồ thị của phiên bản."""
    folder = root / "versions" / str(version)
    marks = []
    for path in sorted(folder.glob("*")):
        if path.suffix in (".faiss", ".bin", ".npy") or path.name == "manifest.json":
            stat = path.stat()
            marks.append((path.name, stat.st_size, stat.st_mtime_ns))
    return tuple(marks)


def _rows_size(rows):
    """Rough bytes of stored text / Ước lượng dung lượng chữ đã lưu."""
    return sum(sum(len(str(v)) * 2 + 16 for v in row.values()) + 64 for row in rows.values())


class RecentDocuments:
    """Per-version RAM copy kept in a shared byte budget / Bản sao RAM theo phiên bản, dùng chung ngân sách byte."""

    def __init__(self, root, cache):
        self.root = root
        self.cache = cache

    def warm(self, version):
        """Load one READY version; returns bytes kept (0 = skipped). / Nạp một phiên bản READY; trả số byte đã giữ."""
        from Luong2_Truy_Van.resident_indexes import REGISTRY
        from storage.binary_index import paths

        folder = self.root / "versions" / str(version)
        for name in ("vectors.faiss", "passages.faiss"):
            path = folder / name
            if path.exists() or paths(folder, name)[0].exists():
                REGISTRY.get(path)  # Graph stays resident for dense search. / Đồ thị giữ thường trú cho tìm vector.
        with closing(sqlite3.connect((self.root / "index.sqlite3").as_uri() + "?mode=ro", uri=True)) as db:
            db.row_factory = sqlite3.Row
            if not db.execute("SELECT 1 FROM versions WHERE id=? AND status='READY'", (version,)).fetchone():
                return 0
            chunks = {r["id"]: dict(r) for r in db.execute(
                "SELECT id,version,page,raw,evidence FROM chunks WHERE version=?", (version,))}
            try:
                passages = {r["id"]: dict(version=r["version"], heading=r["heading"], text=r["text"], members=[])
                            for r in db.execute("SELECT id,version,heading,text FROM passages WHERE version=?", (version,))}
                core = {}
                for pid, cid, is_core in db.execute(
                        "SELECT m.passage,m.chunk,m.core FROM passage_members m JOIN passages p ON p.id=m.passage "
                        "WHERE p.version=? ORDER BY m.passage,m.chunk", (version,)):
                    passages[pid]["members"].append(cid)
                    if is_core:
                        core[cid] = pid
            except sqlite3.OperationalError:
                passages, core = {}, {}  # Library built before passages. / Thư viện tạo trước khi có passage.
        size = _rows_size(chunks) + _rows_size(passages) + 48 * len(core)
        entry = dict(identity=identity(self.root, version), chunks=chunks, passages=passages, core=core)
        self.cache.put(("document", int(version)), entry, size)
        return size if self.cache.get(("document", int(version))) is entry else 0

    def _entry(self, version):
        """Cached version if its files did not change / Bản đã lưu nếu tệp chưa đổi."""
        entry = self.cache.get(("document", int(version)))
        if entry is None or entry["identity"] != identity(self.root, version):
            return None
        return entry

    def lookup(self, kind, ids, versions=None):
        """Rows found in RAM for allowed versions only / Các dòng có trong RAM, chỉ thuộc phiên bản được phép.
        kind: chunks | passages | core. versions=None: every cached version (core maps IDs only).
        versions=None: mọi phiên bản đã lưu (core chỉ ánh xạ ID)."""
        wanted = set(ids)
        found = {}
        if versions is None:
            versions = self.cache.keys_where(lambda key: isinstance(key, tuple) and key[0] == "document")
            versions = [key[1] for key in versions]
        for version in versions:
            entry = self._entry(version)
            if entry is None:
                continue
            table = entry[kind]
            for key in wanted & table.keys():
                found[key] = table[key]
        return found


def from_ram(kind, ids, versions=None):
    """Worker side: rows the model process holds; {} when unavailable.
    Phía worker: các dòng tiến trình model đang giữ; {} khi không dùng được."""
    from model_services.model_client import available, call

    ids = [int(i) for i in ids]
    if not ids or not available():
        return {}
    try:
        pairs = call("recent_rows", [kind, ids, None if versions is None else [int(v) for v in versions]], timeout=3)
    except Exception:
        return {}  # SQLite stays the source of truth. / SQLite vẫn là nguồn gốc.
    return {int(key): value for key, value in pairs}


def warm_later(version):
    """Ask the model process to load a just-published version; never fails ingestion.
    Nhờ tiến trình model nạp phiên bản vừa xuất bản; không làm hỏng lượt nạp."""
    from model_services.model_client import available, call

    if not available():
        return 0
    try:
        return call("warm_document", [int(version)], timeout=120)
    except Exception:
        return 0
