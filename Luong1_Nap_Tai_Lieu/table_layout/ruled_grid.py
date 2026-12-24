"""Find ruled tables whose rules are faint, broken or few. / Tìm bảng có đường kẻ mờ, đứt hoặc ít hàng.

Fallback for document_core.scan_tables.detect_grid: one logical grid per table block,
columns from rails spanning the block and rows from rules crossing most of its width,
so partial rules inside merged cells never split a row.
Dự phòng cho detect_grid: mỗi khối bảng một lưới logic, cột từ đường dọc phủ khối,
hàng từ đường ngang cắt gần hết bề rộng, nên đường kẻ lẻ trong ô gộp không tách hàng.
"""
import cv2
import numpy as np
from PIL import Image, ImageChops, ImageOps

from document_core.scan_tables import ScannedGrid

RAIL = .06    # Shortest vertical rule, share of page height / Đường dọc ngắn nhất theo tỷ lệ chiều cao trang.
FULL = .6     # A row rule crosses this share of the table width / Đường ngang hàng phủ tỷ lệ bề rộng bảng này.
COVER = .5    # A column rail covers this share of the block height / Đường dọc cột phủ tỷ lệ chiều cao khối này.
WIDE = .4     # Narrowest table, share of page width / Bảng hẹp nhất theo tỷ lệ bề rộng trang.
NEAR = 15     # Pixels; rules closer than this are one rule / Điểm ảnh; hai đường gần hơn là một.
THIN = .004   # Thickest row rule, share of page height; text lines are taller / Đường ngang dày nhất theo tỷ lệ chiều cao trang; dòng chữ cao hơn.


def _masks(gray):
    """Long horizontal and vertical ink runs, small breaks bridged. / Nét mực dài ngang và dọc, đã nối chỗ đứt nhỏ."""
    height, width = gray.shape
    ink = cv2.adaptiveThreshold(255 - gray, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY, 25, -10)
    kernel = lambda w, h: cv2.getStructuringElement(cv2.MORPH_RECT, (w, h))
    # Vertical rules: bridge tiny gaps first so dashed rails survive the opening. Horizontal rules are not
    # pre-bridged, which would glue words of a text line into a fake rule; row profiles sum broken pieces anyway.
    # Đường dọc: nối khe nhỏ trước để đường đứt còn lại sau phép mở. Đường ngang không nối trước vì sẽ dán các
    # từ của dòng chữ thành đường giả; hồ sơ hàng vẫn cộng các mảnh đứt.
    horizontal = cv2.morphologyEx(ink, cv2.MORPH_OPEN, kernel(max(20, width // 40), 1))
    vertical = cv2.morphologyEx(cv2.morphologyEx(ink, cv2.MORPH_CLOSE, kernel(1, max(5, height // 200))),
                                cv2.MORPH_OPEN, kernel(1, max(20, height // 60)))
    # Faint scanned rules break into dashes; join them. / Đường kẻ mờ bị đứt thành nét gạch; nối lại.
    horizontal = cv2.morphologyEx(horizontal, cv2.MORPH_CLOSE, kernel(max(10, width // 60), 3))
    vertical = cv2.morphologyEx(vertical, cv2.MORPH_CLOSE, kernel(3, max(10, height // 60)))
    return horizontal > 0, vertical > 0


def _lines(profile, least):
    """Group positions reaching `least` into (centre, first, last). / Gom vị trí đạt ngưỡng thành (tâm, đầu, cuối)."""
    groups = []
    for i in np.flatnonzero(profile >= least):
        if groups and i - groups[-1][-1] <= NEAR:
            groups[-1].append(int(i))
        else:
            groups.append([int(i)])
    return [(round(sum(g) / len(g)), g[0], g[-1]) for g in groups]


def _rails(vertical, height):
    """Vertical rule segments with their covered rows; one x may hold rails of two stacked tables. / Đoạn đường dọc kèm hàng phủ; cùng một x có thể là đường dọc của hai bảng chồng nhau."""
    rails = []
    for x, first, last in _lines(vertical.sum(axis=0), RAIL * height):
        rows = vertical[:, max(0, first - 2):last + 3].any(axis=1)
        for _, top, bottom in _lines(rows.astype(np.int32), 1):
            # Gaps wider than NEAR end a segment (e.g. a heading between two tables). / Khoảng hở lớn hơn NEAR kết thúc đoạn (ví dụ tiêu đề giữa hai bảng).
            if bottom - top >= RAIL * height:
                segment = np.zeros_like(rows)
                segment[top:bottom + 1] = rows[top:bottom + 1]
                rails.append(dict(x=x, top=top, bottom=bottom, rows=segment))
    return rails


def _blocks(rails):
    """Split rails into table blocks that overlap vertically. / Chia đường dọc thành các khối bảng chồng theo chiều dọc."""
    blocks = []
    for rail in sorted(rails, key=lambda r: r['top']):
        if blocks and rail['top'] <= blocks[-1]['bottom'] + NEAR:
            blocks[-1]['rails'].append(rail)
            blocks[-1]['bottom'] = max(blocks[-1]['bottom'], rail['bottom'])
        else:
            blocks.append(dict(rails=[rail], top=rail['top'], bottom=rail['bottom']))
    return blocks


def _grid(block, horizontal, vertical, dark, width):
    """One logical grid for a block, or None. / Một lưới logic cho khối, hoặc None."""
    top, bottom = block['top'], block['bottom']
    span = bottom - top
    rails = sorted((r for r in block['rails'] if r['rows'][top:bottom + 1].sum() >= COVER * span),
                   key=lambda r: r['x'])
    if len(rails) < 3 or span < NEAR * 3:
        return None
    xs = [rails[0]['x']]
    for rail in rails[1:]:
        if rail['x'] - xs[-1] > NEAR * 2:
            xs.append(rail['x'])
    if len(xs) < 3 or xs[-1] - xs[0] < WIDE * width:
        return None
    # Rows: block edges plus rules that cross most of the table. / Hàng: mép khối cộng đường ngang cắt gần hết bảng.
    profile = horizontal[:, xs[0]:xs[-1]].sum(axis=1)
    ys = [top]
    thick = max(6, THIN * horizontal.shape[0])
    for y, first, last in _lines(profile[top - NEAR if top > NEAR else 0:bottom + NEAR], FULL * (xs[-1] - xs[0])):
        y += top - NEAR if top > NEAR else 0
        if top < y < bottom and y - ys[-1] > NEAR and last - first <= thick:
            ys.append(y)
    if bottom - ys[-1] > NEAR:
        ys.append(bottom)
    else:
        ys[-1] = bottom
    if len(ys) < 2:
        return None
    # Erase only dark pixels in narrow bands along the chosen rules, never letters (tall capitals pass the opening).
    # Chỉ xóa điểm ảnh tối trong dải hẹp dọc các đường đã chọn, không xóa chữ (chữ hoa cao vẫn lọt qua phép mở).
    band = max(3, round(THIN * horizontal.shape[0]))
    rule = np.zeros(horizontal.shape, np.uint8)
    for x in xs:
        rule[top:bottom + 1, max(0, x - band):x + band + 1] = 255
    for y in ys:
        rule[max(0, y - band):y + band + 1, xs[0]:xs[-1] + 1] = 255
    mask = ImageChops.multiply(Image.fromarray(rule), dark)
    return ScannedGrid(xs, ys, mask)


def ruled_grids(image):
    """Logical grids on a page, largest first. / Các lưới logic trên trang, lớn nhất trước."""
    gray_image = ImageOps.grayscale(image)
    gray = np.asarray(gray_image)
    height, width = gray.shape
    horizontal, vertical = _masks(gray)
    dark = gray_image.point([255 if index <= 221 else 0 for index in range(256)])
    grids = [g for b in _blocks(_rails(vertical, height)) if (g := _grid(b, horizontal, vertical, dark, width))]
    return sorted(grids, key=lambda g: (g.xs[-1] - g.xs[0]) * (g.ys[-1] - g.ys[0]), reverse=True)
