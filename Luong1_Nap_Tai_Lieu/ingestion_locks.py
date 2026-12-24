"""Cross-process guards; SQLite transactions remain short and atomic. / Khóa liên tiến trình; giao dịch SQLite vẫn ngắn và nguyên tử."""
import sqlite3
from contextlib import closing, contextmanager

@contextmanager
def _lock(path, exclusive, timeout):
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path, timeout=timeout)) as db:
        # Keep rollback-journal locking on these dedicated guard files. / Giữ cơ chế khóa rollback journal trên các tệp khóa riêng.
        db.execute('BEGIN EXCLUSIVE' if exclusive else 'BEGIN')
        if not exclusive:
            db.execute('SELECT count(*) FROM sqlite_master').fetchone()
        try:
            yield
        finally:
            db.rollback()

@contextmanager
def worker_lock(root):
    """Exclusive administrative guard: never reset during ingestion. / Khóa quản trị độc quyền, không reset trong khi đang nạp."""
    with _lock(root/'worker.sqlite3', True, 0):
        yield

@contextmanager
def version_lock(root, version, wait=0):
    """Allow different versions concurrently, never duplicate one version. / Cho chạy đồng thời các phiên bản khác nhau, không chạy trùng một phiên bản."""
    # wait>0 lets a worker outlast a short review save instead of failing at once. / wait>0 cho worker chờ qua một lần lưu xác minh ngắn thay vì thất bại ngay.
    with _lock(root/'worker.sqlite3', False, 30):
        with _lock(root/'locks'/f'version-{int(version)}.sqlite3', True, wait):
            yield

@contextmanager
def schema_lock(root):
    with _lock(root/'schema.sqlite3', True, 30):
        yield
