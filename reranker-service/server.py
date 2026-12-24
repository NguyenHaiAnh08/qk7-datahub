"""Dịch vụ xếp hạng lại câu (bge-reranker-v2-m3 bản int8, ONNX Runtime). Chỉ nghe 127.0.0.1.
Chạy:  python -I -X utf8 reranker-service/server.py
Biến môi trường: RERANKER_MODEL_DIR (thư mục có model.onnx + tokenizer.json), RERANKER_PORT (mặc định 8004),
RERANKER_THREADS (mặc định 2), AI_INTERNAL_KEY (nếu đặt thì yêu cầu header X-Internal-Key).
POST /rerank  {"query": str, "texts": [str,...]}  ->  {"scores": [float,...]}   GET /health"""
import hmac, json, os, sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

# Mặc định: thư mục models cạnh dự án (C:\QK7_DataHub\models), không phụ thuộc USB. Đổi bằng RERANKER_MODEL_DIR.
MODEL_DIR = os.environ.get("RERANKER_MODEL_DIR", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "models", "bge-reranker-v2-m3-int8")).rstrip("/\\")
PORT = int(os.environ.get("RERANKER_PORT", "8004"))
THREADS = int(os.environ.get("RERANKER_THREADS", "2"))
KEY = os.environ.get("AI_INTERNAL_KEY", "")
MAX_TEXTS, MAX_CHARS, MAX_BODY = 48, 800, 1_000_000

so = ort.SessionOptions(); so.intra_op_num_threads = THREADS; so.inter_op_num_threads = 1
sess = ort.InferenceSession(MODEL_DIR + "/model.onnx", so, providers=["CPUExecutionProvider"])
names = {i.name for i in sess.get_inputs()}
tok = Tokenizer.from_file(MODEL_DIR + "/tokenizer.json")
tok.enable_truncation(max_length=320)
PAD = tok.token_to_id("<pad>") or 1

def score(q, texts, bs=8):
    out = []
    for i in range(0, len(texts), bs):
        encs = tok.encode_batch([(q, t) for t in texts[i:i + bs]])
        L = max(len(e.ids) for e in encs)
        ids = np.array([e.ids + [PAD] * (L - len(e.ids)) for e in encs], dtype=np.int64)
        am = np.array([[1] * len(e.ids) + [0] * (L - len(e.ids)) for e in encs], dtype=np.int64)
        feed = {k: v for k, v in {"input_ids": ids, "attention_mask": am}.items() if k in names}
        out += sess.run(None, feed)[0].reshape(-1).astype(float).tolist()
    return out

class H(BaseHTTPRequestHandler):
    def _send(self, code, obj):
        b = json.dumps(obj).encode("utf-8")
        self.send_response(code); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        self._send(200, {"ok": True}) if self.path == "/health" else self._send(404, {"detail": "not found"})
    def do_POST(self):
        if self.path != "/rerank":
            return self._send(404, {"detail": "not found"})
        if KEY and not hmac.compare_digest(self.headers.get("X-Internal-Key", "").encode(), KEY.encode()):
            return self._send(401, {"detail": "Unauthorized"})
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if n <= 0 or n > MAX_BODY:
                return self._send(413, {"detail": "body size"})
            d = json.loads(self.rfile.read(n).decode("utf-8"))
            q, texts = str(d["query"])[:500], [str(t)[:MAX_CHARS] for t in d["texts"]][:MAX_TEXTS]
            if not texts:
                return self._send(200, {"scores": []})
            self._send(200, {"scores": score(q, texts)})
        except Exception:
            self._send(400, {"detail": "bad request"})
    def log_message(self, *a):
        pass

if __name__ == "__main__":
    _msg = f"[reranker] {MODEL_DIR} → 127.0.0.1:{PORT}"
    if os.name == "nt":
        os.system("")  # bật xử lý mã màu ANSI trong cửa sổ cmd của Windows 10
    print(f"\x1b[92m{_msg}\x1b[0m" if sys.stdout.isatty() and not os.environ.get("NO_COLOR") else _msg, flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
