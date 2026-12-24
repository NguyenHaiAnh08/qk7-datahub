"""Find ruled tables and separate grid lines from letters on scanned pages. / Tìm bảng có đường kẻ và tách lưới khỏi chữ trên bản quét."""

from dataclasses import dataclass
import re
from statistics import median

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps


def strokes(image, fraction):
    width = image.width
    pattern = re.compile(rb'\xff{%d,}' % max(28, int(width * fraction)))
    raw = image.tobytes()
    lines = []
    for y in range(image.height):
        longest = max(pattern.finditer(raw[y * width:(y + 1) * width]),
                      key=lambda match: match.end() - match.start(), default=None)
        if longest:
            lines.append((y, longest.start(), longest.end()))
    clusters = []
    for line in lines:
        if clusters and line[0] - clusters[-1][-1][0] <= 2:
            clusters[-1].append(line)
        else:
            clusters.append([line])
    return [(round(median(line[0] for line in cluster)),
             min(line[1] for line in cluster), max(line[2] for line in cluster))
            for cluster in clusters if len(cluster) >= 2]


@dataclass
class ScannedGrid:
    xs: list
    ys: list
    mask: Image.Image
    header_cells: tuple = ()

    def cells(self):
        rails = self.ys[1:] if self.header_cells else self.ys
        cells = [(left, top, right, bottom)
                 for top, bottom in zip(rails, rails[1:])
                 for left, right in zip(self.xs, self.xs[1:])]
        return [*self.header_cells, *cells]

    def clean(self, image):
        return Image.composite(Image.new(image.mode, image.size, "white"), image, self.mask)


def split_score_header(ink, xs, top, bottom):
    """Detect a partial horizontal divider above two or more subcolumns. / Phát hiện đường ngang chia một phần phía trên ít nhất hai cột con."""
    height = bottom - top
    if height < 32:
        return None
    start, end = top + height // 5, bottom - height // 5
    bands = {}
    for column, (left, right) in enumerate(zip(xs, xs[1:])):
        if right - left < 12:
            continue
        area = ink.crop((left + 3, start, right - 3, end))
        width = area.width
        pixels = area.tobytes()
        for index in range(area.height):
            if pixels[index * width:(index + 1) * width].count(255) >= width * .96:
                bands.setdefault(column, set()).add(start + index)
    for first, rows in bands.items():
        for y in sorted(rows):
            stop = first + 1
            while any(abs(row - y) <= 2 for row in bands.get(stop, ())):
                stop += 1
            if stop == first + 1:
                continue
            for x in xs[first + 1:stop]:
                above = ink.crop((x - 3, top + 4, x + 4, y - 4)).getprojection()[1]
                below = ink.crop((x - 3, y + 4, x + 4, bottom - 4)).getprojection()[1]
                if not above or not below or sum(above) > len(above) * .90 or sum(below) < len(below) * .90:
                    break
            else:
                return y, first, stop
    return None


def reconnect_horizontal(ink, rows, candidates, rails):
    """Recover rules interrupted by ink gaps, using the spaces between each pair of columns. / Khôi phục đường kẻ ngang đứt bằng khoảng trống giữa từng cặp cột."""
    top, bottom = rows[0][0], rows[-1][0]
    found = list(rows)
    for y, _, _ in candidates:
        if not top < y < bottom or any(abs(y - line) < 8 for line, _, _ in found):
            continue
        for left, right in zip(rails, rails[1:]):
            inset = min(4, (right - left) // 4)
            band = ink.crop((left + inset, y - 3, right - inset, y + 4))
            if sum(band.getprojection()[0]) < band.width * .82:
                break
        else:
            found.append((y, rails[0], rails[-1]))
    return sorted(found)


def reconnect_vertical(ink, columns, candidates, rails):
    """Recover interrupted vertical rules using the same cross-band test. / Khôi phục đường kẻ dọc đứt bằng cùng phép kiểm tra dải cắt."""
    if len(columns) < 2 or len(rails) < 2:
        return list(columns)
    return reconnect_horizontal(ink.transpose(Image.Transpose.TRANSPOSE), columns, candidates, rails)


def detect_grid(image, *, short=False):
    """Ruled grid of a scanned page; short=True also accepts a table with only a few ruled rows, e.g. one long cell filling the page. / Lưới kẻ của trang quét; short=True nhận cả bảng ít đường ngang, ví dụ một ô dài kín trang."""
    least = 2 if short else 5      # Ruled rows required / Số đường ngang tối thiểu.
    rail = .05 if short else .25   # Vertical rule length as share of page height / Độ dài đường dọc theo tỷ lệ chiều cao trang.
    tall = .05 if short else .28   # Table height as share of page height / Chiều cao bảng theo tỷ lệ trang.
    gray = ImageOps.grayscale(image)
    thumb = gray.copy()
    thumb.thumbnail((1250, 1250), Image.Resampling.LANCZOS)
    px, py = image.width / thumb.width, image.height / thumb.height
    ink = thumb.point([255 if index < 183 else 0 for index in range(256)])
    joined = ink.filter(ImageFilter.MaxFilter(5))
    horizontal = strokes(joined, .27)
    vertical = strokes(joined.transpose(Image.Transpose.TRANSPOSE), rail)
    # Prefer the common long horizontal span over unrelated page-edge strokes. A real grid must also have vertical rails spanning its row band. / Ưu tiên đường ngang dài chung; lưới thật còn cần đường dọc phủ dải hàng.

    if len(horizontal) >= least:
        typical_left = median(row[1] for row in horizontal)
        typical_right = median(row[2] for row in horizontal)
        tolerance = max(8, (typical_right - typical_left) * .035)
        consistent = [r for r in horizontal if abs(r[1]-typical_left) <= tolerance
                      and abs(r[2]-typical_right) <= tolerance]
        if len(consistent) >= least:
            top, bottom = consistent[0][0], consistent[-1][0]
            interior = [r for r in vertical if typical_left-tolerance <= r[0] <= typical_right+tolerance
                        and min(r[2],bottom)-max(r[1],top) >= .85*(bottom-top)]
            if len(interior) >= 3:
                vertical, horizontal = interior, consistent
    if not 2 <= len(vertical) <= 16 or len(horizontal) < least:
        return None
    x0, x1 = vertical[0][0], vertical[-1][0]
    if x1 - x0 < thumb.width * .40:
        return None
    # Use long horizontal rails as evidence for interrupted interior columns. / Dùng đường ngang dài làm bằng chứng cho cột bên trong bị đứt.
    seed_rows = [y for y, start, end in horizontal if start <= x0 + 8 and end >= x1 - 8]
    if len(seed_rows) >= 2:
        vertical = reconnect_vertical(joined, vertical,
                                      strokes(joined.transpose(Image.Transpose.TRANSPOSE), .08), seed_rows)
    if not 3 <= len(vertical) <= 16:
        return None
    middle_x = [x for x, _, _ in vertical]
    largest = max(zip(middle_x, middle_x[1:]), key=lambda span: span[1] - span[0])
    left, right = largest
    if len(vertical) <= 4 and right - left < (x1 - x0) * .19:
        return None
    top = max(vertical[0][1], vertical[-1][1]) - 10
    bottom = min(vertical[0][2], vertical[-1][2]) + 10
    edge = max(8, (x1 - x0) * .035)
    rows = [(y, start, end) for y, start, end in horizontal
            if top <= y <= bottom and start <= x0 + edge and end >= x1 - edge]
    if len(rows) < least or rows[-1][0] - rows[0][0] < tall * thumb.height:
        return None
    inner = [x for x, _, _ in vertical]
    # Discard rails that are too close to be separate columns on a portable scan. / Loại đường quá gần nhau để tạo hai cột riêng trên bản quét cầm tay.
    if min(b - a for a, b in zip(inner, inner[1:])) < 8:
        return None
    rows = reconnect_horizontal(joined, rows, strokes(joined, .08), inner)
    xs = [round(x * px) for x in inner]
    ys = [round(y * py) for y, _, _ in rows]
    mask = Image.new("L", image.size)
    draw = ImageDraw.Draw(mask)
    for y, start, end in rows:
        draw.line((round(start * px), round(y * py), round(end * px), round(y * py)),
                  fill=255, width=round(5 * py))
    for x, start, end in vertical:
        draw.line((round(x * px), round(start * py), round(x * px), round(end * py)),
                  fill=255, width=round(5 * px))
    header_cells = ()
    header = split_score_header(joined, inner, rows[0][0], rows[1][0])
    if header:
        y, first, stop = header
        middle = round(y * py)
        upper, lower = ys[:2]
        header_cells = (
            (xs[first], upper, xs[stop], middle),
            *((left, middle, right, lower) if first <= col < stop else (left, upper, right, lower)
              for col, (left, right) in enumerate(zip(xs, xs[1:]))),
        )
        draw.line((xs[first], middle, xs[stop], middle), fill=255, width=round(5 * py))
    # Remove only dark marks in the narrow bands, keeping paper elsewhere. / Chỉ xóa dấu tối trong dải hẹp, giữ nền giấy ở nơi khác.
    dark = gray.point([255 if index <= 221 else 0 for index in range(256)])
    mask = ImageChops.multiply(mask, dark)
    return ScannedGrid(xs, ys, mask, header_cells)
