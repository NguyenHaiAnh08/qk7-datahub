"""SQLite writer IPC client and wire records, without schema dependencies. / Client IPC ghi SQLite và bản ghi truyền, không phụ thuộc schema."""
import base64
from collections import deque
import json
from multiprocessing.connection import Client
import os
from pathlib import Path
import sqlite3


def _encode(value):
    """Serialize values and binary parameters for JSON IPC. / Mã hóa giá trị và tham số nhị phân cho JSON IPC."""
    return json.dumps(value, ensure_ascii=False, default=lambda obj: {'$blob':base64.b64encode(bytes(obj)).decode('ascii')}).encode('utf8')


def _decode(data):
    """Restore binary values from the writer reply. / Khôi phục dữ liệu nhị phân từ phản hồi writer."""
    return json.loads(data, object_hook=lambda obj: base64.b64decode(obj['$blob'],validate=True) if set(obj)=={'$blob'} else obj)


class Row:
    """Match sqlite3.Row's indexed and named access for writer-side queries. / Hỗ trợ truy cập theo tên và vị trí như sqlite3.Row."""
    def __init__(self, columns, values):
        """Bind SQLite column names to the returned values. / Gắn tên cột SQLite với giá trị trả về."""
        self.columns, self.values = columns, values

    def keys(self):
        """Return result column names in query order. / Trả tên cột theo thứ tự truy vấn."""
        return self.columns
    def __iter__(self):
        """Iterate through values in SQLite column order. / Duyệt giá trị theo thứ tự cột SQLite."""
        return iter(self.values)
    def __len__(self):
        """Return the number of columns in the row. / Trả số cột của hàng dữ liệu."""
        return len(self.values)
    def __getitem__(self, key):
        """Resolve a column by name or position. / Lấy cột theo tên hoặc vị trí."""
        return self.values[self.columns.index(key) if isinstance(key,str) else key]


class Cursor:
    def __init__(self, result):
        """Buffer writer results and their SQLite cursor metadata. / Đệm kết quả writer và metadata cursor SQLite."""
        self.lastrowid=result['lastrowid']
        self.rowcount=result['rowcount']
        self.rows=deque(Row(result['columns'],r) for r in result['rows'])
    def fetchone(self):
        """Consume the next buffered row if available. / Lấy hàng tiếp theo trong bộ đệm nếu có."""
        return self.rows.popleft() if self.rows else None
    def fetchmany(self, size=1):
        """Consume up to the requested number of rows. / Lấy tối đa số hàng được yêu cầu."""
        return [self.rows.popleft() for _ in range(min(size,len(self.rows)))]
    def fetchall(self):
        """Consume all remaining result rows. / Lấy toàn bộ hàng kết quả còn lại."""
        return self.fetchmany(len(self.rows))
    def __iter__(self):
        """Consume remaining result rows in query order. / Duyệt hàng còn lại theo thứ tự truy vấn."""
        while self.rows: yield self.rows.popleft()
    def close(self):
        """Discard unconsumed result rows. / Bỏ các hàng kết quả chưa đọc."""
        self.rows.clear()


def enabled(root):
    """Check whether this root has a configured writer service. / Kiểm tra dịch vụ writer đã cấu hình cho thư mục này."""
    return bool(os.getenv('RAG_WRITER_PORT') and os.getenv('RAG_WRITER_KEY') and
                Path(os.environ.get('RAG_WRITER_ROOT','.')).resolve()==Path(root).resolve())


class WriterConnection:
    """Route mutations and all reads inside a transaction to the writer service. / Chuyển thao tác ghi và các lượt đọc trong giao dịch sang writer."""
    def __init__(self, reader):
        """Pair a read-only connection with an on-demand writer session. / Ghép kết nối chỉ đọc với phiên writer mở khi cần."""
        self.reader=reader
        self.reader.execute('PRAGMA query_only=ON')
        self.link=None

    def _request(self,op,**values):
        """Send one writer operation and reconstruct SQLite errors. / Gửi một thao tác writer và khôi phục lỗi SQLite."""
        if self.link is None:
            self.link=Client(('127.0.0.1',int(os.environ['RAG_WRITER_PORT'])),authkey=bytes.fromhex(os.environ['RAG_WRITER_KEY']))
        try:
            self.link.send_bytes(_encode(dict(op=op,**values)))
            if not self.link.poll(90): raise TimeoutError('WRITER_RESPONSE_TIMEOUT: inspect state before retry')
            reply=_decode(self.link.recv_bytes(64*1024*1024))
        except (OSError,EOFError,TimeoutError):
            self._disconnect()
            raise
        if 'error' in reply:
            error_type=sqlite3.IntegrityError if reply.get('type')=='IntegrityError' else sqlite3.OperationalError
            exc=error_type(reply['error'])
            if reply.get('code') is not None: exc.sqlite_errorcode=reply['code']; exc.sqlite_errorname=reply['name']
            raise exc
        return reply['value']

    def _disconnect(self):
        """Release the current writer session. / Giải phóng phiên writer hiện tại."""
        if self.link is not None:
            self.link.close(); self.link=None

    def execute(self,sql,parameters=()):
        """Route reads locally unless a writer transaction is active. / Đọc cục bộ nếu chưa có giao dịch writer."""
        verb=sql.lstrip().split(None,1)[0].upper()
        if self.link is None and verb in ('SELECT','WITH','EXPLAIN','PRAGMA'):
            return self.reader.execute(sql,parameters)
        return Cursor(self._request('execute',sql=sql,params=list(parameters)))

    def executemany(self,sql,parameters):
        """Forward a batch of parameter sets to the writer. / Chuyển lô tham số tới writer."""
        return Cursor(self._request('executemany',sql=sql,params=list(parameters)))

    def commit(self):
        """Commit the remote transaction and release its session. / Commit giao dịch từ xa và giải phóng phiên."""
        if self.link is not None:
            try: self._request('commit')
            finally: self._disconnect()

    def rollback(self):
        """Roll back the remote transaction and release its session. / Rollback giao dịch từ xa và giải phóng phiên."""
        if self.link is not None:
            try: self._request('rollback')
            finally: self._disconnect()

    def __enter__(self):
        """Expose the connection for a transaction block. / Cung cấp kết nối cho khối giao dịch."""
        return self
    def __exit__(self,typ,value,tb):
        """Commit successful blocks and roll back failed blocks. / Commit khi thành công, rollback khi khối lỗi."""
        if typ is None: self.commit()
        else: self.rollback()
        return False
    def close(self):
        """Close the IPC session and its local reader. / Đóng phiên IPC và kết nối đọc cục bộ."""
        # Closing the IPC session without commit forces rollback server-side. / Đóng IPC khi chưa commit sẽ buộc server rollback.
        self._disconnect(); self.reader.close()

