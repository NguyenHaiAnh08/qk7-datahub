"""Dịch vụ OCR nâng cao, chỉ nghe trên chính máy chủ (127.0.0.1:8003).

Đây là động cơ nhận dạng của ocr-service (8002); không gọi trực tiếp từ nơi khác.
  POST /api/ocr/pages  đọc nguyên trang PDF (cùng định dạng với ocr-service)
  POST /api/ocr/image  đọc một ảnh, trả từng dòng kèm khung để ocr-service tự ghép như trước
"""
import gc
import json
import logging
import os
import sys
import threading
import time
from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool

os.environ.setdefault("HF_HUB_OFFLINE", "1")  # mọi model đã nằm trong thư mục này, không gọi ra ngoài
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")

import pymupdf
import uvicorn
from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

import quy_trinh
import thiet_bi

PORT = int(os.environ.get("OCR_NC_PORT", "8003"))
DPI = int(os.environ.get("OCR_NC_DPI", "300"))  # quy trình được chỉnh cho 300; bỏ qua dpi bên gọi gửi
BEAMS = int(os.environ.get("OCR_NC_BEAMS", "4"))
MAX_BYTES = 200 * 1024 * 1024
# TĂNG SỐ NÀY mỗi khi nâng cấp làm chữ đọc ra khác đi (model, tiền xử lý, ghép dòng). Trang Tiến độ đọc toàn văn
# dựa vào đó để báo tài liệu nào đọc bằng bản cũ. Sửa việc vặt (log, cảnh báo) thì giữ nguyên.
PHIEN_BAN = "1.0.1"

class _MauLog(logging.Formatter):
    """Tô màu dòng log theo mức khi in ra cửa sổ dòng lệnh (đặt NO_COLOR hoặc chuyển ra tệp thì giữ nguyên chữ)."""
    _MAU = {logging.DEBUG: "90", logging.WARNING: "93", logging.ERROR: "91", logging.CRITICAL: "1;91"}

    def format(self, record):
        text = super().format(record)
        code = self._MAU.get(record.levelno)
        if code and sys.stderr.isatty() and not os.environ.get("NO_COLOR"):
            return f"\x1b[{code}m{text}\x1b[0m"
        return text


def _log_co_mau(fmt):
    if os.name == "nt":
        os.system("")  # bật xử lý mã màu ANSI trong cửa sổ cmd của Windows 10
    handler = logging.StreamHandler()
    handler.setFormatter(_MauLog(fmt))
    return [handler]


logging.basicConfig(level=logging.INFO, handlers=_log_co_mau("%(asctime)s %(levelname)s %(message)s"))
log = logging.getLogger("ocr-nang-cao")

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
ONE_AT_A_TIME = threading.Lock()
ready = threading.Event()
# Máy đủ mạnh thì đọc nhiều tài liệu cùng lúc, mỗi tài liệu một tiến trình riêng (PyMuPDF không chạy đa luồng được).
# Máy yếu: so_bo = 1, đọc ngay trong tiến trình này như trước.
so_bo = 1
pool = None
pool_lock = threading.Lock()


def nap_bo_doc(so_luong=0):
    """Nạp model trong một bộ đọc."""
    if so_luong:
        import torch

        torch.set_num_threads(so_luong)
    quy_trinh.corrector()
    quy_trinh.paddle()


def ghi_log_gpu():
    """Ghi vào log lúc khởi động: máy có card NVIDIA mà chưa dùng được GPU thì nêu lý do và cách sửa."""
    try:
        gpu = thiet_bi.chan_doan_gpu()
        if gpu["van_de"]:
            log.warning("GPU: %s. Card: %s, trình điều khiển %s. Cách sửa: %s", gpu["van_de"], gpu["card"], gpu["driver"], gpu["cach_sua"])
        elif gpu["dang_dung"]:
            log.info("GPU: dùng %s (%s MB VRAM)", gpu["card"], gpu["vram_mb"])
    except Exception:
        log.exception("Không chẩn đoán được GPU")


def load_models():
    global pool
    ghi_log_gpu()
    try:
        if so_bo == 1:
            nap_bo_doc()
        else:
            so_luong = max(1, thiet_bi.nhan_that() // so_bo)
            os.environ["OCR_SO_LUONG"] = str(so_luong)  # tiến trình con thừa hưởng các biến này
            os.environ["OMP_NUM_THREADS"] = str(so_luong)
            os.environ["OMP_THREAD_LIMIT"] = "1"        # Tesseract: song song theo tài liệu, không theo luồng
            moi = ProcessPoolExecutor(so_bo, initializer=nap_bo_doc, initargs=(so_luong,))
            for viec in [moi.submit(time.sleep, 1) for _ in range(so_bo)]:
                viec.result()  # nạp model lỗi thì báo ngay ở đây
            pool = moi
        ready.set()
        log.info("Đã nạp model, sẵn sàng nhận trang (đọc cùng lúc: %d).", so_bo)
    except Exception:
        log.exception("Không nạp được model; dịch vụ báo chưa sẵn sàng.")


def chay(ham, *args):
    """Chạy việc đọc ở bộ đọc rảnh. Bộ đọc chết (hết RAM, lỗi thư viện) thì dựng lại cả nhóm."""
    global pool
    hien_tai = pool
    if hien_tai is None:
        return ham(*args)
    try:
        return hien_tai.submit(ham, *args).result()
    except BrokenProcessPool:
        with pool_lock:
            if pool is hien_tai:
                log.error("Một bộ đọc bị dừng đột ngột, đang nạp lại.")
                ready.clear()
                pool = None
                hien_tai.shutdown(wait=False, cancel_futures=True)
                threading.Thread(target=load_models, daemon=True).start()
        raise


doi_bo = threading.Lock()


def ap_dung(so_moi):
    """Dựng lại nhóm bộ đọc với số mới. Chờ trang đang đọc xong, trong lúc đó /health báo chưa sẵn sàng (backend tạm dừng gửi trang)."""
    global so_bo, pool
    with doi_bo:
        if so_moi == so_bo and ready.is_set():
            return
        ready.clear()
        cu, pool = pool, None
        if cu is not None:
            cu.shutdown(wait=True, cancel_futures=True)
        else:  # model đang nạp trong tiến trình chính: giải phóng RAM trước khi dựng bộ đọc riêng
            quy_trinh.corrector.cache_clear()
            quy_trinh.paddle.cache_clear()
            gc.collect()
        so_bo = so_moi
        log.info("Đổi số tài liệu đọc cùng lúc thành %d.", so_bo)
        load_models()


@app.get("/api/cau-hinh")
def cau_hinh():
    return {**thiet_bi.thong_tin(so_bo), "san_sang": ready.is_set()}


@app.post("/api/cau-hinh")
async def doi_cau_hinh(request: Request):
    """Backend gọi sau khi quản trị lưu Cài đặt OCR. Tự tính lại số bộ đọc theo thứ tự: biến môi trường, cài đặt tay, tự động."""
    so_moi = thiet_bi.so_bo_doc()
    if so_moi == so_bo and ready.is_set():
        return {"success": True, "doi": False, **thiet_bi.thong_tin(so_bo)}
    threading.Thread(target=ap_dung, args=(so_moi,), daemon=True).start()
    return {"success": True, "doi": True, "so_bo_moi": so_moi}


@app.get("/health")
def health():
    if not ready.is_set():
        return JSONResponse({"status": "loading"}, status_code=503)  # backend dùng OCR thường trong lúc chờ
    gpu = thiet_bi.chan_doan_gpu()
    return {"status": "ok", "engine": "ocr-nang-cao", "version": PHIEN_BAN, "so_bo_doc": so_bo,
            "gpu": gpu["dang_dung"], "gpu_card": gpu["card"], "gpu_van_de": gpu["van_de"], "gpu_cach_sua": gpu["cach_sua"]}


def layout_of(page, result):
    """Vị trí từng dòng chữ (point), để dựng lại trang đúng khổ khi so sánh. Trang có lớp chữ lấy thẳng từ PDF."""
    if result["source"] == "ocr":
        w, h = result["size"]
        # "k": lý do dòng cần người kiểm, "x": các từ không phải tiếng Việt
        items = [{"b": [round(float(v), 1) for v in e["b"]], "t": e["t"], **({"cell": True} if e.get("cell") else {}),
                  **({"n": e["n"]} if e.get("n") else {}),  # số ký tự mỗi dòng trong ô bảng
                  **({"k": e["why"]} if e.get("why") else {}), **({"x": e["odd"]} if e.get("odd") else {})}
                 for e in result["items"] if e["t"].strip() or e.get("cell")]
    elif result["source"] == "image":  # bìa, ảnh trong sách: cả trang hiện bằng ảnh gốc
        w, h = result["size"]
        items = [{"b": [0, 0, round(w, 1), round(h, 1)], "t": "", "img": True}]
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


def read_one(doc, number, book=False):
    started = time.time()
    result = quy_trinh.run(doc[number - 1], DPI, 1 if book else BEAMS, book=book)
    text = result["text"]
    if result["marks"]:  # mực đỏ bị bỏ khỏi ảnh, nên ghi lại dấu độ mật, độ khẩn đọc được
        text = f"[Dấu đỏ: {', '.join(result['marks'])}]\n{text}"
    seconds = round(time.time() - started, 2)
    if result["source"] == "ocr":
        log.info("trang %d: %s, %d chỗ cần kiểm, %.1fs", number, result["grade"], len(result["review"]), seconds)
    # confidence: tỷ lệ âm tiết tiếng Việt hợp lệ, KHÔNG phải độ chính xác đã đo
    return {"page": number, "text": text, "source": result["source"], "confidence": round(result["valid"] / 100, 3),
            "seconds": seconds, "layout": layout_of(doc[number - 1], result),
            "grade": result.get("grade"), "issues": list(result.get("issues") or []),
            "review_count": len(result.get("review") or [])}


def read_pages(content, wanted, budget, book=False):
    started, out = time.time(), []
    with ONE_AT_A_TIME, pymupdf.open(stream=content, filetype="pdf") as doc:
        total = doc.page_count
        for number in [n for n in wanted if 1 <= n <= total]:
            if out and budget > 0 and time.time() - started >= budget:
                break
            try:
                out.append(read_one(doc, number, book))
            except Exception:
                log.exception("lỗi khi đọc trang %d", number)
                if not out:
                    raise
                break  # trả các trang đã đọc được; lần gọi sau bắt đầu từ trang lỗi
    gc.collect()
    return total, out


@app.post("/api/ocr/pages")
async def pages(file: UploadFile = File(...), pages: str = Form("[1]"), dpi: int = Form(0),
                budget_seconds: float = Form(0.0), profile: str = Form("")):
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
        total, results = await run_in_threadpool(chay, read_pages, content, wanted, budget_seconds, profile == "book")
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
        return {"success": True, **await run_in_threadpool(chay, read_image, content, dpi, min_left)}
    except Exception:
        log.exception("không đọc được ảnh")
        return JSONResponse({"success": False, "error": "OCR nâng cao không đọc được ảnh"}, status_code=500)


if __name__ == "__main__":
    so_bo = thiet_bi.so_bo_doc()
    log.info("Phần cứng: %s. Số tài liệu đọc cùng lúc: %d.", thiet_bi.mo_ta(), so_bo)
    threading.Thread(target=load_models, daemon=True).start()
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")
