"""Dev-mode throughput and retrieval-latency metrics. / Số đo tốc độ và độ trễ truy xuất trong Dev mode."""
import sys
from collections import deque
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app_server import app_state as app


def test_elapsed_and_aggregates_only_use_overlap_samples(monkeypatch):
    monkeypatch.setattr(app, "active_ingest", {})
    monkeypatch.setattr(app, "recent_ingest", deque([(1, 8)]))
    monkeypatch.setattr(app, "overlap_delays", deque())
    job = {}
    app.record(job, {"kind": "throughput", "work": "ocr", "units": 2, "seconds": 4})
    app.record(job, {"kind": "throughput", "work": "embedding", "units": 20, "seconds": 2})
    for start, end in [(2, 4), (7, 10), (12, 100)]:
        app.record(job, {"kind": "retrieval", "started": start, "finished": end})
    metrics = {entry["label"]: entry["values"] for entry in job["details"]}
    assert metrics["Tốc độ OCR"]["Trang/phút OCR"] == 30
    assert metrics["Tốc độ embedding"]["Đoạn embedding/giây"] == 10
    assert metrics["Độ trễ truy xuất"]["p95 khi đang nạp (giây)"] == 3
    assert metrics["Độ trễ truy xuất"]["Số mẫu p95"] == 2
    # The reference-based quality panel is gone. / Bảng chấm theo bản chuẩn đã bỏ.
    assert "Độ đúng truy xuất" not in metrics
