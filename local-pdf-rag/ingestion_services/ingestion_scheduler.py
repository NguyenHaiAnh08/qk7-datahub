"""Document admission and fair page dispatch / Điều phối tài liệu và trang."""
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from threading import Condition


def document_capacity(config):
    """Document slots are orchestrators, not raster workers / Slot điều phối, không phải CPU OCR."""
    # Do not collapse to one on low free RAM or few cores; CPU pool bounds raster work.
    # Không ép về một khi RAM rảnh thấp hoặc ít lõi; pool CPU giới hạn xử lý ảnh.
    return max(1, min(8, int(config.get('active_documents', 3))))


def document_executor(config):
    """Use the same policy for startup and tests / Dùng chung chính sách khởi động và kiểm thử."""
    return ThreadPoolExecutor(max_workers=document_capacity(config), thread_name_prefix='rag-ingestion')


class PageAdmission:
    """Bound submitted futures and rotate between waiting documents / Chia lượt giữa tài liệu chờ."""
    def __init__(self, workers):
        """Set global page capacity / Khởi tạo giới hạn trang toàn cục."""
        self.capacity = max(1, workers)
        self.running = 0
        self.waiting = deque()
        self.last = None
        self.changed = Condition()

    def _next(self):
        """Select the next version fairly / Chọn phiên bản tiếp theo công bằng."""
        # Prefer another version, preserving FIFO within each version.
        # Ưu tiên phiên bản khác, giữ FIFO trong từng phiên bản.
        return next((item for item in self.waiting if item[0] != self.last),
                    self.waiting[0] if self.waiting else None)

    @contextmanager
    def slot(self, version):
        """Hold until the actual worker stops / Giữ slot đến khi worker thật kết thúc."""
        ticket = (version, object())
        with self.changed:
            self.waiting.append(ticket)
            self.changed.wait_for(lambda: self.running < self.capacity and self._next() == ticket)
            self.waiting.remove(ticket)
            self.running += 1
            self.last = version
            self.changed.notify_all()
        try:
            yield
        finally:
            with self.changed:
                self.running -= 1
                self.changed.notify_all()
