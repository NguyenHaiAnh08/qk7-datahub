"""Trace broker phases without source text / Đo các pha broker, không lưu nội dung nguồn."""
from contextlib import contextmanager
from contextlib import nullcontext
import time
from uuid import uuid4


class BrokerTrace:
    """Store one request's timing / Lưu thời gian cho từng yêu cầu."""
    def __init__(self, query=False):
        self.id = uuid4().hex
        self.created = time.time()
        self.queued = time.perf_counter()
        self.spans = []
        self.query = query
        self.cache_hits = 0
        self.misses = 0
        self.model = None

    def add(self, label, at, seconds, **values):
        """Record a measured phase / Ghi nhận pha đã đo."""
        self.spans.append(dict(id=uuid4().hex, label=label, started_at=at, seconds=seconds, **values))

    def finish(self, sampler):
        """Freeze telemetry at publication / Chốt số đo khi trả kết quả."""
        end = time.time()
        return dict(request_id=self.id, started_at=self.created, finished_at=end,
                    seconds=time.perf_counter() - self.queued, query=self.query,
                    cache_hits=self.cache_hits, misses=self.misses, spans=list(self.spans),
                    model=self.model,
                    resources=sampler.between(self.created, end) if sampler else [])


@contextmanager
def phase(requests, label, **values):
    """Share a phase ID across requests / Dùng chung ID pha giữa các yêu cầu."""
    started, at, identifier = time.perf_counter(), time.time(), uuid4().hex
    try:
        yield
    finally:
        span = dict(id=identifier, label=label, started_at=at, seconds=time.perf_counter()-started, **values)
        for request in requests:
            if not request.future.done():
                request.trace.spans.append(span)


@contextmanager
def admitted(requests, lock, gpu_lock=None):
    """Acquire CPU before GPU consistently / Luôn lấy quyền CPU trước GPU."""
    gate=lock or nullcontext()
    gpu_gate=gpu_lock or nullcontext()
    with phase(requests,"cpu_slot_wait"):
        gate.__enter__()
    try:
        with phase(requests,"device_lock_wait"):
            gpu_gate.__enter__()
        try:
            yield
        finally:
            gpu_gate.__exit__(None,None,None)
    finally:
        gate.__exit__(None,None,None)


def display_summary(trace):
    """Produce readable diagnostic values / Tạo thông số dễ đọc trong bảng chẩn đoán."""
    from statistics import mean
    result={"Request":trace["request_id"],"Tổng broker (s)":trace["seconds"],
            "Cache hit":trace["cache_hits"],"Cache miss":trace["misses"]}
    # Expose actual precision and device / Hiện kiểu số và thiết bị thực tế.
    if trace.get('model'):
        result.update({f'Model · {k}':v for k,v in trace['model'].items()})
    for label in dict.fromkeys(s["label"] for s in trace["spans"]):
        result[label+" (s)"]=sum(s["seconds"] for s in trace["spans"] if s["label"]==label)
    samples=trace.get("resources",[])
    result["Số mẫu tài nguyên"]=len(samples)
    for field,label in (("cpu_process_pct","CPU tiến trình (%)"),("cpu_core_equivalents","CPU tương đương số lõi"),
                        ("process_threads","Số thread tiến trình"),("process_rss_mib","RAM tiến trình (MiB)"),
                        ("process_ram_pct","RAM tiến trình (%)"),("ram_pct","RAM hệ thống (%)"),
                        ("ram_used_mib","RAM hệ thống dùng (MiB)"),("ram_total_mib","RAM hệ thống tổng (MiB)")):
        values=[s[field] for s in samples if s.get(field) is not None]
        result[label+" trung bình"]=mean(values) if values else None
        result[label+" đỉnh"]=max(values) if values else None
    if samples:
        result["Lõi vật lý"]=samples[-1]["physical_cores"]
        result["Logical CPU"]=samples[-1]["logical_cpus"]
    devices={}
    for sample in samples:
        for gpu in sample.get("gpu") or []:
            devices.setdefault(gpu["index"],[]).append(gpu)
    for index,rows in devices.items():
        for field,label in (("utilization_pct","GPU (%)"),("vram_used_mib","VRAM dùng (MiB)"),
                            ("vram_total_mib","VRAM tổng (MiB)"),("vram_pct","VRAM (%)")):
            result[f"Thiết bị {index} · {label} đỉnh"]=max(g[field] for g in rows)
    return result
