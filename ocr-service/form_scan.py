"""
form_scan.py - Chọn đúng vùng cần quét để điền form đăng tải.

Chỉ xác định trang nào là ảnh quét và khối chữ ký nằm ở đâu; không chạy OCR ở đây.
"""

import time
from typing import List, Tuple

import numpy as np
import pymupdf

try:
    import cv2
except ImportError:  # thiếu OpenCV thì bỏ bước lọc bố cục, vẫn dò lần lượt từng trang
    cv2 = None

SCAN_IMAGE_COVER = 0.7        # ảnh phủ trên 70% trang -> coi là trang quét
MIN_TEXT_CHARS = 100          # trang không có ảnh lớn nhưng gần như không có chữ -> cũng phải quét
RED_MIN_RATIO = 0.0015        # tỉ lệ điểm đỏ tối thiểu để coi là có con dấu
RED_DPI = 40
COLUMN_DPI = 60
SEARCH_BUDGET_SECONDS = 3.0   # trần thời gian của mỗi cách lọc trang, tránh tệp nhiều trang làm form chờ lâu
LAYER_ANCHOR = "Nơi nhận"
# Khối chữ ký ở nửa phải: chỉ đọc dòng chữ bắt đầu từ mốc này trở sang phải. Không cắt ảnh, vì cắt đôi trang
# làm chữ bên trái bị chặt ngang rồi dính vào dòng họ tên.
SIGN_MIN_LEFT = 0.40


def layer_is_broken(text: str) -> bool:
    """Lớp chữ hỏng mã (mất ToUnicode, ký tự cid/PUA/thay thế): đọc ra rác nên phải OCR lại."""
    body = "".join(text.split())
    if not body:
        return False
    if body.count("(cid:") >= 3:
        return True
    odd = sum(1 for c in body if c == "\ufffd" or "\ue000" <= c <= "\uf8ff" or ord(c) < 32 or "\u0080" <= c <= "\u009f")
    if odd / len(body) > 0.05:
        return True
    letters = sum(c.isalpha() for c in body)
    digits = sum(c.isdigit() for c in body)
    return len(body) >= 200 and (letters + digits) / len(body) < 0.3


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
    layer = page.get_text().strip()
    return len(layer) <= MIN_TEXT_CHARS or layer_is_broken(layer)


def _has_text_anchor(page: pymupdf.Page) -> bool:
    """Lớp chữ sẵn có chỉ dùng để định vị khối "Nơi nhận", không lấy nội dung."""
    return bool(page.search_for(LAYER_ANCHOR))


def _has_red_seal(page: pymupdf.Page) -> bool:
    """Con dấu đỏ trên ảnh thu nhỏ. Bỏ hai mép trang (dấu giáp lai) và đầu trang (khung chữ ký số)."""
    pix = page.get_pixmap(dpi=RED_DPI, colorspace=pymupdf.csRGB, alpha=False)
    rgb = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3).astype(np.int16)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    mask = (r > 130) & (r - g > 45) & (r - b > 35)
    mask[:, : int(pix.width * 0.05)] = False
    mask[:, int(pix.width * 0.90):] = False
    mask[: int(pix.height * 0.12), :] = False
    count = int(mask.sum())
    return count >= 5 and count / mask.size > RED_MIN_RATIO


def _has_two_columns(page: pymupdf.Page) -> bool:
    """
    Có ít nhất một dòng ảnh tách làm hai khối (trống ở giữa, hai bên đều có mực), như hàng
    "Nơi nhận" - chữ ký. Trang nội dung có chữ chạy suốt chiều ngang nên không đạt. Không cần màu đỏ.
    """
    pix = page.get_pixmap(dpi=COLUMN_DPI, colorspace=pymupdf.csGRAY, alpha=False)
    gray = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width)
    height, width = gray.shape
    ink = (gray < 160).astype(np.uint8)
    margin_y, margin_x = int(height * 0.04), int(width * 0.04)
    ink[:margin_y] = 0
    ink[height - margin_y:] = 0
    ink[:, :margin_x] = 0
    ink[:, width - margin_x:] = 0
    # bỏ đốm nhiễu và vệt dài ở mép quét
    count, labels, stats, _ = cv2.connectedComponentsWithStats(ink, 8)
    keep = (stats[:, cv2.CC_STAT_AREA] >= 3) & (stats[:, cv2.CC_STAT_HEIGHT] <= height * 0.5)
    keep[0] = False
    ink = keep[labels]

    rows = np.concatenate(([False], ink.sum(axis=1) > 1, [False]))
    edges = np.flatnonzero(rows[1:] != rows[:-1])
    for top, bottom in zip(edges[::2], edges[1::2]):
        if bottom - top < 3:
            continue
        cols = np.flatnonzero(ink[top:bottom].any(axis=0))
        if cols.size < 3:
            continue
        cut = np.flatnonzero(np.diff(cols) > width * 0.015)
        starts = np.r_[cols[0], cols[cut + 1]]
        ends = np.r_[cols[cut], cols[-1]]
        solid = ends - starts >= width * 0.008
        starts, ends = starts[solid], ends[solid]
        for left_end, right_start in zip(ends[:-1], starts[1:]):
            middle = (left_end + right_start) / 2 / width
            if (right_start - left_end >= width * 0.06 and 0.30 <= middle <= 0.75
                    and left_end - starts[0] >= width * 0.04 and ends[-1] - right_start >= width * 0.04):
                return True
    return False


def signature_search_order(doc: pymupdf.Document) -> List[Tuple[int, str]]:
    """
    Thứ tự các trang cần đọc để tìm khối chữ ký: (chỉ số trang từ 0, lý do).

    Quy tắc: văn bản ban hành nằm trên, phụ lục và biểu mẫu bổ sung nằm dưới, nên dò từ trên xuống và chữ ký
    gặp trước là chữ ký đúng.

    1. Trang 1 (quyết định ngắn kèm phụ lục thường ký ngay trang 1).
    2. Từ trang 2 trở xuống: các trang có dấu hiệu khối chữ ký ("Nơi nhận" trong lớp chữ, con dấu đỏ, bố cục
       hai cột) và trang cuối, đúng thứ tự trong tệp. Đọc cả trang nội dung thì văn bản dài không kịp hạn 2 phút.
    3. Các trang còn lại, cũng từ trên xuống, để không bỏ sót trang nào khi còn thời gian.
    Quét ảnh quá lâu thì các trang chưa xét để xuống nhóm 3.
    """
    total = doc.page_count
    if total <= 1:
        return [(0, "last_page")]
    last = total - 1
    checks = [("text_layer", _has_text_anchor), ("red_seal", _has_red_seal)]
    if cv2 is not None:
        checks.append(("two_columns", _has_two_columns))

    likely = {}
    for method, check in checks:
        started = time.time()
        for index in range(1, last):
            if time.time() - started > SEARCH_BUDGET_SECONDS:
                break
            if index not in likely and check(doc[index]):
                likely[index] = method

    likely[last] = "last_page"
    order: List[Tuple[int, str]] = [(0, "first_page")]
    order.extend(sorted(likely.items()))
    order.extend((index, "scan") for index in range(1, total) if index not in likely)
    return order
