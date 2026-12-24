"""Report each model call of a question turn with the token timings llama-server returns.
Báo từng lần gọi model trong một lượt hỏi kèm số token và thời gian llama-server trả về.

A call reports its start before the request, so the app can tell a call cut off mid-way (no end, no timings)
from a turn that never called the model. Outside the app worker no one listens and nothing is sent.
Lần gọi báo bắt đầu trước khi gửi yêu cầu, để app phân biệt lần gọi bị cắt giữa chừng (không có kết thúc,
không có timings) với lượt không gọi model. Ngoài worker của app không ai nhận nên không gửi gì.
"""
from contextlib import contextmanager

from ingestion_services import flow_metrics

KEYS = ("prompt_n", "prompt_ms", "predicted_n", "predicted_ms")


class Usage:
    """Timings seen on the responses of one call. / Timings thấy trên phản hồi của một lần gọi."""

    def __init__(self):
        self.timings = None

    def see(self, frame):
        """Keep the latest timings of a response or stream frame, then hand the frame back unchanged.
        Giữ timings mới nhất của phản hồi hoặc khung stream, rồi trả lại khung không đổi."""
        timings = frame.get("timings") if isinstance(frame, dict) else None
        if isinstance(timings, dict) and all(isinstance(timings.get(key), (int, float)) for key in KEYS):
            self.timings = {key: timings[key] for key in KEYS}
        return frame


@contextmanager
def call(model=None):
    """Measure one model request; the end is reported even when the stream is closed early.
    Đo một yêu cầu tới model; kết thúc vẫn được báo khi luồng bị đóng sớm."""
    usage = Usage()
    flow_metrics.event("turn", what="model", phase="start", model=model)
    try:
        yield usage
    finally:
        flow_metrics.event("turn", what="model", phase="end", timings=usage.timings)
