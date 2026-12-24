"""Accept loop that survives failed client handshakes.
Vòng nhận kết nối không chết khi một client bắt tay hỏng."""
from multiprocessing.connection import AuthenticationError
import sys
import time


def accepted_links(listener, name="listener"):
    """Yield authenticated links until the listener is closed.
    Trả lần lượt các kết nối đã xác thực cho tới khi listener bị đóng.

    A client that resets or disconnects during the handshake raises OSError or
    EOFError from accept(); ending the loop there would leave the socket open
    while every later client blocks forever in the handshake. Only a closed
    listener ends the loop.
    Client ngắt giữa lúc bắt tay làm accept() ném OSError/EOFError; nếu thoát
    vòng lặp, socket vẫn mở và mọi client sau treo mãi. Chỉ dừng khi listener đóng.
    """
    reported = False
    while True:
        try:
            yield listener.accept()
        except (AuthenticationError, OSError, EOFError) as error:
            # Listener.close() clears _listener; anything else is one bad client.
            # Listener.close() đặt _listener = None; còn lại là lỗi của một client.
            if getattr(listener, "_listener", None) is None:
                return
            # Log only the first error type so the unknown peer can be identified.
            # Chỉ ghi tên lỗi lần đầu để biết kẻ chạm cổng là gì, không lộ dữ liệu.
            if not reported:
                reported = True
                try:
                    print(f"{name}: bỏ qua client lỗi bắt tay ({type(error).__name__})", file=sys.stderr, flush=True)
                except (OSError, ValueError):
                    pass   # A closed log pipe must not end the loop. / Ống nhật ký đã đóng không được dừng vòng lặp.
            if isinstance(error, AuthenticationError):
                continue
            # Brief pause keeps a persistently failing socket from spinning the CPU.
            # Nghỉ ngắn để socket hỏng kéo dài không làm quay CPU.
            time.sleep(0.01)
