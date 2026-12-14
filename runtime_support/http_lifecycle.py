"""Order HTTP shutdown before socket close / Dừng HTTP trước khi đóng socket."""
from contextlib import contextmanager
from threading import Thread


@contextmanager
def serving(server):
    """Join the polling thread even on UI errors / Chờ luồng phục vụ dừng kể cả khi UI lỗi."""
    thread=Thread(target=server.serve_forever,daemon=True,name='rag-http')
    thread.start()
    try:
        yield thread
    finally:
        server.shutdown()
        thread.join()
