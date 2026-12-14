"""Coordinate processes with OS locks at batch boundaries. / Phối hợp hai tiến trình qua khóa hệ điều hành ở ranh giới lô."""
import sqlite3
from contextlib import closing, contextmanager


@contextmanager
def gpu_slot(root, query=False):
    """Queries hold read locks; intake waits at batch boundaries, with crash-safe cleanup. / Truy vấn giữ khóa đọc; mỗi lô nạp đợi truy vấn nhả khóa, tự dọn khi tiến trình chết."""
    root.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(root / "gpu-priority.sqlite3", timeout=600)) as db:
        # Acquire a real read lock with SELECT on a dedicated SQLite guard file. / Một truy vấn mở giao dịch đọc. Lệnh SELECT thực sự lấy khóa đọc trên tệp SQLite riêng.
        if query:
            db.execute("BEGIN")
            db.execute("SELECT count(*) FROM sqlite_master").fetchone()
        else:
            # Writers wait for reader locks before using the device. / Lô ghi phải chờ các khóa đọc được nhả trước khi dùng thiết bị.
            db.execute("BEGIN EXCLUSIVE")
        try:
            yield
        finally:
            # End the GPU-admission transaction to release its lock even on failure. / Giao dịch chỉ đại diện cho lượt sử dụng GPU. Kết thúc nó để nhả khóa kể cả khi có lỗi.
            db.rollback()


@contextmanager
def embedding_slot(root, timeout=900):
    """Run one document embedding batch at a time across worker processes. / Mỗi lúc chỉ một lô embedding giữa các tiến trình tài liệu."""
    # Parallel batches only split the same cores or VRAM and delay every document. / Lô song song chỉ chia nhau cùng lõi hoặc VRAM và làm mọi tài liệu chậm hơn.
    root.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(root / "embedding-slot.sqlite3", timeout=timeout)) as db:
        db.execute("BEGIN EXCLUSIVE")
        try:
            yield
        finally:
            db.rollback()
