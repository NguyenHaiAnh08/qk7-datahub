"""Authenticated CPU page-service client; no ingestion imports. / Client dịch vụ CPU trích trang có xác thực, không import luồng nạp."""
from multiprocessing.connection import Client
from pathlib import Path
import json
import os
import time

MAX_FRAME = 64 * 1024**2


def available(root):
    """Check whether the shared page service is configured for this root. / Kiểm tra dịch vụ trang dùng chung đã cấu hình cho thư mục này."""
    return bool(os.getenv('RAG_CPU_POOL_PORT') and os.getenv('RAG_CPU_POOL_KEY') and
                Path(os.getenv('RAG_CPU_POOL_ROOT', '.')).resolve() == Path(root).resolve())


def eligible(vision, root):
    """All production readers share CPU preparation; explicit AI OCR is deferred. / Các bộ đọc dùng chung chuẩn bị CPU; OCR AI chỉ định riêng được chạy sau."""
    return available(root) and hasattr(vision,'config') and hasattr(vision,'selection')


def _send(link, item):
    """Send a serialized extraction message to the peer. / Gửi thông điệp trích trang đã mã hóa tới đầu bên kia."""
    raw = json.dumps(item, ensure_ascii=False, allow_nan=False).encode('utf-8')
    if len(raw) > MAX_FRAME:
        raise ValueError('CPU_POOL_FRAME_TOO_LARGE')
    link.send_bytes(raw)


def request_page(source, vision, folder, page, version):
    """Relay actual worker events live; the caller performs AI fallback separately. / Chuyển sự kiện worker trực tiếp; bên gọi xử lý dự phòng AI riêng."""
    from ingestion_services.flow_metrics import event
    request = dict(source=str(source),folder=str(folder),config=vision.config,models=str(vision.models),
                   page=page,version=version,dev=os.getenv('RAG_DEV_MODE')=='1')
    started=time.perf_counter()
    with Client(('127.0.0.1',int(os.environ['RAG_CPU_POOL_PORT'])),authkey=bytes.fromhex(os.environ['RAG_CPU_POOL_KEY'])) as link:
        _send(link, request)
        while True:
            if not link.poll(900):
                raise TimeoutError('CPU_POOL_RESPONSE_TIMEOUT')
            reply = json.loads(link.recv_bytes(MAX_FRAME))
            if 'event' in reply:
                item = reply['event']; event(item.pop('kind'),**item)
            elif 'error' in reply:
                raise RuntimeError(reply['error'])
            else:
                from ingestion_services.flow_metrics import report
                report('Global CPU pool',{'version':version,'page':page,'capacity':int(os.getenv('RAG_CPU_POOL_COUNT','1')),'request_seconds':time.perf_counter()-started})
                return reply['value']

