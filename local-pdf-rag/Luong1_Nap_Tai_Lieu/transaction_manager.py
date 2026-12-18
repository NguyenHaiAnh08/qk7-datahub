"""Serialize index mutations across processes without holding locks during inference. / Tuần tự hóa ghi chỉ mục liên tiến trình, không giữ khóa khi suy luận."""
import sqlite3
import time
from pathlib import Path


class ManagedConnection(sqlite3.Connection):
    """Use a separate SQLite guard for short write transactions. Readers remain concurrent in WAL. This is not a centralized RPC writer. / Dùng khóa SQLite riêng cho giao dịch ghi ngắn; WAL vẫn cho đọc đồng thời, không qua writer RPC tập trung."""



    guard = None
    guard_path = None

    def _acquire(self):
        if self.guard is not None or self.guard_path is None:
            return
        guard = sqlite3.connect(self.guard_path, timeout=30)
        try:
            guard.execute('BEGIN EXCLUSIVE')
        except BaseException:
            guard.close()
            raise
        self.guard = guard

    def _release(self):
        guard, self.guard = self.guard, None
        if guard is not None:
            guard.close()

    def execute(self, sql, parameters=()):
        word = sql.lstrip().split(None, 1)[0].upper()
        write = word in {'BEGIN', 'INSERT', 'UPDATE', 'DELETE', 'REPLACE', 'CREATE', 'DROP', 'ALTER'}
        if write:
            self._acquire()
        try:
            return super().execute(sql, parameters)
        except BaseException:
            if not self.in_transaction:
                self._release()
            raise
        finally:
            if write and not self.in_transaction:
                self._release()

    def executemany(self, sql, parameters):
        self._acquire()
        try:
            return super().executemany(sql, parameters)
        finally:
            if not self.in_transaction:
                self._release()

    def commit(self):
        try:
            return super().commit()
        finally:
            if not self.in_transaction:
                self._release()

    def rollback(self):
        try:
            return super().rollback()
        finally:
            self._release()

    def __exit__(self, typ, value, traceback):
        try:
            return super().__exit__(typ, value, traceback)
        finally:
            if not self.in_transaction:
                self._release()

    def close(self):
        try:
            return super().close()
        finally:
            self._release()


def retry_busy(operation, attempts=4):
    """Retry only whole, rollback-safe operations on fresh connections. / Chỉ thử lại toàn bộ thao tác có thể rollback trên kết nối mới."""
    for attempt in range(attempts):
        try:
            return operation()
        except sqlite3.OperationalError as exc:
            code = getattr(exc, 'sqlite_errorcode', 0) or 0
            if code & 255 not in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED) or attempt == attempts-1:
                raise
            time.sleep(.05 * 2**attempt)
