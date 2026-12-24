"""Flatten stained paper, fix page orientation and skew before reading. / Làm phẳng nền giấy ố, sửa hướng và độ nghiêng trang trước khi đọc."""

import re
import subprocess

import cv2
import numpy as np
from PIL import Image

from .beautify import straighten

WORK_SIDE = 900      # Paper is estimated on a reduced copy / Ước lượng nền giấy trên bản thu nhỏ.
PAPER_KERNEL = .035  # Max-filter size, share of the reduced width / Cỡ lọc max theo tỷ lệ chiều rộng thu nhỏ.
WHITE = 236          # Normalized pixels above this become paper / Điểm ảnh đã chuẩn hóa trên mức này thành giấy trắng.
MIN_OSD_CONFIDENCE = 2.0
DARK_PAPER = 215     # Paper darker than this somewhere needs flattening / Nền tối hơn mức này ở đâu đó thì cần làm phẳng.
TINTED_PAPER = 22    # Paper saturation above this is a stain or aged paper / Độ bão hòa nền trên mức này là vết ố hoặc giấy cũ.
BLURRED = 1500       # Sharp scans measure ~5000-8500; a 2px blur drops to ~500-900. / Bản quét nét ~5000-8500; mờ 2px còn ~500-900.


def paper_map(rgb):
    """Estimate the paper colour at every pixel, per channel / Ước lượng màu giấy tại mọi điểm ảnh, theo từng kênh."""
    height, width = rgb.shape[:2]
    scale = min(1., WORK_SIDE / max(height, width))
    small = cv2.resize(rgb.astype(np.uint8), (max(1, int(width * scale)), max(1, int(height * scale))),
                       interpolation=cv2.INTER_AREA)
    side = max(3, int(small.shape[1] * PAPER_KERNEL) | 1)
    # Max filter removes ink, the median smooths what is left / Lọc max xóa mực, trung vị làm mượt phần còn lại.
    paper = cv2.dilate(small, cv2.getStructuringElement(cv2.MORPH_RECT, (side, side)))
    paper = cv2.medianBlur(paper, min(side, 255))
    paper = cv2.GaussianBlur(paper.astype(np.float32), (0, 0), side / 2)
    return cv2.resize(paper, (width, height), interpolation=cv2.INTER_LINEAR)


def needs_flatten(image):
    """Only stained, shadowed or aged paper is flattened; clean scans stay as read. / Chỉ làm phẳng nền ố, bóng tối, giấy cũ; bản quét sạch giữ nguyên."""
    small = np.asarray(image.convert('RGB').resize((200, int(200 * image.height / max(1, image.width)))))
    paper = paper_map(small.astype(np.float32))
    margin = (slice(10, -10), slice(10, -10))  # Skip page edges / Bỏ qua mép trang.
    inner = paper[margin]
    saturation = inner.max(axis=2) - inner.min(axis=2)
    return bool(np.percentile(inner.mean(axis=2), 5) < DARK_PAPER or np.percentile(saturation, 95) > TINTED_PAPER)


def flatten_background(image):
    """Divide by the paper so stains and shadows turn white; ink keeps its colour. / Chia cho nền giấy để vết ố, bóng tối thành trắng; mực giữ màu."""
    rgb = np.asarray(image.convert('RGB')).astype(np.float32)
    paper = np.maximum(paper_map(rgb), 1.)
    flat = np.clip(rgb / paper * 255., 0, 255)
    # Faint residue of stains goes to clean white / Vệt ố còn mờ chuyển hẳn thành trắng.
    flat[flat.min(axis=2) >= WHITE] = 255
    return Image.fromarray(flat.astype(np.uint8))


def blurred(image):
    """Text edges too soft for OCR (Laplacian variance on the reduced copy). / Nét chữ quá mờ cho OCR (phương sai Laplace trên bản thu nhỏ)."""
    gray = np.asarray(image.convert('L'))
    scale = WORK_SIDE/max(gray.shape)
    small = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else gray
    return cv2.Laplacian(small, cv2.CV_64F).var() < BLURRED


def orientation(path, tesseract, tessdata):
    """Ask Tesseract OSD how far the page is rotated (0/90/180/270). / Hỏi Tesseract OSD trang đang xoay bao nhiêu độ."""
    try:
        raw = subprocess.run([str(tesseract), str(path), 'stdout', '--psm', '0', '--tessdata-dir', str(tessdata)],
                             capture_output=True, text=True, timeout=60).stdout
    except (OSError, subprocess.TimeoutExpired):
        return 0, 0.
    rotate = re.search(r'Rotate:\s*(\d+)', raw)
    confidence = re.search(r'Orientation confidence:\s*([\d.]+)', raw)
    if not rotate or not confidence:
        return 0, 0.
    return int(rotate.group(1)) % 360, float(confidence.group(1))


def clean_page(image, *, rotation=0, deskew=True, flatten='auto', deblur=True):
    """Apply orientation, skew and paper cleanup; report what changed. / Xoay hướng, chỉnh nghiêng, làm sạch nền; báo những gì đã đổi."""
    info = dict(rotation=rotation, skew=0., flattened=False, sharpened=False)
    result = image.convert('RGB')
    if rotation:
        # Tesseract reports clockwise degrees needed; PIL rotates counter-clockwise / Tesseract báo độ cần xoay theo chiều kim đồng hồ; PIL xoay ngược chiều.
        result = result.rotate(-rotation, expand=True)
    if flatten is True or (flatten == 'auto' and needs_flatten(result)):
        result, info['flattened'] = flatten_background(result), True
    if deblur and blurred(result):
        # Mild unsharp mask restores soft strokes without inventing detail. / Làm nét nhẹ khôi phục nét mờ, không tạo chi tiết mới.
        from PIL import ImageFilter
        result, info['sharpened'] = result.filter(ImageFilter.UnsharpMask(radius=1.5, percent=120, threshold=2)), True
    if deskew:
        result, angle = straighten(result, exact_angle=True)
        info['skew'] = round(float(angle), 2)
    return result, info
