"""Authenticated loopback writer for the index database; reads stay local in WAL. / Writer loopback có xác thực; đọc cục bộ qua WAL."""
from contextlib import closing
import json
from multiprocessing.connection import Listener, AuthenticationError
import os
from pathlib import Path
import secrets
import sqlite3
from threading import Thread, Event
from queue import Queue, Full, Empty

from storage.database_client import _encode, _decode, Row, Cursor, enabled, WriterConnection


# JSON (not pickle) prevents executing arbitrary objects from an IPC payload. / Dùng JSON thay pickle để payload IPC không thực thi đối tượng tùy ý.


def _session(link, root):
    """Execute requests on one transactional writer connection. / Thực hiện yêu cầu trên một kết nối writer có giao dịch."""
    from Luong1_Nap_Tai_Lieu.index import local_connect
    # Only one session executes here. A disconnected client rolls back automatically. / Mỗi lúc chỉ chạy một phiên; mất kết nối sẽ tự rollback.
    with link, closing(local_connect(root)) as db:
        while link.poll(60):
            try: request=_decode(link.recv_bytes(64*1024*1024))
            except (EOFError,OSError): return
            try:
                op=request['op']
                if op=='commit': db.commit(); result={}
                elif op=='rollback': db.rollback(); result={}
                elif op in ('execute','executemany'):
                    cur=getattr(db,op)(request['sql'],request.get('params',[]))
                    try:
                        columns=[c[0] for c in cur.description] if cur.description else []
                        result=dict(columns=columns, rows=[list(row) for row in cur] if columns else [],
                                    rowcount=cur.rowcount,lastrowid=cur.lastrowid)
                    finally: cur.close()
                else: raise ValueError('INVALID_WRITER_OPERATION')
                link.send_bytes(_encode({'value':result}))
                if op in ('commit','rollback'): return
            except Exception as exc:
                link.send_bytes(_encode({'error':str(exc),'code':getattr(exc,'sqlite_errorcode',None),
                                         'name':getattr(exc,'sqlite_errorname',None),
                                         'type':type(exc).__name__}))


def start(root):
    """Start after schema migration, before any worker is spawned. / Khởi động sau nâng cấp schema, trước khi tạo worker."""
    root=Path(root).resolve()
    from Luong1_Nap_Tai_Lieu.index import local_connect
    with closing(local_connect(root)): pass
    key=secrets.token_bytes(32)
    listener=Listener(('127.0.0.1',0),backlog=64,authkey=key)
    os.environ.update(RAG_WRITER_PORT=str(listener.address[1]),RAG_WRITER_KEY=key.hex(),RAG_WRITER_ROOT=str(root))
    # Authentication and admission are independent of the active transaction. A bounded queue makes overload explicit rather than spawning writers. / Xác thực độc lập với giao dịch; hàng đợi giới hạn báo rõ quá tải.

    sessions=Queue(maxsize=32)
    stopping=Event()
    def execute_sessions():
        """Run admitted writer sessions one at a time. / Xử lý lần lượt các phiên writer đã nhận."""
        while not stopping.is_set():
            try: link=sessions.get(timeout=.2)
            except Empty: continue
            try: _session(link,root)
            except (OSError,EOFError,ValueError,sqlite3.Error): link.close()
            finally: sessions.task_done()
        while True:
            try: sessions.get_nowait().close(); sessions.task_done()
            except Empty: break
    def serve():
        """Accept authenticated clients into the bounded queue. / Nhận client đã xác thực vào hàng đợi giới hạn."""
        while not stopping.is_set():
            try: link=listener.accept()
            except AuthenticationError: continue
            except OSError: return
            try: sessions.put(link,timeout=.2)
            except Full: link.close()
    Thread(target=execute_sessions,daemon=True,name='rag-db-writer').start()
    Thread(target=serve,daemon=True,name='rag-db-admission').start()
    class Service:
        address=listener.address
        def close(self):
            """Stop admitting writer connections. / Ngừng nhận kết nối writer mới."""
            stopping.set()
            listener.close()
    return Service()
