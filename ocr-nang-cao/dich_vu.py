"""Dịch vụ OCR nâng cao, chỉ nghe trên chính máy chủ (127.0.0.1:8003).

Đây là động cơ nhận dạng của ocr-service (8002); không gọi trực tiếp từ nơi khác.
  POST /api/ocr/pages  đọc nguyên trang PDF (cùng định dạng với ocr-service)
  POST /api/ocr/image  đọc một ảnh, trả từng dòng kèm khung để ocr-service tự ghép như trước
"""
import gc
import json
import logging
import os
import threading
import time

os.environ.setdefault("HF_HUB_OFFLINE", "1")  # mọi model đã nằm trong thư mục này, không gọi ra ngoài
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")

import pymupdf
import uvicorn
from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

import quy_trinh

PORT = int(os.environ.get("OCR_NC_PORT", "8003"))
DPI = int(os.environ.get("OCR_NC_DPI", "300"))  # quy trình được chỉnh cho 300; bỏ qua dpi bên gọi gửi
BEAMS = int(os.environ.get("OCR_NC_BEAMS", "4"))
MAX_BYTES = 200 * 1024 * 1024
# TĂNG SỐ NÀY mỗi khi nâng cấp làm chữ đọc ra khác đi (model, tiền xử lý, ghép dòng). Trang Tiến độ đọc toàn văn
# dựa vào đó để báo tài liệu nào đọc bằng bản cũ. Sửa việc vặt (log, cảnh báo) thì giữ nguyên.
PHIEN_BAN = "1.0.0"

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("ocr-nang-cao")

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
ONE_AT_A_TIME = threading.Lock()
ready = threading.Event()


def load_models():
    try:
        quy_trinh.corrector()
        quy_trinh.paddle()
        ready.set()
        log.info("Đã nạp model, sẵn sàng nhận trang.")
    except Exception:
        log.exception("Không nạp được model; dịch vụ báo chưa sẵn sàng.")


@app.get("/health")
def health():
    if not ready.is_set():
        return JSONResponse({"status": "loading"}, status_code=503)  # backend dùng OCR thường trong lúc chờ
    return {"status": "ok", "engine": "ocr-nang-cao", "version": PHIEN_BAN}


def layout_of(page, result):
    """Vị trí từng dòng chữ (point), để dựng lại trang đúng khổ khi so sánh. Trang có lớp chữ lấy thẳng từ PDF."""
    if result["source"] == "ocr":
        w, h = result["size"]
        # "k": lý do dòng cần người kiểm, "x": các từ không phải tiếng Việt
        items = [{"b": [round(float(v), 1) for v in e["b"]], "t": e["t"], **({"cell": True} if e.get("cell") else {}),
                  **({"k": e["why"]} if e.get("why") else {}), **({"x": e["odd"]} if e.get("odd") else {})}
                 for e in result["items"] if e["t"].strip() or e.get("cell")]
    else:
        w, h = page.rect.width, page.rect.height
        items = []
        for block in page.get_text("dict")["blocks"]:
            for line in block.get("lines", []):
                text = "".join(span["text"] for span in line["spans"]).strip()
                if text:
                    box = pymupdf.Rect(line["bbox"]) * page.rotation_matrix
                    items.append({"b": [round(v, 1) for v in box], "t": text})
    return {"w": round(w, 1), "h": round(h, 1), "turn": result.get("turn", 0), "items": items}


def read_one(doc, number):
    started = time.time()
    result = quy_trinh.run(doc[number - 1], DPI, BEAMS)
    text = result["text"]
    if result["marks"]:  # mực đỏ bị bỏ khỏi ảnh, nên ghi lại dấu độ mật, độ khẩn đọc được
        text = f"[Dấu đỏ: {', '.join(result['marks'])}]\n{text}"
    seconds = round(time.time() - started, 2)
    if result["source"] == "ocr":
        log.info("trang %d: %s, %d chỗ cần kiểm, %.1fs", number, result["grade"], len(result["review"]), seconds)
    # confidence: tỷ lệ âm tiết tiếng Việt hợp lệ, KHÔNG phải độ chính xác đã đo
    return {"page": number, "text": text, "source": result["source"], "confidence": round(result["valid"] / 100, 3),
            "seconds": seconds, "layout": layout_of(doc[number - 1], result)}


def read_pages(content, wanted, budget):
    started, out = time.time(), []
    with ONE_AT_A_TIME, pymupdf.open(stream=content, filetype="pdf") as doc:
        total = doc.page_count
        for number in [n for n in wanted if 1 <= n <= total]:
            if out and budget > 0 and time.time() - started >= budget:
                break
            try:
                out.append(read_one(doc, number))
            except Exception:
                log.exception("lỗi khi đọc trang %d", number)
                if not out:
                    raise
                break  # trả các trang đã đọc được; lần gọi sau bắt đầu từ trang lỗi
    gc.collect()
    return total, out


@app.post("/api/ocr/pages")
async def pages(file: UploadFile = File(...), pages: str = Form("[1]"), dpi: int = Form(0),
                budget_seconds: float = Form(0.0)):
    started = time.time()

    def reply(success, total=0, results=(), error=None):
        return {"success": success, "total_pages": total, "results": list(results), "engine_version": PHIEN_BAN,
                "elapsed_seconds": round(time.time() - started, 2), "error": error}

    if not ready.is_set():
        return JSONResponse(reply(False, error="model chưa nạp xong"), status_code=503)
    content = await file.read(MAX_BYTES + 1)
    if not content or len(content) > MAX_BYTES:
        return JSONResponse(reply(False, error="tệp rỗng hoặc quá lớn"), status_code=400)
    try:
        wanted = [int(n) for n in json.loads(pages)]
        total, results = await run_in_threadpool(read_pages, content, wanted, budget_seconds)
        return reply(True, total, results)
    except Exception:
        log.exception("không đọc được tệp")  # chi tiết chỉ ghi ở log máy chủ
        return reply(False, error="OCR nâng cao không đọc được trang")


def read_image(content, dpi, min_left):
    pix = pymupdf.Pixmap(content)
    with ONE_AT_A_TIME, pymupdf.open() as doc:
        page = doc.new_page(width=pix.width * 72 / dpi, height=pix.height * 72 / dpi)
        page.insert_image(page.rect, stream=content)
        result = quy_trinh.run(page, dpi, BEAMS, min_left)
    scale = pix.width / result["size"][0]  # trang xoay khi chỉnh hướng thì khung tính theo trang đã xoay
    lines = [{"box": [round(v * scale, 1) for v in e["b"]], "text": e["t"], "flag": e["flag"]}
             for e in result["items"] if e["t"].strip()]
    log.info("ảnh %dx%d: %s, %d dòng", pix.width, pix.height, result["grade"], len(lines))
    return {"lines": lines, "marks": result["marks"]}


@app.post("/api/ocr/image")
async def image(request: Request, dpi: int = 300, min_left: float = 0.0):
    if not ready.is_set():
        return JSONResponse({"success": False, "error": "model chưa nạp xong"}, status_code=503)
    content = await request.body()
    if not content or len(content) > MAX_BYTES or not 72 <= dpi <= 600:
        return JSONResponse({"success": False, "error": "ảnh không hợp lệ"}, status_code=400)
    try:
        return {"success": True, **await run_in_threadpool(read_image, content, dpi, min_left)}
    except Exception:
        log.exception("không đọc được ảnh")
        return JSONResponse({"success": False, "error": "OCR nâng cao không đọc được ảnh"}, status_code=500)


if __name__ == "__main__":
    threading.Thread(target=load_models, daemon=True).start()
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")
