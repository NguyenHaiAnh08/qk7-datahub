"""Authenticated model IPC contract; independent of service implementations. / Hợp đồng IPC model có xác thực, độc lập với triển khai dịch vụ."""
import json
import os
import time
from multiprocessing.connection import Client

model_health = {}
OPTIONAL = frozenset({'layout', 'vl', 'protonx', 'oxr'})


def available():
    """Check that a shared model listener is configured. / Kiểm tra listener model dùng chung đã được cấu hình."""
    return bool(os.getenv("RAG_MODEL_PORT") and os.getenv("RAG_MODEL_KEY"))


def call(operation, values, batch=16, device="cpu", *, timeout=None, scope=""):
    """Submit a model operation with a response deadline. / Gửi thao tác model kèm hạn phản hồi."""
    if timeout is None:
        timeout = float(os.getenv("RAG_OPTIONAL_MODEL_TIMEOUT","45")) if operation in OPTIONAL and operation!="protonx" else 90 if operation=="protonx" else 600
    expires=time.time()+timeout
    key = bytes.fromhex(os.environ["RAG_MODEL_KEY"])
    with Client(("127.0.0.1", int(os.environ["RAG_MODEL_PORT"])), authkey=key) as link:
        link.send_bytes(json.dumps([operation, values, batch, device, expires, scope]).encode())
        if not link.poll(timeout):
            raise TimeoutError(f"{operation}: chưa phản hồi sau {timeout} giây")
        reply = json.loads(link.recv_bytes(64*1024*1024))
    if reply.get("model_timing"):
        from ingestion_services.flow_metrics import report
        report("Model timing", dict(operation=operation, **reply["model_timing"]))
    if "broker" in reply:
        # Attach server telemetry to the caller's document / Gắn số đo server vào tài liệu gọi.
        from ingestion_services.flow_metrics import report
        from runtime_support.broker_trace import display_summary
        report("Embedding broker", reply["broker"])
        report("Broker · thời gian và tài nguyên", display_summary(reply["broker"]))
    if "error" in reply:
        raise RuntimeError(reply["error"])
    return reply["value"]

