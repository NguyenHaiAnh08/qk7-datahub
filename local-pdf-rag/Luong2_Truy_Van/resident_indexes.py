"""Read-only FAISS graphs with bounded residency and revision checks. / Đồ thị FAISS chỉ đọc, giới hạn thường trú và kiểm tra revision."""
from collections import OrderedDict
from pathlib import Path
from threading import Lock


class IndexRegistry:
    """Keep a small set of immutable graphs in the shared runtime. / Giữ ít đồ thị bất biến trong runtime dùng chung."""

    def __init__(self, count=16, max_bytes=256 * 1024 * 1024):
        self.lock = Lock()
        self.entries = OrderedDict()
        self.count = count
        self.max_bytes = max_bytes
        self.bytes = 0

    def get(self, filename):
        """Invalidate a deleted or replaced graph, even under a reused version ID. / Vô hiệu đồ thị bị xóa hoặc thay thế, kể cả khi dùng lại ID phiên bản."""
        import faiss
        from storage.binary_index import Searcher, paths

        path = Path(filename).resolve()
        binary, floats = paths(path.parent, path.name)
        if binary.exists():
            path = binary.resolve()  # Binary + rescore index replaces the legacy HNSW graph / Chỉ mục nhị phân thay đồ thị HNSW cũ.
        with self.lock:
            stat = path.stat()
            identity = stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns, stat.st_ino
            entry = self.entries.pop(path, None)
            if entry and entry[0] == identity:
                self.entries[path] = entry
                return entry[1]
            if entry:
                self.bytes -= entry[0][0]
            graph = Searcher(path, floats) if path == binary.resolve() else faiss.read_index(str(path))
            if 0 < stat.st_size <= self.max_bytes and self.count:
                self.entries[path] = identity, graph
                self.bytes += stat.st_size
                while len(self.entries) > self.count or self.bytes > self.max_bytes:
                    _, (old, _) = self.entries.popitem(last=False)
                    self.bytes -= old[0]
            return graph


REGISTRY = IndexRegistry()


def search(root, versions, vector, limit, name="vectors.faiss"):
    """Search only selected versions; the query worker filters IDs again in SQL. / Chỉ tìm trên phiên bản đã chọn; worker truy vấn lọc lại ID trong SQL.

    name selects the sentence graph or the passage graph. / name chọn đồ thị câu hoặc đồ thị passage.
    """
    hits, failed = [], 0
    for version in versions:
        try:
            path = root / "versions" / str(version) / name
            from storage.binary_index import paths
            if name != "vectors.faiss" and not path.exists() and not paths(path.parent, name)[0].exists():
                continue  # Versions built before passages have no passage graph. / Bản dựng trước khi có passage không có đồ thị passage.
            graph = REGISTRY.get(path)
            if graph.d != vector.shape[1]:
                failed += 1
                continue
            scores, ids = graph.search(vector, limit)
            hits.extend((float(score), int(cid)) for score, cid in zip(scores[0], ids[0]) if cid >= 0)
        except (ImportError, OSError, RuntimeError):
            failed += 1
    return sorted(hits, reverse=True)[:limit], failed
