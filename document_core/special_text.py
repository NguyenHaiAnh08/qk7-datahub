"""Detect scan typography conservatively; use shared template matching. / Nhận diện kiểu chữ thận trọng bằng so khớp mẫu dùng chung."""
from PIL import ImageOps
from .layout_base import estimate_style


def scan_special_text(image, word, default=(False, False), grid=None):
    """Return bold, italic and underline flags for one recognized word. / Trả cờ đậm, nghiêng và gạch chân của một từ đã nhận dạng."""
    value, rect, confidence, _ = word[:4]
    x0, y0, x1, y1 = rect
    bold, italic = (estimate_style(image, [word[:4]], margin=.21)
                    if len(value) >= 4 and confidence >= 78 else default)
    height, width = y1 - y0, x1 - x0
    if width < 8 or height < 5:
        return bold, italic, False
    # Look below the glyphs for a thin, continuous stroke, not a table rail. / Tìm nét mảnh liên tục dưới chữ, không nhầm đường kẻ bảng.
    top = max(y0 + int(height * .8), 0)
    bottom = min(image.height, y1 + max(3, round(height * .24)))
    patch = ImageOps.grayscale(image.crop((max(0, x0), top, min(image.width, x1), bottom)))
    hits = []
    for y in range(patch.height):
        if grid and any(abs(top + y - rail) <= 3 for rail in grid.ys):
            continue
        row = patch.crop((0, y, patch.width, y + 1)).tobytes()
        if sum(pixel < 145 for pixel in row) >= .88 * patch.width:
            hits.append(y)
    underline = bool(hits) and len(hits) <= max(2, round(height * .16)) and hits[-1] - hits[0] == len(hits) - 1
    return bold, italic, underline
