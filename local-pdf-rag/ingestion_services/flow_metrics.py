"""Shared metrics; standalone CLI skips absent collectors. / Các khối đo dùng chung; CLI độc lập bỏ qua phép đo khi không có collector."""
from contextlib import nullcontext

collector = None
reporter = None
rate_reporter = None
rank_reporter = None
retrieval_reporter = None


def token_rate(value):
    """Forward a positive generator throughput sample. / Chuyển tiếp mẫu tốc độ sinh có giá trị dương."""
    if rate_reporter and value > 0:
        rate_reporter(value)


def report(label, values):
    """Publish diagnostic values to the active collector. / Gửi dữ liệu chẩn đoán tới bộ thu đang hoạt động."""
    if reporter:
        reporter(label, values)


def stage(label):
    """Open a measured stage when instrumentation is enabled. / Mở khoảng đo công đoạn khi bật đo đạc."""
    return collector(label) if collector else nullcontext()


def ranked(query, sources, documents=()):
    """Report retrieved sources and the visible document set. / Báo nguồn truy xuất và tập tài liệu được phép xem."""
    if rank_reporter:
        rank_reporter(query, sources, documents)


def retrieved(question, started, finished):
    """Report the elapsed retrieval interval. / Báo khoảng thời gian truy xuất."""
    if retrieval_reporter:
        retrieval_reporter(question, started, finished)



from contextvars import ContextVar
from contextlib import contextmanager

_context = ContextVar("rag_context", default={})
event_reporter = None

@contextmanager
def position(**values):
    """Carry document/page/batch identifiers across nested calls. / Truyền định danh tài liệu/trang/lô qua các lời gọi lồng nhau."""
    token = _context.set({**_context.get(), **values})
    try:
        yield
    finally:
        _context.reset(token)

def context():
    """Copy the current document and batch identifiers. / Sao chép định danh tài liệu và lô hiện tại."""
    return dict(_context.get())

def event(kind, **values):
    """Publish an event with the current measurement context. / Gửi sự kiện kèm ngữ cảnh đo hiện tại."""
    if event_reporter:
        event_reporter(kind, **{**context(), **values})

def progress(stage_name, completed, total, **values):
    """Report real work units, not elapsed-time-derived fake progress. / Báo đơn vị công việc thực, không suy diễn tiến độ từ thời gian."""
    event('progress', phase=stage_name, completed=completed, total=total, **values)
