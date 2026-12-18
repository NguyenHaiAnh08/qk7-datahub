"""Prepare scans and build editable Word paragraphs for the Làm đẹp option. / Chuẩn bị bản quét và tạo đoạn Word có thể sửa cho tùy chọn Làm đẹp."""

from .image_io import save_image
from dataclasses import dataclass
import re
from statistics import median
import unicodedata

from PIL import Image, ImageChops, ImageFilter, ImageOps
from .scan_cleanup import monochrome, normalize_paper


# Points in top/right/bottom/left order. / Đơn vị point, theo thứ tự trên/phải/dưới/trái.
DEFAULT_MARGINS_CM = (3.5, 1.5, 2.5, 2.5)
MARGINS = tuple(cm * 72 / 2.54 for cm in DEFAULT_MARGINS_CM)
LINE_HEIGHT = 1.0
BULLET = re.compile(r"^(?:[•–-]\s|(?:\d+|[a-zA-Z])[.)]\s)")


def straighten(image, *, exact_angle=False):
    thumb = ImageOps.grayscale(image).copy()
    thumb.thumbnail((720, 720), Image.Resampling.LANCZOS)
    height = thumb.height
    ink = ImageOps.autocontrast(thumb, cutoff=(1, 1)).point(
        [max(0, 220 - value) for value in range(256)]
    )
    if ink.getbbox() is None:
        return image, 0

    def score(degrees):
        tilted = ink.rotate(degrees, Image.Resampling.BILINEAR)
        projection = list(tilted.resize((1, height), Image.Resampling.BOX).get_flattened_data())
        return sum((a - b) ** 2 for a, b in zip(projection, projection[1:]))

    candidates = [step * .75 for step in range(-12, 13)]
    coarse = max(candidates, key=score)
    best = max((coarse + step * .15 for step in range(-3, 4)), key=score)
    if abs(best) < .3 or score(best) < 1.15 * max(1, score(0)):
        return image, 0
    return image.rotate(best, Image.Resampling.BICUBIC, expand=True, fillcolor="white"), (best if exact_angle else round(best, 2))


def normalize(text):
    value = unicodedata.normalize("NFC", text).replace("\u00ad", "")
    return re.sub(r"\s+", " ", value).strip()


@dataclass
class Row:
    boxes: list

    @property
    def x(self):
        return self.boxes[0]["x"]

    @property
    def right(self):
        box = self.boxes[-1]
        return box["x"] + box["width"]

    @property
    def baseline(self):
        return median(box["baseline"] for box in self.boxes)

    @property
    def size(self):
        return median(box["size"] for box in self.boxes)

    @property
    def text(self):
        return " ".join(box["text"] for box in self.boxes)


def group_rows(boxes):
    rows = []
    for box in sorted(boxes, key=lambda item: (item["baseline"], item["x"])):
        if not rows or abs(rows[-1].baseline - box["baseline"]) > max(2.6, box["size"] * .26):
            rows.append(Row([]))
        rows[-1].boxes.append(box)
    for row in rows:
        row.boxes.sort(key=lambda box: box["x"])
    return rows


def row_cells(row):
    cells = [{"x": row.x, "runs": []}]
    end = row.x
    for box in row.boxes:
        gap = box["x"] - end
        if gap > max(22, row.size * 1.65):
            cells.append({"x": box["x"], "runs": []})
        runs = cells[-1]["runs"]
        # A source word boundary is stronger evidence than a geometric gap. / Biên từ trong nguồn đáng tin hơn khoảng cách hình học.
        if runs and (gap > box["size"] * .08 or box.get("leading_space")
                     or runs[-1].get("trailing_space")):
            if not runs[-1]["text"].endswith(" "):
                runs[-1]["text"] += " "
        value = normalize(box["text"])
        runs.append({**box, "text": value, "size": min(56, max(6, box["size"]))})
        end = box["x"] + box["width"]
    return cells


def allow_reflow(runs, width, indent=0):
    if not any(run.get("break_after") for run in runs):
        return
    line = None
    first_line = True
    last = split = 0
    for run in runs:
        if line is None:
            line = run["x"]
        last = run["x"] + run["width"]
        if run.get("break_after"):
            split = max(split, last - line + (indent if first_line else 0))
            line = None
            first_line = False
    longest = max(split, last - line if line is not None else 0)
    if longest > width - 2:
        for run in runs:
            run.pop("break_after", None)


def paragraphs(boxes, width, inner, image_zones):
    rows = group_rows(boxes)
    if not rows:
        return []
    left = min(row.x for row in rows)
    right = max(row.right for row in rows)
    body_sizes = [row.size for row in rows if not row.text.isupper()]
    typical = median(body_sizes or [row.size for row in rows])
    output, previous = [], None
    for row in rows:
        cells = row_cells(row)
        previous_end = row.x
        gaps = []
        for cell in cells:
            gaps.append(cell["x"] - previous_end)
            last = cell["runs"][-1]
            previous_end = last["x"] + last["width"]
        special = (
            max(gaps) > max(width * .097, typical * 3.6)
            or (row.x > max(width * .47, left + 70) and len(row.text) <= 92)
        )
        if not special and len(cells) > 1:
            runs = cells[0]["runs"]
            for cell in cells[1:]:
                runs[-1]["text"] += " "
                runs.extend(cell["runs"])
            cells = cells[:1]
        midpoint = (row.x + row.right) / 2
        indent_from_body = row.x - left
        centered = not special and row.right - row.x < (right - left) * .89 and (
            abs(midpoint - width / 2) < max(10, width * .035)
            or abs(midpoint - (left + right) / 2) < max(9, width * .027)
        ) and (indent_from_body > typical * 1.1 or row.text.isupper() or row.size >= typical * 1.2)
        title = centered
        kind = "tab" if special else "title" if title else "body"
        gap = row.baseline - previous.baseline if previous else 0
        obstructed = previous and any(previous.baseline < zone < row.baseline for zone in image_zones)
        join = (
            previous is not None and output[-1]["kind"] == kind == "body" and not obstructed
            and typical * .8 <= gap <= typical * 1.65
            and abs(previous.size - row.size) < typical * .22
            and not BULLET.match(row.text)
            and abs(row.x - left) < 8
            and (previous.right >= left + (right - left) * .76
                 or not previous.text.endswith((".", ":", ";", "!", "?")))
        )
        if join:
            runs = output[-1]["cells"][0]["runs"]
            runs[-1]["text"] += " "
            runs[-1]["break_after"] = True
            runs.extend(cells[0]["runs"])
            output[-1]["line_steps"].append(gap)
        else:
            for cell in cells:
                cell["tab"] = round(min(inner - 30, max(0, (cell["x"] - left) / max(width - left, 1) * inner)), 2)
            item = {
                "kind": kind, "cells": cells, "y": row.baseline,
                "before": max(0, gap - max(row.size, previous.size) * 1.18) if previous else 0,
                "indent": min(28, max(0, row.x - left)) if kind == "body" and not BULLET.match(row.text) else 0,
                "line_steps": [],
            }
            output.append(item)
        previous = row
    for block in output:
        steps = block.pop("line_steps")
        runs = [run for cell in block["cells"] for run in cell["runs"]]
        if steps and not any(run.get("image") for run in runs):
            block["linePoints"] = round(max(max(run["size"] for run in runs), median(steps)), 2)
        if block["kind"] == "body":
            allow_reflow(block["cells"][0]["runs"], inner, block["indent"])
    return output


def source_margins(boxes, width, height):
    if not boxes:
        return (36, 36, 36, 36)
    left = min(box["x"] for box in boxes)
    right = width - max(box["x"] + box["width"] for box in boxes)
    top = min(box["baseline"] - box["size"] for box in boxes)
    bottom = height - max(box["baseline"] for box in boxes)
    return tuple(min(96, max(18, edge)) for edge in (top, right, bottom, left))


def graphic_bands(image, width, height, folder, number, margins):
    preview = image.copy()
    preview.thumbnail((660, 900), Image.Resampling.BOX)
    ink = ImageOps.invert(monochrome(normalize_paper(preview)))
    detection = ink.filter(ImageFilter.MaxFilter(7))
    mask = detection.tobytes()
    px, py = detection.size
    remaining = {index for index, value in enumerate(mask) if value}
    graphics_boxes = []
    while remaining:
        start = remaining.pop()
        connected = [start]
        left = right = start % px
        top = bottom = start // px
        for position in connected:
            side, row = position % px, position // px
            left, right, top, bottom = min(left, side), max(right, side), min(top, row), max(bottom, row)
            for neighbor in (position - px, position + px,
                             position - 1 if side else -1, position + 1 if side + 1 < px else -1):
                if neighbor in remaining:
                    remaining.remove(neighbor)
                    connected.append(neighbor)
        if (right - left) * width / px < 16 or (bottom - top) * height / py < 9:
            continue
        ink_box = ink.crop((left, top, right + 1, bottom + 1)).getbbox()
        if ink_box:
            graphics_boxes.append((left + ink_box[0], top + ink_box[1], left + ink_box[2], top + ink_box[3]))
    inner_width = width - margins[1] - margins[3]
    inner_height = height - margins[0] - margins[2]
    graphics = []
    sx, sy = image.width / px, image.height / py
    for left, top, right, bottom in sorted(graphics_boxes, key=lambda rect: (rect[1], rect[0])):
        w, h = (right - left) * width / px, (bottom - top) * height / py
        if h < 10 or w < 18 or w > width * .85 or h > height * .72:
            continue
        cut = (left, top, right, bottom)
        channels = preview.crop(cut).convert("RGB").split()
        high = ImageChops.lighter(ImageChops.lighter(channels[0], channels[1]), channels[2])
        low = ImageChops.darker(ImageChops.darker(channels[0], channels[1]), channels[2])
        colored = sum(ImageChops.subtract(high, low).histogram()[37:])
        dark = sum(ink.crop(cut).histogram()[128:])
        area = (right - left) * (bottom - top)
        if colored < max(8, area * .015) and (w < 30 or h < 15 or not .035 < dark / area < .50):
            continue
        crop = (max(0, int((left - 1) * sx)), max(0, int((top - 1) * sy)),
                min(image.width, round((right + 1) * sx)), min(image.height, round((bottom + 1) * sy)))
        scale = min(1, inner_width / w, (inner_height - 8) / h)
        name = f"figure-{number}-{len(graphics) + 1}.png"
        save_image(image.crop(crop), folder / name, compress_level=3)
        graphics.append({
            "kind": "image", "image": name, "width": w * scale, "height": h * scale,
            "y": (top + bottom) * height / (2 * py),
            "x": left * width / px, "top": top * height / py, "bottom": bottom * height / py,
            "tab": min(inner_width - w * scale, max(0, left * width / px - margins[3])),
        })
    return graphics


def flow_layout(image, boxes, tables, width, height, folder, number, margins):
    # Keep the source sheet size when the requested margins fit. Use A4 for very small or oversized labels/posters so Word has a usable text area. / Giữ khổ nguồn nếu đủ lề; dùng A4 cho nhãn quá nhỏ hoặc áp phích quá lớn.

    out_width = min(1584, width) if width >= max(270, margins[1] + margins[3] + 120) else 595.28
    out_height = min(1584, height) if height >= max(330, margins[0] + margins[2] + 120) else 841.89
    graphics = graphic_bands(image, out_width, out_height, folder, number, margins)
    inner = out_width - margins[1] - margins[3]
    blocks = paragraphs(boxes, width, inner, [item["y"] * height / out_height for item in graphics])
    for table in tables:
        scale = min(1, inner / sum(table["widths"]))
        table["widths"] = [value * scale for value in table["widths"]]
        for row in table["rows"]:
            column = 0
            for cell in row:
                next_column = column + cell["span"]
                # Word's default cell padding uses 5.4 points on each side. / Lề ô Word mặc định là 5,4 point mỗi bên.
                cell_width = sum(table["widths"][column:next_column]) - 10.8
                for runs, style in zip(cell["lines"], cell.get("formats", [])):
                    allow_reflow(runs, cell_width, style.get("indent", 0))
                column = next_column
    inline = []
    for item in graphics:
        item["y"] *= height / out_height
        top = item["top"] * height / out_height
        bottom = item["bottom"] * height / out_height
        left = item["x"] * width / out_width
        neighbors = [(block, run) for block in blocks for cell in block["cells"] for run in cell["runs"]
                     if top - 3 < run["baseline"] and run["baseline"] - run["size"] < bottom + 3]
        if neighbors and left > width * .45 and all(
                run["x"] + run["width"] + 6 < left for _, run in neighbors):
            host = neighbors[0][0]
            first_line = host["cells"][0]["runs"][0]
            item["offsetY"] = round(top - first_line["baseline"] + first_line["size"], 2)
            host.setdefault("sideImages", []).append(item)
            for block, _ in neighbors:
                if block["kind"] == "body":
                    block["align"] = "left"
                    block["rightIndent"] = max(block.get("rightIndent", 0), inner - item["tab"] + 6)
        else:
            inline.append(item)
    for block in blocks:
        if "rightIndent" in block:
            allow_reflow(block["cells"][0]["runs"], inner - block["rightIndent"], block["indent"])
    blocks.extend([*inline, *tables])
    blocks.sort(key=lambda item: item["y"])
    return out_width, out_height, blocks
