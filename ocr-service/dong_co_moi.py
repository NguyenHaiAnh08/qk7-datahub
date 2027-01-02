"""
dong_co_moi.py - Nối ocr-service với động cơ OCR mới (thư mục ocr-nang-cao, chỉ nghe ở 127.0.0.1:8003).

ocr-service giữ nguyên mọi API; chỉ phần nhận dạng chuyển sang động cơ mới. Động cơ mới tắt hoặc lỗi thì
ocr-service dùng lại động cơ cũ (PaddleOCR + VietOCR). Muốn quay hẳn về cũ: đặt OCR_NC_URL=off.
"""
import io
import logging
import os
import time

import requests

URL = os.environ.get("OCR_NC_URL", "http://127.0.0.1:8003").strip().rstrip("/")
if URL.lower() == "off":  # trên Windows, biến để rỗng trong .env coi như chưa đặt nên cần từ khóa riêng
    URL = ""
DPI = 300  # động cơ mới được chỉnh cho ảnh 300 DPI
BASE_DPI = 150  # khung trả về quy đổi về cỡ này để cách ghép dòng của ocr-service giữ nguyên
# Quét nhanh (người dùng đang chờ: điền form, /extract). Đo ngày 05/12/2026 trên 3 tệp: động cơ mới chậm hơn 2,5-4,5 lần
# và đọc sai số hiệu, sót người ký ở TT177, nên mặc định vẫn dùng động cơ cũ. Đặt OCR_NC_QUET_NHANH=1 để dùng động cơ mới.
QUET_NHANH = os.environ.get("OCR_NC_QUET_NHANH") == "1"
IMAGE_TIMEOUT = float(os.environ.get("OCR_NC_IMAGE_TIMEOUT", "110"))
PAGES_TIMEOUT = float(os.environ.get("OCR_NC_PAGES_TIMEOUT", "300"))  # nhỏ hơn hạn 330s của backend (trang bảng dày trên CPU mất tới ~210s)
# /api/ocr/extract nhiều trang: động cơ mới chậm hơn, bên gọi hết giờ chờ, nên tệp dài vẫn dùng động cơ cũ
EXTRACT_MAX_PAGES = int(os.environ.get("OCR_NC_EXTRACT_MAX_PAGES", "3"))

logger = logging.getLogger("ocr-service")
_session = requests.Session()
_session.trust_env = False  # chỉ gọi trong máy, không đi qua proxy
HEALTH_TIMEOUT = float(os.environ.get("OCR_NC_HEALTH_TIMEOUT", "5"))  # giây chờ /health; quá hạn coi là đang bận
_checked = (0.0, False)
_phien_ban = None
_so_bo_doc = 1


def san_sang() -> bool:
    """Động cơ mới có đang chạy và nạp xong model không (nhớ kết quả 5 giây)."""
    global _checked
    if not URL:
        return False
    when, ok = _checked
    if time.time() - when < 5:
        return ok
    try:
        now = _session.get(f"{URL}/health", timeout=HEALTH_TIMEOUT).status_code == 200
    except requests.ReadTimeout:
        # Đã kết nối nhưng chưa trả lời kịp (ConnectTimeout, tức không kết nối được, rơi xuống nhánh dưới). Đang bận đọc trang (CPU kín) nên trả lời chậm, khác với đã tắt: giữ nguyên trạng thái lần trước,
        # nếu không sẽ nhấp nháy "sẵn sàng / chưa sẵn sàng" và trang đang gửi bị đọc bằng động cơ cũ
        now = ok
    except requests.RequestException:  # không kết nối được: động cơ mới thật sự tắt
        now = False
    if now != ok or not when:
        logger.info("[OCR] Động cơ mới %s", "sẵn sàng" if now else "chưa sẵn sàng, dùng động cơ cũ")
    _checked = (time.time(), now)
    return now


def phien_ban():
    """Số phiên bản của động cơ mới. Đang bận đọc nên trả lời chậm thì dùng số biết lần trước."""
    global _phien_ban, _so_bo_doc
    if not URL:
        return None
    try:
        response = _session.get(f"{URL}/health", timeout=2)
        if response.status_code == 200:
            data = response.json()
            _phien_ban = data.get("version")
            _so_bo_doc = int(data.get("so_bo_doc") or 1)
    except (requests.RequestException, ValueError):
        pass
    return _phien_ban


def so_bo_doc() -> int:
    """Số tài liệu động cơ mới đọc được cùng lúc (cập nhật khi gọi phien_ban())."""
    return _so_bo_doc


def cho_quet_nhanh() -> bool:
    return QUET_NHANH and san_sang()


def doc_anh(pil_image, min_left: float = 0.0) -> list:
    """Đọc ảnh 300 DPI; trả [(4 góc khung quy về 150 DPI, (chữ, độ tin cậy))] như PaddleOCR."""
    buffer = io.BytesIO()
    pil_image.save(buffer, format="PNG")
    response = _session.post(f"{URL}/api/ocr/image", params={"dpi": DPI, "min_left": min_left},
                             data=buffer.getvalue(), headers={"Content-Type": "image/png"}, timeout=IMAGE_TIMEOUT)
    response.raise_for_status()
    data = response.json()
    scale = BASE_DPI / DPI
    boxes = []
    if data["marks"]:  # mực đỏ bị bỏ khỏi ảnh: đưa dấu độ mật, độ khẩn lên đầu trang
        boxes.append(([[0, 0], [1, 0], [1, 1], [0, 1]], (" ".join(data["marks"]), 0.5)))
    for line in data["lines"]:
        x0, y0, x1, y1 = (v * scale for v in line["box"])
        # không phải độ tin cậy của model: 0,5 cho dòng bị đánh dấu cần kiểm, 0,95 cho dòng còn lại
        boxes.append(([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], (line["text"], 0.5 if line["flag"] else 0.95)))
    return boxes


def doc_trang(content: bytes, pages: str, budget_seconds: float, timeout_seconds: float = 0.0, profile: str = "") -> dict:
    """timeout_seconds: hạn đọc một lượt gửi từ backend (Cài đặt OCR); 0 = dùng OCR_NC_PAGES_TIMEOUT."""
    response = _session.post(f"{URL}/api/ocr/pages", files={"file": ("doc.pdf", content, "application/pdf")},
                             data={"pages": pages, "budget_seconds": str(budget_seconds), "profile": profile}, timeout=timeout_seconds if 30 <= timeout_seconds <= 1800 else PAGES_TIMEOUT)
    response.raise_for_status()
    data = response.json()
    if not data.get("success"):
        raise RuntimeError(data.get("error") or "động cơ mới không đọc được trang")
    return data
