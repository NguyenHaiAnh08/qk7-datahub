"""Multi-pass OCR, confidence filtering and word recovery. / OCR nhiều lượt, lọc độ tin cậy và khôi phục từ."""
from bisect import bisect_right
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from statistics import median

import pymupdf as pdf
from PIL import ImageOps

from .scan_cleanup import crop_sheets, denoise, foreground_color, monochrome, normalize_paper, tight_ink


from .layout_base import ROOT, scan_rows, paper_color, font_sample, estimate_style, text_box
from .special_text import scan_special_text
from .table_recovery import recover_empty_cells

def recognition_score(rows, threshold):
    score = 0
    for row in rows:
        if row.get("level") != "5":
            continue
        confidence = float(row["conf"])
        source = row.get("source", "OCR_PRIMARY")
        if confidence >= threshold:
            score += sum(char.isalnum() for char in row["text"]) * min(90, confidence)
    return score


def word_rows(rows):
    for row in rows:
        if row.get("level") != "5" or not (row.get("text") or "").strip():
            continue
        x, y, w, h = (int(row[key]) for key in ("left", "top", "width", "height"))
        if w and h:
            yield row, pdf.Rect(x, y, x + w, y + h)


def matching_word(rect, alternatives):
    nearby = alternatives.get(int((rect.y0 + rect.y1) / 80), ())
    scored = [((other & rect).get_area() / (other | rect).get_area(), row)
              for other, row in nearby if other.intersects(rect)]
    overlap, row = max(scored, key=lambda match: match[0], default=(0, None))
    return row if overlap >= .59 else None


def index_words(rows):
    index = {}
    for row, rect in word_rows(rows):
        band = int((rect.y0 + rect.y1) / 80)
        for bucket in (band - 1, band, band + 1):
            index.setdefault(bucket, []).append((rect, row))
    return index


def improve_table_column(rows, image, grid, folder, language, settings, grayscale=True):
    # Re-read the widest column as a single column, away from score columns. / Đọc lại cột rộng nhất theo một cột, tránh các cột điểm số.
    left, right = max(zip(grid.xs, grid.xs[1:]), key=lambda edges: edges[1] - edges[0])
    top, bottom = grid.ys[0], grid.ys[-1]
    column = pdf.Rect(left, top, right, bottom)
    bounds = (left + 2, top + 2, right - 2, bottom - 2)
    fragment = image.crop(bounds)
    model = settings.get("table_vietnamese_model")
    if language == "vie" and model and (ROOT / model / "vie.traineddata").is_file():
        settings = {**settings, "tessdata": model}
    # Let Tesseract threshold the grayscale crop to preserve light strokes. / Để Tesseract nhị phân hóa ảnh xám nhằm giữ nét mờ.
    normalized = normalize_paper(fragment)
    crop = ImageOps.expand(normalized if grayscale else monochrome(normalized, gentle=True), border=12, fill=255)
    candidates = scan_rows(crop, folder, language, settings, segmentation=6)
    detected = []
    for row, _ in word_rows(candidates):
        detected.append({
            **row, "left": str(int(row["left"]) + bounds[0] - 12),
            "top": str(int(row["top"]) + bounds[1] - 12), "block_num": "column", "source": "OCR_TABLE",
        })
    inside, outside = [], []
    for row, bbox in word_rows(rows):
        target = inside if column.contains((bbox.tl + bbox.br) / 2) else outside
        target.append(row)
    if recognition_score(detected, 60) < .86 * recognition_score(inside, 60):
        return rows, {}
    fallback = index_words(inside)
    # Keep strongly supported words that the column pass did not cover. / Giữ từ có bằng chứng mạnh mà lượt đọc cột chưa bao phủ.
    coverage = index_words(detected)
    for row, box in word_rows(inside):
        band = int((box.y0 + box.y1) / 80)
        intersects = any((other & box).get_area() > box.get_area() * .23 for other, _ in coverage.get(band, ()))
        if not intersects and float(row["conf"]) >= 88:
            detected.append(row)
    # Other columns keep their page-level grouping. In the main column keep the local segmentation and use the page result as a second reading. / Giữ nhóm cấp trang ở cột khác; cột chính dùng phân đoạn cục bộ và bản đọc trang đối chiếu.

    return [*outside, *detected], fallback


@dataclass
class Reading:
    text: str
    rect: tuple
    confidence: float
    agreed: bool
    table: bool
    color: str
    hue: tuple | None
    paper: tuple | None = None
    tight: tuple | None = None
    source: str = "OCR_PRIMARY"


def retry_words(readings, mask, folder, language, settings):
    targets = []
    for word in readings:
        word.tight = tight_ink(mask, word.rect)
        if word.tight and word.tight[2] - word.tight[0] >= 3 and word.tight[3] - word.tight[1] >= 4:
            targets.append(word)
    recovered = 0
    model = settings.get("table_vietnamese_model")
    if language == "vie" and model and (ROOT / model / "vie.traineddata").is_file():
        settings = {**settings, "tessdata": model}
    for start, sheet in crop_sheets(mask, [word.tight for word in targets]):
        by_slot = {}
        for row, box in word_rows(scan_rows(sheet, folder, language, settings, segmentation=6)):
            by_slot.setdefault(int((box.y0 + box.y1) / 192), []).append((box.x0, row))
        for slot, values in by_slot.items():
            if not 0 <= slot < min(32, len(targets) - start):
                continue
            word = targets[start + slot]
            values.sort(key=lambda item: item[0])
            result = " ".join(row["text"].strip() for _, row in values)
            confidence = min(float(row["conf"]) for _, row in values)
            plain = "".join(char for char in word.text if char.isalnum())
            candidate = "".join(char for char in result if char.isalnum())
            if not candidate:
                continue
            if result == word.text and confidence >= 58:
                word.agreed = True
                word.confidence = max(word.confidence, confidence)
                recovered += 1
            elif (confidence >= max(84 if plain else 88, word.confidence + 14)
                  and (plain.isalpha() or not plain) and candidate.isalpha()
                  and 1 <= len(candidate) <= max(4, len(plain) + 2)):
                word.text, word.confidence = result, confidence
                word.source = "OCR_RETRY"
                recovered += 1
    return len(targets), recovered


def find_gap_words(words, mask, image):
    """Find ink in short gaps when a printed word was never emitted by OCR. / Tìm mực trong khoảng trống ngắn khi OCR bỏ sót từ in."""
    if len(words) < 3:
        return
    words.sort(key=lambda word: word.rect[0])
    new = []
    for a, b in zip(words, words[1:]):
        if min(a.confidence, b.confidence) < 80:
            continue
        x0, x1 = a.rect[2] + 3, b.rect[0] - 3
        y0, y1 = min(a.rect[1], b.rect[1]), max(a.rect[3], b.rect[3])
        height = max(a.rect[3] - a.rect[1], b.rect[3] - b.rect[1])
        if not height * .45 <= x1 - x0 <= height * 4.3:
            continue
        tight = tight_ink(mask, (x0, y0, x1, y1))
        if tight:
            w, h = tight[2] - tight[0], tight[3] - tight[1]
            if w >= height * .24 and height * .49 <= h <= height * 1.15:
                color, hue = foreground_color(image, tight)
                new.append(Reading("", tight, 0, False, a.table, color, hue))
    if new:
        words.extend(new)
        words.sort(key=lambda word: word.rect[0])


def recognize(image, page, folder, language, settings, image_regions, grid=None, text_layer=None, grayscale_tables=True, *, defer_erase=False, return_readings=False):
    ocr_source = text_layer if text_layer is not None else grid.clean(image) if grid else image
    normalized = denoise(normalize_paper(ocr_source))
    primary = monochrome(normalized)
    fallback = monochrome(normalized, gentle=True)
    minimum = settings["minimum_confidence"]
    # The second pass reads the gray image: a fixed threshold drops thin tone marks on soft or grainy scans.
    # Lượt hai đọc ảnh xám: ngưỡng cố định làm rơi dấu thanh mảnh trên bản quét mờ hoặc nhiễu.
    # Each pass is its own Tesseract process, so waiting for them together halves the time. / Mỗi lượt là một tiến trình Tesseract riêng nên chờ cùng lúc giảm một nửa thời gian.
    with ThreadPoolExecutor(2) as pool:
        rows, adjusted = pool.map(lambda raster: scan_rows(raster, folder, language, settings), (primary, normalized))
    rows = [{**row, "source": "OCR_PRIMARY"} for row in rows]
    adjusted = [{**row, "source": "OCR_GRAY"} for row in adjusted]
    raw_passes = (list(rows), list(adjusted)) if return_readings else None
    if recognition_score(adjusted, minimum) > recognition_score(rows, minimum):
        rows, adjusted = adjusted, rows
    alternatives = index_words(adjusted)
    unresolved_cells = []
    if grid:
        rows, column_fallback = improve_table_column(rows, ocr_source, grid, folder, language, settings, grayscale_tables)
        for band, readings in column_fallback.items():
            alternatives.setdefault(band, []).extend(readings)
        recovered_cells, unresolved_cells = recover_empty_cells(rows, grid, fallback, folder, language, settings)
        rows.extend(recovered_cells)
    points_x, points_y = page.rect.width / image.width, page.rect.height / image.height
    lines = {}
    for row, bbox in word_rows(rows):
        value = row["text"].strip()
        x, y, right, bottom = map(int, bbox)
        midx, midy = (x + right) / 2, (y + bottom) / 2
        if image_regions and not any(
            region.contains(pdf.Point(midx * points_x, midy * points_y))
            for region in image_regions
        ):
            continue
        confidence = float(row["conf"])
        source = row.get("source", "OCR_PRIMARY")
        alternate = matching_word(bbox, alternatives) if confidence < 90 and alternatives else None
        agreed = bool(row.get("cell_agreed")) or (alternate is not None and alternate["text"].strip() == value)
        if alternate and confidence < minimum and float(alternate["conf"]) >= max(minimum, confidence + 12):
            value, confidence = alternate["text"].strip(), float(alternate["conf"])
            source = alternate.get("source", "OCR_GRAY")
        rect = (x, y, min(right, image.width), min(bottom, image.height))
        in_table = grid and grid.xs[0] <= midx < grid.xs[-1] and grid.ys[0] <= midy < grid.ys[-1]
        color, hue = foreground_color(image, rect)
        key = (row["block_num"], row["par_num"], row["line_num"])
        if in_table:
            key += (bisect_right(grid.xs, midx), bisect_right(grid.ys, midy))
        lines.setdefault(key, []).append(Reading(value, rect, confidence, agreed, bool(in_table), color, hue, source=source))

    # Keep unrecognized cell ink visible and send it through the existing retry path. / Giữ mực chưa nhận dạng trong ô và chuyển qua luồng đọc lại hiện có.
    for index, rect in enumerate(unresolved_cells):
        color, hue = foreground_color(image, rect)
        lines[("unresolved-cell", index)] = [Reading("", rect, 0, False, True, color, hue)]

    def decide(words, hues):
        coherent = sum(word.confidence >= 77 for word in words) >= 2
        for word in words:
            strong = word.confidence >= minimum or (word.agreed and word.confidence >= (44 if word.table else 53))
            colored_line = word.hue is not None and hues[word.hue] >= 2
            word.paper = None
            if strong:
                tolerant = coherent and (word.confidence >= 89 or word.agreed) and (not word.hue or colored_line)
                word.paper = paper_color(ocr_source, word.rect, enhanced=True, allow_color=colored_line,
                                         close_ink=tolerant)
                if tolerant and word.paper is None:
                    x0, y0, x1, y1 = word.rect
                    padded = (max(0, x0 - 2), max(0, y0 - 2), min(ocr_source.width, x1 + 2),
                              min(ocr_source.height, y1 + 2))
                    fill = paper_color(ocr_source, padded, enhanced=True, allow_color=colored_line, close_ink=True)
                    if fill:
                        word.rect, word.paper = padded, fill
            if word.table and strong and (word.hue is None or colored_line) and word.paper is None:
                if word.agreed or word.confidence >= 87:
                    word.paper = (255, 255, 255)

    # Preserve both original OCR passes before retry mutates the readings. / Giữ cả hai lượt OCR gốc trước khi đọc lại làm đổi bản đọc.
    initial = {key: [(w.text, w.rect, w.confidence, w.source) for w in group]
               for key, group in lines.items()} if return_readings else None
    weak, masks = [], {}
    for key, words in lines.items():
        find_gap_words(words, fallback, image)
        masks[key] = Counter(word.hue for word in words if word.hue and word.confidence >= 51)
        decide(words, masks[key])
        weak.extend(word for word in words if word.paper is None)
    retried, recovered = retry_words(weak, fallback, folder, language, settings)
    rejected, unsure = 0, {}
    for key, words in lines.items():
        decide(words, masks[key])
        for word in words:
            if word.paper is None:
                rejected += 1
                if word.tight and (not word.text or any(char.isalnum() for char in word.text)):
                    x, y, right, bottom = word.tight
                    unsure.setdefault(key, []).append(
                        (pdf.Rect(x * points_x, y * points_y, right * points_x, bottom * points_y),
                         word.text, round(word.confidence), word.table))

    if return_readings:
        # RAG needs exact word coordinates, not Word font fitting or raster erasure. Keep rejected ink and both pass outputs for source arbitration. / RAG cần tọa độ từ thật; giữ mực bị loại và hai lượt OCR để chọn nguồn.

        return lines, initial, raw_passes[0], raw_passes[1], {
            "retried": retried, "retry_matches": recovered, "rejected": rejected,
            "unresolved_cells": len(unresolved_cells)}

    boxes, erase = [], []
    line_formats = {}
    for key, readings in lines.items():
        words = [(word.text, word.rect, word.confidence, word.paper, word.color, word.hue) for word in readings]
        sources = {word.rect:word.source for word in readings}
        accepted = [word for word in words if word[3]]
        if not accepted:
            continue
        bold, italic = estimate_style(image, [word[:4] for word in accepted])
        measurements = [(rect, font_sample(value, bold, italic)) for value, rect, *_ in accepted]
        measured = [(rect, sample) for rect, sample in measurements if sample]
        size = median([(rect[3] - rect[1]) * points_y / sample[1] for rect, sample in measured] or
                      [(rect[3] - rect[1]) * points_y / .76 for _, rect, *_ in accepted])
        baseline = median([rect[3] * points_y - size * sample[2] for rect, sample in measured] or
                          [rect[3] * points_y for _, rect, *_ in accepted])
        if key in unsure:
            line_formats[key] = (baseline, size, bold, italic)
        # Preserve mixed styles within a single OCR line. / Giữ các kiểu chữ khác nhau trong cùng dòng OCR.
        styles = {word[1]: scan_special_text(ocr_source, word, (bold, italic), grid)
                  for word in accepted}
        default_style = (bold, italic, False)
        group = []
        emitted_group = False
        for word in [*words, ("", (0, 0, 0, 0), 0, None, "", None)]:
            if group and (not word[3] or word[5] != group[-1][5] or
                          styles.get(word[1], default_style) != styles.get(group[-1][1], default_style) or
                          (word[1][0] - group[-1][1][2]) * points_x > size * 1.1):
                left, right = group[0][1][0] * points_x, group[-1][1][2] * points_x
                group_bold, group_italic, underline = styles.get(group[0][1], default_style)
                boxes.append(text_box(" ".join(item[0] for item in group), left, baseline,
                                      right - left, size, group_bold, group_italic, underline=underline, color=group[0][4],
                                      confidence=round(min(item[2] for item in group))))
                boxes[-1].update(source="OCR", sources=sorted({sources[item[1]] for item in group}), bbox=[left, min(item[1][1] for item in group)*points_y,
                                      right, max(item[1][3] for item in group)*points_y])
                boxes[-1]["leading_space"] = emitted_group
                emitted_group = True
                group = []
            if word[3]:
                _, rect, _, color, _, hue = word
                group.append(word)
                if hue is None:
                    left, top, right, bottom = rect
                    pad = max(2, min(6, round((bottom - top) * .11)))
                    padded = (max(0, left - pad), max(0, top - pad),
                              min(image.width, right + pad), min(image.height, bottom + pad))
                    edge_fill = paper_color(image, padded, enhanced=True)
                    if edge_fill:
                        rect, color = padded, edge_fill
                erase.append((rect, color))

    if not defer_erase:
        apply_ocr_erase(image, erase)
    uncertain = [(rect, text, confidence, line_formats.get(key) if table else None)
                 for key, fragments in unsure.items() for rect, text, confidence, table in fragments]
    result = boxes, rejected, uncertain, {"retried": retried, "retry_matches": recovered}
    return (*result, erase) if defer_erase else result


def apply_ocr_erase(image, erase):
    """Remove recognized raster ink after source arbitration. / Xóa mực ảnh đã nhận dạng sau khi chọn nguồn."""
    for rect, color in erase:
        image.paste(color, rect)


