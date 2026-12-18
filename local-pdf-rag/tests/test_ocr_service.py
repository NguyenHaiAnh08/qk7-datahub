"""Integration tests with inference doubles and no weight downloads. / Kiểm thử tích hợp bằng suy luận giả lập, không cần tải trọng số."""
from io import BytesIO
from pathlib import Path
import json
import threading
import socketserver
from http.server import BaseHTTPRequestHandler, HTTPServer
from PIL import Image
import pytest

from web.server.documents import ocr_service_client as client
from web.server.documents import phase2_processing as phase2


def test_client_mock_http(monkeypatch):
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            raw = json.dumps({"status": "ready"}).encode()
            self.send_response(200); self.send_header('Content-Type','application/json')
            self.end_headers(); self.wfile.write(raw)
        def do_POST(self):
            size = int(self.headers['Content-Length'])
            img = Image.open(BytesIO(self.rfile.read(size)))
            assert img.size == (64, 32)
            raw = json.dumps({"engine":"paddleocr","text":"Xin chào","confidence":0.95,"line_count":1}).encode()
            self.send_response(200); self.send_header('Content-Type','application/json')
            self.end_headers(); self.wfile.write(raw)
        def log_message(self, *args): pass
    srv = HTTPServer(('127.0.0.1', 0), Handler)
    t = threading.Thread(target=srv.serve_forever, daemon=True); t.start()
    try:
        monkeypatch.setattr(client.cfg, 'OCR_SERVICE_URL', f'http://127.0.0.1:{srv.server_address[1]}')
        assert client.service_health()['status'] == 'ready'
        result = phase2.paddle_ocr(Image.new('RGB',(64,32),'white'))
        assert result['engine'] == 'paddleocr'
        assert result['text'] == 'Xin chào'
    finally:
        srv.shutdown(); srv.server_close(); t.join(timeout=2)


def test_ocr_service_unreachable_label(monkeypatch):
    monkeypatch.setattr(client.cfg, 'OCR_SERVICE_URL', 'http://127.0.0.1:1')
    img = Image.new('RGB',(64,32),'white')
    with pytest.raises(phase2.OptionalBackendError, match='PaddleOCR service'):
        phase2.paddle_ocr(img)


def test_fallback_to_tesseract(monkeypatch, tmp_path):
    import fitz
    doc = fitz.open(); page = doc.new_page(); page.insert_text((30,40), 'abc')
    path = tmp_path / 'sample.pdf'; doc.save(path); doc.close()
    monkeypatch.setattr(phase2.cfg, 'MIN_NATIVE_TEXT_CHARS', 100)
    def fake_paddle(*args, **kwargs): raise phase2.OptionalBackendError('offline')
    def fake_tesseract(*args, **kwargs):
        return {'engine':'tesseract','text':'Đây là văn bản OCR dự phòng cho trang đang xử lý.', 'confidence':0.85}
    monkeypatch.setattr(phase2, 'paddle_ocr', fake_paddle)
    monkeypatch.setattr(phase2, 'tesseract_ocr', fake_tesseract)
    pages, warnings, extras = phase2.extract_pdf_enhanced(path, 'paddle')
    assert pages[0]['source'] == 'tesseract_fallback'
    assert 'dự phòng' in warnings[0]


def test_worker_endpoints_without_weights(monkeypatch):
    from fastapi.testclient import TestClient
    from ocr_worker import service
    class Result:
        json = {'res': {'rec_texts':['Đọc tài liệu'], 'rec_scores':[0.9]}}
    class FakePipeline:
        def predict(self, frame): return [Result()]
    monkeypatch.setattr(service, 'create_pipeline', lambda: FakePipeline())
    with TestClient(service.app) as test_client:
        assert test_client.get('/health').json()['status'] == 'ready'
        buf=BytesIO(); Image.new('RGB',(60,30),'white').save(buf,format='PNG')
        resp = test_client.post('/ocr',content=buf.getvalue(),headers={'Content-Type':'image/png'})
        assert resp.status_code == 200
        assert resp.json()['engine'] == 'paddleocr'
        assert 'Đọc tài liệu' in resp.json()['text']
        assert test_client.post('/ocr', content=b'bad', headers={'Content-Type':'text/plain'}).status_code == 415
