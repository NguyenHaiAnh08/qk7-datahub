"""Render the whole printed line around a region from the original PDF, upright and with a way back to page space.
Kết xuất nguyên dòng in quanh một vùng từ PDF gốc, đã nắn thẳng và có đường quy đổi về tọa độ trang.

A crop cut tight around one word loses accents and context; a skewed line mixes with its neighbours. Rendering the
line with a margin and turning it back fixes both, and words are then kept only where the region really is.
Ảnh cắt sát một từ làm mất dấu và ngữ cảnh; dòng nghiêng lẫn sang dòng bên. Kết xuất cả dòng có lề rồi xoay thẳng xử lý
được cả hai, sau đó chỉ giữ từ nằm đúng trong vùng cần đọc.
"""
from collections import namedtuple
from math import cos, radians, sin, tan
from threading import Lock

import numpy as np
from PIL import Image

from document_core.scan_cleanup import normalize_paper

# One printed line is at most this tall. / Một dòng in cao tối đa chừng này (point).
LINE_POINTS = 30.
SIDE = .03                 # Page margin left out of a whole-line crop. / Lề trang bỏ ra khỏi ảnh cả dòng.
PAD_X, PAD_Y = 8., 4.      # Paper kept around the ink, in points. / Giấy chừa quanh nét chữ (point).
# MuPDF must not render from two threads at once. / MuPDF không được kết xuất từ hai luồng cùng lúc.
RENDER = Lock()

Strip = namedtuple('Strip', 'image bounds place')


def _white_row(ink, start, stop):
    """Middle of the emptiest band of rows in [start, stop). / Giữa dải hàng ít mực nhất trong [start, stop)."""
    rows = ink[start:stop]
    if len(rows) < 3:
        return None
    low = int(rows.argmin())
    quiet = rows <= rows[low]+.05*(ink.max()-rows[low])
    first = last = low
    while first > 0 and quiet[first-1]:
        first -= 1
    while last+1 < len(rows) and quiet[last+1]:
        last += 1
    return start+(first+last)//2


def _between_lines(image, left, right, zoom, single):
    """Rows (top, bottom) that cut in the white between lines, so no half line of a neighbour stays in the crop.
    Hàng (trên, dưới) cắt đúng khe trắng giữa các dòng, để ảnh không dính nửa dòng bên cạnh.

    Sliced neighbours are what makes Tesseract merge or drop the line. / Nửa dòng dính vào chính là thứ khiến Tesseract gộp hoặc bỏ dòng."""
    gray = 255.-np.asarray(normalize_paper(image).convert('L'), np.float32)[:, max(0, left):max(left+1, right)]
    if not gray.size:
        return 0, image.height
    kernel = np.ones(3)/3
    ink = np.convolve(gray.mean(1), kernel, 'same')
    reach = int(image.height*.42) if single else min(int(image.height*.42), int((PAD_Y+LINE_POINTS*.4)*zoom))
    top, bottom = _white_row(ink, 0, reach), _white_row(ink, image.height-reach, image.height)
    return top or 0, bottom or image.height


def page_angle(page):
    """Skew of the printed text in degrees, 0 when upright. / Độ nghiêng của chữ in theo độ, 0 khi thẳng."""
    from document_core.beautify import straighten
    with RENDER:
        pix = page.get_pixmap(dpi=100, alpha=False)
    return float(straighten(Image.frombytes('RGB', (pix.width, pix.height), pix.samples), exact_angle=True)[1])


def render_strip(page, part, zoom, angle=0., whole_line=True, clean=None, exact=False):
    """Render `part` (page points). `place` maps a pixel box of the image to page points.
    Kết xuất `part` (point trên trang). `place` quy đổi khung pixel của ảnh về point trên trang.
    `exact` keeps a table cell inside its own rules. / `exact` giữ ô bảng trong đúng đường kẻ của nó."""
    import pymupdf
    page_rect = page.rect
    pad_x, pad_y, angle = (0., 0., 0.) if exact else (PAD_X, PAD_Y, angle)
    x0, x1 = part.x0-pad_x, part.x1+pad_x
    if whole_line and not exact and part.height <= LINE_POINTS:
        x0, x1 = min(x0, page_rect.width*SIDE), max(x1, page_rect.width*(1-SIDE))
    cx, cy = (part.x0+part.x1)/2, (part.y0+part.y1)/2
    # Extra height so that the turned line is not cut at its ends. / Thêm chiều cao để dòng sau khi xoay không bị cắt ở hai đầu.
    slack = abs(tan(radians(angle)))*max(cx-x0, x1-cx)
    clip = pymupdf.Rect(x0, part.y0-pad_y-slack, x1, part.y1+pad_y+slack) & page_rect
    with RENDER:
        pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), clip=clip, alpha=False)
    image = Image.frombytes('RGB', (pix.width, pix.height), pix.samples)
    left, top = pix.x/zoom, pix.y/zoom
    if clean:
        width, height = page_rect.width, page_rect.height
        image = clean(image, [left/width, top/height, (left+pix.width/zoom)/width, (top+pix.height/zoom)/height])
    centre = ((cx-left)*zoom, (cy-top)*zoom)
    cut = 0
    if angle:
        image = image.rotate(angle, Image.Resampling.BICUBIC, center=centre, fillcolor='white')
        cut = max(0, int(centre[1]-(part.height/2+pad_y)*zoom))
        image = image.crop((0, cut, image.width, min(image.height, int(centre[1]+(part.height/2+pad_y)*zoom)+1)))
    if not exact:
        first, last = _between_lines(image, int((part.x0-left)*zoom), int((part.x1-left)*zoom), zoom, part.height <= LINE_POINTS)
        image, cut = image.crop((0, first, image.width, last)), cut+first
    turn, lift = cos(radians(angle)), sin(radians(angle))

    def place(box):
        """Undo the turn, then the crop. / Hoàn lại phép xoay rồi phép cắt."""
        points = []
        for x, y in ((box[0], box[1]), (box[2], box[1]), (box[0], box[3]), (box[2], box[3])):
            dx, dy = x-centre[0], y+cut-centre[1]
            points.append((left+(centre[0]+dx*turn-dy*lift)/zoom, top+(centre[1]+dx*lift+dy*turn)/zoom))
        mid_x, mid_y = sum(p[0] for p in points)/4, sum(p[1] for p in points)/4
        # Turning a box only moves it; its size stays that of the word. / Xoay khung chỉ dời chỗ; kích thước vẫn là của từ.
        w, h = (box[2]-box[0])/zoom, (box[3]-box[1])/zoom
        return [mid_x-w/2, mid_y-h/2, mid_x+w/2, mid_y+h/2]
    return Strip(image, part, place)
