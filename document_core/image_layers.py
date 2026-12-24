"""Split a page raster into text, watermark, red seal and signature layers.
Tách ảnh trang thành lớp chữ, watermark, dấu mộc đỏ và chữ ký.

Only coloured or faint pixels are removed; dark printed ink is always kept,
so black text stamped over by a seal survives.
Chỉ bỏ điểm ảnh màu hoặc mờ; mực in đậm luôn được giữ, kể cả chữ đen nằm dưới dấu.
"""
import cv2
import numpy as np

# HSV thresholds on OpenCV's 0-180 hue scale / Ngưỡng HSV theo thang màu 0-180 của OpenCV.
RED_HUE, BLUE_HUE = ((0, 12), (160, 180)), (95, 135)
MIN_SATURATION, MIN_VALUE = 70, 70
DARK_INK = 110          # gray level kept as printed text / mức xám coi là chữ in
FAINT_BAND = (150, 236)  # gray band of a light watermark / dải xám của watermark mờ
PRINTED_INK = 190       # soft print reaches this level / chữ in mờ vẫn đạt mức này
MIN_WATERMARK = .001    # page share of faint strokes away from print / tỷ lệ nét mờ nằm xa chữ in trên trang
STROKE = .006           # watermark strokes are thicker than this share of the width / nét watermark dày hơn tỷ lệ này của bề rộng
MIN_LIFT = 18           # watermark stroke contrast over paper / độ tương phản nét watermark so với nền
MAX_REMOVED = .45       # skip cleaning if it would erase most ink / bỏ qua nếu xóa quá nhiều mực


def _hue_mask(hsv, ranges):
    # Saturated pixels inside the given hue ranges / Điểm ảnh bão hòa trong các dải màu.
    h, s, v = cv2.split(hsv)
    hue = np.zeros(h.shape, bool)
    for low, high in ranges:
        hue |= (h >= low) & (h <= high)
    return hue & (s >= MIN_SATURATION) & (v >= MIN_VALUE)


def _tint(hsv, ranges):
    # Pale fringe of coloured ink, used only inside a found mark / Viền nhạt của mực màu, chỉ dùng trong vùng dấu đã tìm.
    h, s, v = cv2.split(hsv)
    hue = np.zeros(h.shape, bool)
    for low, high in ranges:
        hue |= (h >= low) & (h <= high)
    return hue & (s >= 25) & (v >= 120)


def _components(mask, min_side):
    """Bounding boxes of closed colour blobs / Khung bao các cụm màu sau khi nối nét."""
    size = max(3, int(min_side*.08)) | 1
    closed = cv2.morphologyEx(mask.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((size, size), np.uint8))
    count, _, stats, _ = cv2.connectedComponentsWithStats(closed, 8)
    return [tuple(int(v) for v in stats[i][:4]) for i in range(1, count)]


def _normal(box, width, height):
    x, y, w, h = box
    return [round(x/width, 4), round(y/height, 4), round((x+w)/width, 4), round((y+h)/height, 4)]


def find_seals(rgb):
    """Red seals: compact, roughly round blobs at least ~1.8 cm wide.
    Dấu đỏ: cụm đỏ gọn, gần tròn, rộng khoảng từ 1,8 cm trở lên.
    """
    height, width = rgb.shape[:2]
    mask = _hue_mask(cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV), RED_HUE)
    side = .08*width
    seals = []
    for box in _components(mask, side):
        x, y, w, h = box
        # A seal cut by the page edge keeps only its long side / Dấu bị mép trang cắt chỉ còn cạnh dài.
        margin = .025*width
        edge = x <= margin or y <= margin or x+w >= width-margin or y+h >= height-margin
        # Round seals and rectangular "received" stamps (up to ~2.6:1). / Dấu tròn và dấu "đến" chữ nhật (tới khoảng 2,6:1).
        if max(w, h) < side or (not edge and (min(w, h) < side or not .4 <= w/h <= 2.6)): continue
        # Red titles are wide strips, seals fill a ring or disc / Tiêu đề đỏ là dải dài, dấu là vòng tròn.
        if mask[y:y+h, x:x+w].mean() < .04: continue
        seals.append(_normal(box, width, height))
    return _merge(seals)


def _framed(mask, band, share=.8):
    """At least three sides of the box are a coloured frame line, as on a stamp; text lines never are.
    Ít nhất ba cạnh của khung là đường viền màu như con dấu; dòng chữ không bao giờ như vậy."""
    sides = (mask[:band].any(0), mask[-band:].any(0), mask[:, :band].any(1), mask[:, -band:].any(1))
    return sum(side.mean() >= share for side in sides) >= 3


def find_stamps(rgb, seals=()):
    """Red framed stamps of any size or shape ("ĐẾN", "MẬT", "KHẨN"), often printed over body text.
    Only their red pixels are removed later, so black text under them is kept.
    Dấu đỏ có khung với mọi cỡ và hình ("ĐẾN", "MẬT", "KHẨN"), hay đè lên thân văn bản.
    Về sau chỉ xóa điểm ảnh đỏ, nên chữ đen bên dưới vẫn giữ."""
    height, width = rgb.shape[:2]
    mask = _hue_mask(cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV), RED_HUE)
    stamps = []
    for x, y, w, h in _components(mask, .03*width):
        # Require a hollow frame at small scales to avoid erasing glyphs or underlines.
        # Khung nhỏ phải có ruột rỗng để không xóa ký tự hoặc gạch chân.
        if min(w, h) < 7: continue
        box = _normal((x, y, w, h), width, height)
        if any(box[0] >= s[0] and box[1] >= s[1] and box[2] <= s[2] and box[3] <= s[3] for s in seals): continue
        local = mask[y:y+h, x:x+w]
        band = max(2, int(min(w, h)*.04))
        if min(w,h) < .012*height or max(w,h) < .03*width:
            corners = [local[i, j] for i in (slice(0,band),slice(-band,None))
                       for j in (slice(0,band),slice(-band,None))]
            if not all(c.any() for c in corners) or local.mean() > .9: continue
        if not _framed(local, band): continue
        stamps.append(box)
    return _merge(stamps)


def _merge(boxes):
    # Rings of one seal become one box / Các vòng của một dấu gộp thành một khung.
    merged = []
    for b in sorted(boxes, key=lambda v: -(v[2]-v[0])*(v[3]-v[1])):
        outer = next((m for m in merged if b[0] < m[2] and m[0] < b[2] and b[1] < m[3] and m[1] < b[3]), None)
        if outer is None: merged.append(list(b))
        else: outer[:] = [min(outer[0], b[0]), min(outer[1], b[1]), max(outer[2], b[2]), max(outer[3], b[3])]
    return merged


def find_signatures(rgb):
    """Coloured handwriting: sparse blue strokes larger than a text line.
    Chữ ký màu: nét xanh thưa, lớn hơn một dòng chữ.
    """
    height, width = rgb.shape[:2]
    mask = _hue_mask(cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV), (BLUE_HUE,))
    side = .04*width
    found = []
    for box in _components(mask, side):
        x, y, w, h = box
        if w < side or h < .4*side: continue
        density = mask[y:y+h, x:x+w].mean()
        if .005 <= density <= .35: found.append(_normal(box, width, height))
    return found


def _finders(gray):
    """QR finder squares: a dark square holding a ring and a core. / Ô định vị QR: ô vuông tối chứa vòng và lõi."""
    height, width = gray.shape
    mask = ((gray < 170)*255).astype(np.uint8)
    contours, hierarchy = cv2.findContours(mask, cv2.RETR_TREE, cv2.CHAIN_APPROX_SIMPLE)
    found = []
    if hierarchy is None: return found
    for i, contour in enumerate(contours):
        x, y, w, h = cv2.boundingRect(contour)
        if not .004*width <= w <= .08*width or not .8 <= w/h <= 1.25 or cv2.contourArea(contour) < .75*w*h:
            continue
        depth, child = 0, hierarchy[0][i][2]
        while child != -1:
            depth, child = depth+1, hierarchy[0][child][2]
        if depth >= 2: found.append((x, y, w, h))
    return found


def find_codes(rgb):
    """QR codes, including coloured ones with a logo. / Mã QR, kể cả mã màu có logo ở giữa."""
    from itertools import combinations, permutations
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    height, width = gray.shape
    codes = []
    for trio in combinations(_finders(gray), 3):
        size = sum(t[2] for t in trio)/3
        if max(t[2] for t in trio) > 1.35*min(t[2] for t in trio): continue
        # Three finders form an L: one corner, one beside it, one below it. / Ba ô định vị tạo hình chữ L.
        for corner, side, below in permutations(trio):
            across, down = abs(side[0]-corner[0]), abs(below[1]-corner[1])
            if (abs(side[1]-corner[1]) < .5*size and abs(below[0]-corner[0]) < .5*size
                    and 1.8*size <= across <= 25*size and 1.8*size <= down <= 25*size and abs(across-down) < 1.5*size):
                xs = [v for t in trio for v in (t[0], t[0]+t[2])]
                ys = [v for t in trio for v in (t[1], t[1]+t[3])]
                # Include the frame often printed around a code. / Gồm cả khung trang trí thường in quanh mã.
                pad_x, pad_y = .3*(max(xs)-min(xs)), .3*(max(ys)-min(ys))
                left, top = max(0, min(xs)-pad_x), max(0, min(ys)-pad_y)
                right, bottom = min(width, max(xs)+pad_x), min(height, max(ys)+pad_y)
                codes.append(_normal((left, top, right-left, bottom-top), width, height))
                break
    return _merge(codes)


def _paper(gray):
    # Local paper level: max filter on a quarter-size copy, so folds and shading follow the paper.
    # Mức nền giấy cục bộ: lọc max trên bản thu nhỏ, để nếp gấp và bóng mờ đi theo nền giấy.
    small = cv2.resize(gray, (max(1, gray.shape[1]//4), max(1, gray.shape[0]//4)), interpolation=cv2.INTER_AREA)
    small = cv2.dilate(small, np.ones((15, 15), np.uint8))
    return cv2.blur(cv2.resize(small, (gray.shape[1], gray.shape[0]), interpolation=cv2.INTER_LINEAR), (9, 9))


def _faint(rgb, gray=None, hsv=None):
    """Light gray strokes standing out from the local paper, away from printed ink.
    Nét xám nhạt nổi trên nền giấy cục bộ, không sát chữ in; bóng gấp giấy không tính."""
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY) if gray is None else gray
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV) if hsv is None else hsv
    lift = _paper(gray).astype(np.int16)-gray
    return ((gray >= FAINT_BAND[0]) & (gray <= FAINT_BAND[1]) & (lift >= MIN_LIFT)
            & (hsv[..., 1] < 60) & ~_near_dark(gray))


def _watermark_strokes(rgb, page_width):
    """Thick faint strokes on bare paper. Soft or noisy scans surround printed glyphs with gray too, and erasing that
    halo erases tone marks, so ink near a glyph is never evidence and grain is opened away.
    Nét mờ dày trên giấy trống. Bản quét mờ hoặc nhiễu cũng tạo viền xám quanh chữ in, xóa viền đó là xóa dấu thanh,
    nên mực sát chữ không bao giờ là bằng chứng và hạt nhiễu bị loại bằng phép mở."""
    gray = cv2.medianBlur(cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY), 5)
    faint = _faint(rgb, gray) & ~_near_dark(gray, max(2, int(.004*page_width)), PRINTED_INK)
    side = max(3, int(STROKE*page_width))
    return cv2.morphologyEx(faint.astype(np.uint8), cv2.MORPH_OPEN, np.ones((side, side), np.uint8)).astype(bool)


def has_watermark(rgb):
    """Large faint glyphs, not gray paper, a shaded cell or the halo of soft print.
    Chữ mờ cỡ lớn, không phải nền giấy xám, ô tô bóng hay viền của chữ in mờ.
    """
    faint = _faint(rgb)
    share = faint.mean()
    # Gray paper covers most of the page / Nền giấy xám phủ gần hết trang.
    if not .02 <= share <= .40: return False
    width = rgb.shape[1]
    if _watermark_strokes(rgb, width).mean() < MIN_WATERMARK: return False
    large = [b for b in _components(faint, .15*width) if b[2] >= .15*width or b[3] >= .15*width]
    # Watermark strokes are sparse inside their box / Nét watermark thưa trong khung bao.
    return any(faint[y:y+h, x:x+w].mean() < .5 for x, y, w, h in large)


def _watermark_pixels(rgb, gray, hsv, page_width):
    """Faint pixels around real watermark strokes only. / Chỉ các điểm mờ quanh nét watermark thật."""
    strokes = _watermark_strokes(rgb, page_width).astype(np.uint8)
    # Bridge one text line so strokes crossing print are followed through it. / Bắc qua một dòng chữ để theo nét watermark đi xuyên chữ in.
    side = max(3, int(.04*page_width)) | 1
    zone = cv2.morphologyEx(strokes, cv2.MORPH_CLOSE, np.ones((side, side), np.uint8))
    grow = 2*max(3, int(2*STROKE*page_width))+1
    zone = cv2.dilate(zone, np.ones((grow, grow), np.uint8)).astype(bool)
    return _faint(rgb, gray, hsv) & zone


def _near_dark(gray, radius=2, level=DARK_INK):
    # Anti-aliased edges of printed text / Viền khử răng cưa của chữ in.
    dark = (gray < level).astype(np.uint8)
    return cv2.dilate(dark, np.ones((2*radius+1, 2*radius+1), np.uint8)).astype(bool)


def _pixel_box(box, width, height, pad=.01):
    return (max(0, int((box[0]-pad)*width)), max(0, int((box[1]-pad)*height)),
            min(width, int((box[2]+pad)*width)+1), min(height, int((box[3]+pad)*height)+1))


def clean(rgb, marks, offset=(0., 0., 1., 1.), guard=True):
    """Return an OCR copy without seal, signature and watermark pixels.
    Trả bản sao để OCR, đã bỏ điểm ảnh dấu, chữ ký và watermark.

    `offset` is the crop's page box so page-level marks map into a crop; crops skip
    the guard because the page-level decision was already made.
    `offset` là khung ảnh cắt trên trang; ảnh cắt bỏ qua kiểm tra an toàn vì đã quyết ở cấp trang.
    """
    out = rgb.copy()
    height, width = rgb.shape[:2]
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    remove = np.zeros((height, width), bool)
    ox, oy, ow, oh = offset[0], offset[1], offset[2]-offset[0], offset[3]-offset[1]
    for kind, ranges in (('seals', RED_HUE), ('stamps', RED_HUE), ('signatures', (BLUE_HUE,))):
        colour = _hue_mask(hsv, ranges) | _tint(hsv, ranges)
        for box in marks.get(kind, []):
            local = [(box[0]-ox)/ow, (box[1]-oy)/oh, (box[2]-ox)/ow, (box[3]-oy)/oh]
            if local[2] <= 0 or local[3] <= 0 or local[0] >= 1 or local[1] >= 1: continue
            x0, y0, x1, y1 = _pixel_box(local, width, height)
            remove[y0:y1, x0:x1] |= colour[y0:y1, x0:x1]
    ink = gray < FAINT_BAND[1]
    # Colour removal erasing most ink means a colour-printed page, not a seal. / Xóa màu mất phần lớn mực nghĩa là trang in màu, không phải dấu.
    if guard and ink.any() and remove.sum() > MAX_REMOVED*ink.sum():
        return rgb
    # A page whose text itself is faint keeps its gray band. / Trang có chữ vốn mờ thì giữ dải xám.
    if marks.get('watermark') and (not guard or (gray < DARK_INK).mean() >= .002):
        remove |= _watermark_pixels(rgb, gray, hsv, width/ow)
    # A code is an image, never text: blank its whole box. / Mã là ảnh, không phải chữ: xóa trắng cả khung.
    for box in marks.get('codes', []):
        local = [(box[0]-ox)/ow, (box[1]-oy)/oh, (box[2]-ox)/ow, (box[3]-oy)/oh]
        if local[2] <= 0 or local[3] <= 0 or local[0] >= 1 or local[1] >= 1: continue
        x0, y0, x1, y1 = _pixel_box(local, width, height, pad=.004)
        remove[y0:y1, x0:x1] = True
    out[remove] = 255
    return out


def analyze(rgb, red_ink=True):
    """Detect every layer on a full page / Dò mọi lớp trên cả trang.
    `red_ink=False` turns off red seals and frames. / Tắt lọc dấu đỏ và khung đỏ."""
    seals = find_seals(rgb) if red_ink else []
    return dict(seals=seals, stamps=find_stamps(rgb, seals) if red_ink else [], signatures=find_signatures(rgb),
                watermark=bool(has_watermark(rgb)), codes=find_codes(rgb))
