"""Document admission and fair page dispatch / Điều phối tài liệu và trang."""
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from threading import Condition, Lock
import re


def document_capacity(config):
    """Document slots are orchestrators, not raster workers / Slot điều phối, không phải CPU OCR."""
    # Do not collapse to one on low free RAM or few cores; CPU pool bounds raster work.
    # Không ép về một khi RAM rảnh thấp hoặc ít lõi; pool CPU giới hạn xử lý ảnh.
    return max(1, min(8, int(config.get('active_documents', 3))))


def image_hint(path):
    """Cheap ordering hint only, never an OCR decision. / Chỉ gợi ý xếp lịch, không quyết định OCR."""
    if path.suffix.lower() != ".pdf":
        return True
    with path.open("rb") as stream:
        return bool(re.search(rb"/Subtype\s*/Image\b", stream.read(1024*1024)))


class DocumentExecutor(ThreadPoolExecutor):
    """Give likely scan jobs a bounded head start. / Ưu tiên có giới hạn cho tệp có thể cần OCR."""

    def __init__(self, capacity):
        super().__init__(max_workers=capacity, thread_name_prefix="rag-ingestion")
        self._capacity = capacity
        self._tickets = []
        self._sequence = 0
        self._gate = Lock()

    def dispatch(self, fn, *args, image=False):
        # Each submission consumes exactly one ticket. / Mỗi lần gọi tiêu thụ đúng một vé.
        with self._gate:
            self._sequence += 1
            key = self._sequence - (self._capacity if image else 0)
            self._tickets.append((key, not image, self._sequence, fn, args))
            super().submit(self._dispatch_one)

    def _dispatch_one(self):
        with self._gate:
            entry = min(self._tickets)
            self._tickets.remove(entry)
        entry[3](*entry[4])


def document_executor(config):
    """Use the same policy for startup and tests / Dùng chung chính sách khởi động và kiểm thử."""
    return DocumentExecutor(document_capacity(config))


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
