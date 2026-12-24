"""A client dropping mid-handshake must not stop the accept loop.
Client ngắt giữa lúc bắt tay không được làm dừng vòng nhận kết nối."""
from multiprocessing.connection import Client, Listener
import socket
import struct
from threading import Thread

from runtime_support.listener_accept import accepted_links


def _serve(listener, received):
    """Echo once per link / Trả lời một lần cho mỗi kết nối."""
    def run():
        for link in accepted_links(listener):
            with link:
                received.append(link.recv())
                link.send("ok")
    thread = Thread(target=run, daemon=True)
    thread.start()
    return thread


def _drop(address, reset):
    """Connect raw and leave during the handshake / Kết nối thô rồi bỏ giữa chừng."""
    raw = socket.create_connection(address, timeout=5)
    if reset:
        # RST instead of FIN gives the ConnectionResetError seen in the hang.
        # Gửi RST thay vì FIN để có ConnectionResetError như lúc treo.
        raw.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
    else:
        raw.sendall(b"GET /x HTTP/1.1\r\n\r\n")
    raw.close()


def test_failed_handshakes_do_not_stop_accepting(capfd):
    key = b"k" * 32
    listener = Listener(("127.0.0.1", 0), authkey=key)
    received = []
    thread = _serve(listener, received)
    try:
        for reset in (True, False, True):
            _drop(listener.address, reset)
        _wrong = None
        try:
            _wrong = Client(listener.address, authkey=b"x" * 32)
        except Exception:
            pass
        finally:
            if _wrong is not None:
                _wrong.close()
        for turn in range(2):
            with Client(listener.address, authkey=key) as client:
                client.send(turn)
                assert client.poll(10), "accept loop stopped after a bad client"
                assert client.recv() == "ok"
        assert received == [0, 1]
    finally:
        listener.close()
    # Only the first error type is logged / Chỉ ghi tên lỗi đầu tiên.
    assert capfd.readouterr().err.count("lỗi bắt tay (") == 1
    # A closed listener ends the loop / Đóng listener thì vòng lặp kết thúc.
    thread.join(5)
    assert not thread.is_alive()


def test_page_service_survives_a_client_that_leaves(tmp_path, monkeypatch):
    """EOF in the handshake must not end page admission. / EOF lúc bắt tay không được dừng việc nhận trang."""
    import os
    from ingestion_services import global_extraction

    for name in ("PORT", "KEY", "ROOT", "COUNT"):
        monkeypatch.setenv(f"RAG_CPU_POOL_{name}", "")   # Restored after the test. / Khôi phục sau test.
    service = global_extraction.start(tmp_path, {"cpu_workers": 1})
    try:
        address = ("127.0.0.1", int(os.environ["RAG_CPU_POOL_PORT"]))
        for _ in range(3):
            with socket.create_connection(address, timeout=5) as raw:
                raw.shutdown(socket.SHUT_WR)   # A clean end of stream raises EOFError. / Kết thúc luồng sạch gây EOFError.
                raw.recv(256)
        linked = []
        thread = Thread(daemon=True, target=lambda: linked.append(
            Client(address, authkey=bytes.fromhex(os.environ["RAG_CPU_POOL_KEY"]))))
        thread.start()
        thread.join(10)
        assert linked, "page admission stopped after a client left"
        linked[0].close()
    finally:
        service.close()


def test_a_closed_log_pipe_does_not_stop_accepting(monkeypatch):
    """The windowed app may have no readable stderr. / App cửa sổ có thể không còn ống stderr."""
    import sys

    class Broken:
        def write(self, _text):
            raise OSError("closed pipe")
        def flush(self):
            raise OSError("closed pipe")

    key = b"k" * 32
    listener = Listener(("127.0.0.1", 0), authkey=key)
    monkeypatch.setattr(sys, "stderr", Broken())
    thread = _serve(listener, [])
    try:
        _drop(listener.address, True)
        with Client(listener.address, authkey=key) as client:
            client.send(0)
            assert client.poll(10) and client.recv() == "ok"
    finally:
        listener.close()
    thread.join(5)
