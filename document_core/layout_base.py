"""Shared PDF geometry, OCR engine and font-template helpers. / Tiện ích hình học PDF, OCR và mẫu phông dùng chung."""

import csv
import io
from .image_io import save_image
from functools import lru_cache
import math
import os
from pathlib import Path
import re
from statistics import median
import subprocess

import pymupdf as pdf
from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageStat



ROOT = Path(__file__).resolve().parent
FONT = "Times New Roman"
LANGUAGES = {"vie+eng", "vie", "eng"}


def render(page, dpi, limit):
    scale = min(dpi / 72, math.sqrt(limit / page.rect.get_area()))
    pix = page.get_pixmap(matrix=pdf.Matrix(scale, scale), colorspace=pdf.csRGB)
    return Image.frombytes("RGB", (pix.width, pix.height), pix.samples)


def jpeg(image, path):
    save_image(image, path, "JPEG", quality=87, optimize=False)


@lru_cache(maxsize=96)
def times_font(size, bold, italic):
    name = {(False, False): "times", (True, False): "timesbd",
            (False, True): "timesi", (True, True): "timesbi"}[bold, italic]
    path = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts" / (name + ".ttf")
    try:
        return ImageFont.truetype(str(path), size)
    except OSError:
        return None


def text_box(text, x, baseline, width, size, bold=False, italic=False,
             underline=False, strike=False, color="131313", confidence=None):
    size = max(1, round(size * 2) / 2)
    font = times_font(round(size * 8), bold, italic)
    natural_width = font.getlength(text) / 8 if font else len(text) * size * 0.49
    return {
        "text": text, "x": round(x, 3), "baseline": round(baseline, 3),
        "width": round(max(width, 1), 3), "size": size,
        "stretch": max(10, min(600, round(width / max(natural_width, 0.1) * 100))),
        "tracking": round(max(-.65, min(.8, (width - natural_width) / max(1, len(text) - 1))), 2)
        if len(text) >= 3 and natural_width > 0 else 0,
        "bold": bold, "italic": italic, "underline": underline, "strike": strike,
        "color": color, "confidence": confidence,
    }


def malformed_text(value):
    """Identify embedded font maps that emit runs of blanks between glyph fragments. / Nhận diện bản đồ phông nhúng tạo khoảng trắng giữa các mảnh ký tự."""
    gaps = re.findall(r" {2,}", value)
    return "\ufffd" in value or (len(gaps) >= 3 and sum(map(len, gaps)) >= max(9, len(value) * .19))


def digital_text(page, repair=False):
    boxes, redact = [], []
    damaged = []
    flags = pdf.TEXTFLAGS_DICT & ~pdf.TEXT_PRESERVE_IMAGES
    for block in page.get_text("dict", flags=flags, sort=True)["blocks"]:
        for line in block.get("lines", []):
            direction = pdf.Point(line["dir"]) * page.rotation_matrix - pdf.Point(0, 0) * page.rotation_matrix
            if line["wmode"] or direction.x < .999 or abs(direction.y) > .03:
                continue
            for span in line["spans"]:
                raw_value = span["text"]
                value = raw_value.strip()
                char_flags = span.get("char_flags", 16)
                if not span.get("alpha", 255) or not char_flags & 48:
                    continue
                origin = pdf.Point(span["origin"]) * page.rotation_matrix
                bbox = pdf.Rect(span["bbox"]) * page.rotation_matrix
                if bbox.is_empty or not bbox.intersects(page.rect):
                    continue
                if repair and malformed_text(value):
                    damaged.append(bbox + (-3, -2, 3, 2))
                    continue
                if not value.strip("\ufffd") or "\ufffd" in value:
                    continue
                style = span["flags"]
                boxes.append(text_box(
                    value, bbox.x0, origin.y, bbox.width, span["size"],
                    bool(style & 16), bool(style & 2), bool(char_flags & 2),
                    bool(char_flags & 1), f'{span["color"]:06X}',
                ))
                # Keep explicit spaces between differently styled PDF spans. / Giữ khoảng trắng tường minh giữa các span PDF khác kiểu chữ.
                boxes[-1].update(source="PDF_TEXT", bbox=list(bbox))
                boxes[-1]["leading_space"] = bool(raw_value and raw_value[0].isspace())
                boxes[-1]["trailing_space"] = bool(raw_value and raw_value[-1].isspace())
                # A narrow band through the baseline avoids deleting adjacent lines. / Dải hẹp qua đường chân chữ giúp tránh xóa dòng bên cạnh.
                span_rect = pdf.Rect(span["bbox"])
                y = min(span_rect.y1 - .05, max(span_rect.y0 + .05, span["origin"][1]))
                redact.append(pdf.Rect(span_rect.x0, y - .04, span_rect.x1, y + .04))
    return (boxes, redact, damaged) if repair else (boxes, redact)


def scan_rows(image, folder, language, settings, segmentation=3):
    binary = ROOT / settings["tesseract"]
    tessdata = ROOT / settings["tessdata"]
    if not binary.is_file() or any(not (tessdata / f"{lang}.traineddata").is_file()
                                   for lang in language.split("+")):
        raise ValueError("Thiếu Tesseract hoặc dữ liệu OCR cho ngôn ngữ đã chọn. Xem README.md.")
    source = io.BytesIO()
    image.save(source, "PNG", compress_level=1)
    try:
        process = subprocess.run(
            [str(binary), "stdin", "stdout", "--tessdata-dir", str(tessdata),
             "-l", language, "--oem", "1", "--psm", str(segmentation), "-c", "tessedit_create_tsv=1"],
            input=source.getvalue(), cwd=folder, capture_output=True, check=False, timeout=settings["ocr_timeout_seconds"],
            env={**os.environ, "OMP_THREAD_LIMIT": str(settings["ocr_threads"])},
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if process.returncode:
            raise ValueError("Tesseract không đọc được trang. Kiểm tra bộ OCR trong thư mục runtime.")
        rows = csv.DictReader(process.stdout.decode("utf-8-sig", errors="replace").splitlines(),
                              delimiter="\t", quoting=csv.QUOTE_NONE)
        if not rows.fieldnames or not {"level", "text", "conf"} <= set(rows.fieldnames):
            raise ValueError("Tesseract không trả về tọa độ OCR. Kiểm tra bộ OCR trong thư mục runtime.")
        return list(rows)
    except subprocess.TimeoutExpired as exc:
        raise ValueError("Trang mất quá nhiều thời gian để nhận dạng.") from exc


def paper_color(image, rect, enhanced=False, allow_color=False, close_ink=False):
    left, top, right, bottom = rect
    x0, y0 = max(0, left - 2), max(0, top - 2)
    x1, y1 = min(image.width, right + 2), min(image.height, bottom + 2)
    crop = image.crop((x0, y0, x1, y1))
    red, green, blue = crop.split()
    low = ImageChops.darker(ImageChops.darker(red, green), blue)
    high = ImageChops.lighter(ImageChops.lighter(red, green), blue)
    chroma = ImageChops.difference(high, low).histogram()
    if not allow_color and sum(chroma[37:]) >= max(3, crop.width * crop.height * .003):
        return None
    # The perimeter will usually be paper. If a rule, illustration or other foreground crosses it, preserve the entire region as part of the image. / Biên vùng thường là giấy; giữ nguyên vùng ảnh nếu có nét hoặc hình cắt qua.

    strips = [
        box for box in ((x0, y0, x1, top), (x0, bottom, x1, y1),
                        (x0, top, left, bottom), (right, top, x1, bottom))
        if box[2] > box[0] and box[3] > box[1]
    ]
    if len(strips) < 3:
        return None
    colors = []
    for box in strips:
        border = image.crop(box)
        shades = border.convert("L").histogram()
        background = ImageStat.Stat(border).median
        cutoff = max(75, min(165, min(background) - 36)) if enhanced else 165
        if sum(shades[:cutoff]) > max(2, border.width * border.height * (.18 if close_ink else .07)):
            return None
        colors.append(background)
    color = tuple(round(median(channel)) for channel in zip(*colors))
    return color if min(color) > (105 if enhanced else 176) else None


@lru_cache(maxsize=512)
def font_sample(value, bold, italic):
    font = times_font(64, bold, italic)
    if not font:
        return None
    left, top, right, bottom = font.getbbox(value, anchor="ls")
    if left >= right or top >= bottom:
        return None
    image = Image.new("L", (right - left, bottom - top))
    ImageDraw.Draw(image).text((-left, -top), value, fill=255, font=font, anchor="ls")
    ink = image.getbbox()
    if ink is None:
        return None
    image = image.crop(ink)
    return image.resize((80, 24), Image.Resampling.BILINEAR), image.height / 64, (top + ink[3]) / 64


def estimate_style(image, words, margin=.13):
    # Compare normalized ink shapes across Times variants. Choose regular when the difference is too small to distinguish scan artifacts from styling. / So khớp hình mực giữa các kiểu Times; chọn kiểu thường khi khác biệt không rõ.

    variants = [(False, False), (True, False), (False, True), (True, True)]
    scores = [0.0] * len(variants)
    counts = [0] * len(variants)
    for value, rect, _, _ in sorted(words, key=lambda word: -len(word[0]))[:5]:
        ink = ImageChops.invert(image.crop(rect).convert("L")).resize((80, 24), Image.Resampling.BILINEAR)
        for index, variant in enumerate(variants):
            sample = font_sample(value, *variant)
            if sample:
                scores[index] += ImageStat.Stat(ImageChops.difference(ink, sample[0])).mean[0]
                counts[index] += 1
    if not counts[0]:
        return variants[0]
    scores = [score / count if count == counts[0] else float("inf")
              for score, count in zip(scores, counts)]
    best = min(range(len(variants)), key=scores.__getitem__)
    return variants[best] if scores[best] < scores[0] * (1 - margin) else variants[0]


