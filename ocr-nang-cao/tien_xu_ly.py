"""Tiền xử lý ảnh trang quét trước khi OCR: bỏ mực đỏ (con dấu), cân bằng nền, khử chấm nhiễu,
chỉnh hướng và chỉnh nghiêng.

Ảnh giữ ở dạng xám (không nhị phân hóa) để không làm mất dấu tiếng Việt. Không sửa tệp gốc.
"""
from loc_canh_bao import loc_canh_bao
import re

import cv2
import numpy as np
import pymupdf

# từ rất hay gặp, có dấu: trang đọc đúng hướng sẽ có nhiều, đọc ngược gần như không có
COMMON = set("của và các được định quy theo trong về có là cho đến này khi tại phải người "
             "hiện thực số ngày tháng năm việc điều hành chính bộ quản lý đối với hoặc không".split())


def render(page, dpi):
    pix = page.get_pixmap(dpi=dpi, colorspace=pymupdf.csRGB)
    return np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width, 3).copy()


def remove_red(rgb):
    """Trả về (ảnh xám, tỷ lệ điểm đỏ đã bỏ). Chỉ bỏ khi mực đỏ chiếm ít, tức là dấu chứ không phải cả trang màu."""
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    hue, saturation, _ = cv2.split(cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV))
    # kênh đỏ cao: mực đỏ; chữ đen nằm dưới dấu có kênh đỏ thấp nên được giữ
    red = ((hue < 12) | (hue > 160)) & (saturation > 60) & (rgb[:, :, 0] > 120)
    share = float(red.mean())
    if not 0.0005 < share < 0.06:
        return gray, 0.0
    mask = cv2.dilate(red.astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool)
    # Trong vùng mộc lấy kênh đỏ làm độ xám: mực đỏ sáng ở kênh này nên biến mất, còn chữ đen và đường kẻ bảng
    # (kể cả chỗ nằm dưới mộc) vẫn tối. Không tô trắng, nên không làm cụt nét chữ hay đứt đường kẻ.
    gray[mask] = np.maximum(gray[mask], rgb[:, :, 0][mask])
    return gray, share


def flatten(gray):
    """Cân bằng nền (bóng đổ, giấy ngả màu). Trang nền đã trắng đều thì để nguyên."""
    small = cv2.resize(gray, None, fx=0.25, fy=0.25, interpolation=cv2.INTER_AREA)
    background = cv2.medianBlur(cv2.dilate(small, np.ones((7, 7), np.uint8)), 21)
    low, high = np.percentile(background, [2, 98])
    if low > 235 and high - low < 15:
        return gray, False
    background = cv2.resize(background, (gray.shape[1], gray.shape[0]))
    return cv2.divide(gray, np.maximum(background, 1), scale=255), True


def despeckle(gray, dpi):
    """Xóa chấm nhiễu nhỏ hơn dấu chấm của chữ (ở 300 DPI: tối đa 6 điểm ảnh)."""
    ink = (gray < 160).astype(np.uint8)
    _, labels, stats, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    small = stats[:, cv2.CC_STAT_AREA] <= max(2, int(6 * (dpi / 300) ** 2))
    small[0] = False
    count = int(small.sum())
    if count:
        mask = cv2.dilate(small[labels].astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool)
        gray = gray.copy()
        gray[mask] = 255
    return gray, count


def skew_angle(gray):
    """Góc nghiêng (độ) trong khoảng ±6: góc làm các hàng chữ tách bạch nhất."""
    scale = 900 / gray.shape[1]
    small = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    ink = cv2.threshold(small, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)[1]
    h, w = ink.shape

    def sharpness(angle):
        matrix = cv2.getRotationMatrix2D((w / 2, h / 2), angle, 1)
        profile = cv2.warpAffine(ink, matrix, (w, h), flags=cv2.INTER_NEAREST).sum(axis=1, dtype=np.float64)
        return float(np.square(np.diff(profile)).sum())

    best = max(np.arange(-6, 6.01, 0.5), key=sharpness)
    best = max(np.arange(best - 0.4, best + 0.41, 0.1), key=sharpness)
    return float(best) if sharpness(best) > 1.05 * sharpness(0) else 0.0


def rotate(gray, angle):
    h, w = gray.shape
    matrix = cv2.getRotationMatrix2D((w / 2, h / 2), angle, 1)
    return cv2.warpAffine(gray, matrix, (w, h), flags=cv2.INTER_CUBIC, borderValue=255)


def to_page(gray, dpi):
    """Tài liệu một trang chứa ảnh, cùng khổ giấy."""
    h, w = gray.shape
    doc = pymupdf.open()
    page = doc.new_page(width=w * 72 / dpi, height=h * 72 / dpi)
    page.insert_image(page.rect, stream=cv2.imencode(".png", gray)[1].tobytes())
    return doc


def readable(gray, dpi, tessdata):
    """Số từ thông dụng đọc được và tổng số từ, OCR nhanh một dải giữa trang ở khoảng 130 DPI."""
    h, w = gray.shape
    band = gray[int(h * 0.3):int(h * 0.6), int(w * 0.08):int(w * 0.92)]
    small = cv2.resize(band, None, fx=130 / dpi, fy=130 / dpi, interpolation=cv2.INTER_AREA)
    with to_page(small, 130) as doc:
        page = doc[0]
        with loc_canh_bao():
            textpage = page.get_textpage_ocr(language="vie", dpi=130, full=True, tessdata=tessdata)
        words = re.findall(r"\w{2,}", page.get_text("text", textpage=textpage).lower())
    return sum(w in COMMON for w in words), len(words)


def sideways(gray):
    """True nếu các hàng chữ đang chạy dọc (trang bị xoay 90 hoặc 270 độ)."""
    small = cv2.resize(gray, (600, 600), interpolation=cv2.INTER_AREA)
    ink = cv2.threshold(small, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)[1]
    lines = cv2.getStructuringElement(cv2.MORPH_RECT, (60, 1))
    for kernel in (lines, lines.T):  # bỏ đường kẻ bảng để không lẫn với hàng chữ
        ink = cv2.subtract(ink, cv2.morphologyEx(ink, cv2.MORPH_OPEN, kernel))
    sharp = lambda axis: np.square(np.diff(ink.sum(axis=axis, dtype=np.float64))).sum()
    return sharp(0) > 1.3 * sharp(1)


def orientation(gray, dpi, tessdata):
    """Số độ cần xoay theo chiều kim đồng hồ (0, 90, 180, 270). Chỉ xoay khi hướng khác đọc được hơn hẳn."""
    turned = lambda turn: np.ascontiguousarray(np.rot90(gray, -turn // 90))
    if sideways(gray):
        scores = {turn: readable(turned(turn), dpi, tessdata)[0] for turn in (90, 270)}
        turn = max(scores, key=scores.get)
        return turn if scores[turn] >= 4 else 0
    hits, total = readable(gray, dpi, tessdata)
    if hits >= 4 or (total and hits / total >= 0.08):
        return 0
    flipped = readable(turned(180), dpi, tessdata)[0]
    return 180 if flipped >= 4 and flipped > 2 * hits else 0


def clean(page, dpi, tessdata, follow=None):
    """Trả về (tài liệu một trang đã xử lý, mô tả các việc đã làm).

    follow: danh sách ảnh một kênh cùng cỡ; được xoay, chỉnh nghiêng giống trang (sửa tại chỗ).
    """
    follow = follow if follow is not None else []
    done = []
    gray, red = remove_red(render(page, dpi))
    if red:
        done.append(f"bỏ mực đỏ ({red:.1%} trang)")
    gray, flat = flatten(gray)
    if flat:
        done.append("cân bằng nền")
    gray, specks = despeckle(gray, dpi)
    if specks:
        done.append(f"xóa {specks} chấm nhiễu")
    turn = orientation(gray, dpi, tessdata)
    if turn:
        gray = np.ascontiguousarray(np.rot90(gray, -turn // 90))
        follow[:] = [np.ascontiguousarray(np.rot90(m, -turn // 90)) for m in follow]
        done.append(f"xoay {turn}°")
    angle = skew_angle(gray)
    if abs(angle) >= 0.3:
        gray = rotate(gray, angle)
        follow[:] = [rotate(m, angle) for m in follow]
        done.append(f"chỉnh nghiêng {angle:+.1f}°")
    return to_page(gray, dpi), ", ".join(done) or "ảnh không cần chỉnh"
