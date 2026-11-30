"""
form_scan.py - Chọn đúng vùng cần quét để điền form đăng tải.

Chỉ xác định trang nào là ảnh quét và khối chữ ký nằm ở đâu; không chạy OCR ở đây.
Mọi toạ độ vùng là tỉ lệ 0..1 so với trang: (x0, y0, x1, y1).
"""

import time
from typing import Optional, Tuple

import numpy as np
import pymupdf

Region = Tuple[float, float, float, float]

SCAN_IMAGE_COVER = 0.7        # ảnh phủ trên 70% trang -> coi là trang quét
MIN_TEXT_CHARS = 100          # trang không có ảnh lớn nhưng gần như không có chữ -> cũng phải quét
RED_MIN_RATIO = 0.0015        # tỉ lệ điểm đỏ tối thiểu để coi là có con dấu
RED_DPI = 40
SEARCH_BUDGET_SECONDS = 3.0   # trần thời gian dò trang ký, tránh tệp nhiều trang làm form chờ lâu
LAYER_ANCHOR = "Nơi nhận"


def page_is_scan(page: pymupdf.Page) -> bool:
    """
    Trang quét: có ảnh phủ gần hết trang, hoặc không đủ chữ để đọc trực tiếp.
    Lớp chữ nằm dưới ảnh quét (do máy quét/phần mềm OCR khác tạo) không được coi là văn bản số.
    """
    frame = page.rect * page.derotation_matrix  # toạ độ ảnh tính theo trang chưa xoay
    area = abs(frame)
    for info in page.get_image_info():
        if abs(pymupdf.Rect(info["bbox"]) & frame) > SCAN_IMAGE_COVER * area:
            return True
    return len(page.get_text().strip()) <= MIN_TEXT_CHARS


def _clamp(value: float) -> float:
    return min(1.0, max(0.0, value))


def _anchor_from_text_layer(page: pymupdf.Page) -> Optional[Region]:
    """Dùng lớp chữ sẵn có CHỈ để định vị khối "Nơi nhận" (khối chữ ký nằm ngang hàng bên phải)."""
    hits = page.search_for(LAYER_ANCHOR)
    if not hits:
        return None
    # search_for trả toạ độ chưa xoay; đổi sang toạ độ trang như khi hiển thị
    rect = hits[-1] * page.rotation_matrix
    top = rect.y0 / page.rect.height
    return (0.40, _clamp(top - 0.07), 1.0, _clamp(top + 0.40))


def _anchor_from_red_seal(page: pymupdf.Page, ignore_top: float = 0.0) -> Optional[Region]:
    """Tìm con dấu đỏ trên ảnh thu nhỏ. Bỏ hai mép trang để tránh dấu giáp lai."""
    pix = page.get_pixmap(dpi=RED_DPI, colorspace=pymupdf.csRGB, alpha=False)
    rgb = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3).astype(np.int16)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    mask = (r > 130) & (r - g > 45) & (r - b > 35)
    mask[:, : int(pix.width * 0.05)] = False
    mask[:, int(pix.width * 0.90):] = False
    mask[: int(pix.height * ignore_top), :] = False
    ys, xs = np.nonzero(mask)
    if len(ys) < 5 or len(ys) / mask.size <= RED_MIN_RATIO:
        return None
    top = float(np.percentile(ys, 3)) / pix.height
    bottom = float(np.percentile(ys, 97)) / pix.height
    left = 0.40 if float(np.median(xs)) / pix.width > 0.5 else 0.0
    return (left, _clamp(top - 0.15), 1.0, _clamp(bottom + 0.12))


def find_signature_region(doc: pymupdf.Document) -> Tuple[int, Region, str]:
    """
    Trả về (chỉ số trang từ 0, vùng cần quét, cách tìm ra).

    Thứ tự: "Nơi nhận" trong lớp chữ -> con dấu đỏ -> trang cuối.
    Duyệt từ đầu tài liệu vì chữ ký của văn bản chính đứng trước các phụ lục.
    Trang 1 chỉ được xét khi tài liệu có một trang.
    """
    total = doc.page_count
    candidates = range(1, total) if total > 1 else range(total)
    started = time.time()

    for index in candidates:
        region = _anchor_from_text_layer(doc[index])
        if region:
            return index, region, "text_layer"
        if time.time() - started > SEARCH_BUDGET_SECONDS:
            break

    started = time.time()
    for index in candidates:
        # Chữ ký số thường đóng khung đỏ ở đầu trang, không phải khối chữ ký
        region = _anchor_from_red_seal(doc[index], ignore_top=0.35 if total == 1 else 0.12)
        if region:
            return index, region, "red_seal"
        if time.time() - started > SEARCH_BUDGET_SECONDS:
            break

    return total - 1, (0.40, 0.0, 1.0, 1.0), "last_page"
