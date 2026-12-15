"""Đọc bảng có đường kẻ trong trang quét: tìm đường kẻ -> tách ô -> OCR từng ô -> bảng Markdown.

Chỉ làm việc với bảng có đường kẻ. Bảng không kẻ được đọc như văn bản thường.
"""
import cv2
import numpy as np
import pymupdf

from loc_canh_bao import loc_canh_bao
from sap_dong import ocr_words, rows, segments


def render(page, dpi):
    pix = page.get_pixmap(dpi=dpi, colorspace=pymupdf.csGRAY)
    return np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width).copy()


def ocr_image(gray, tessdata, dpi, sort=True):
    """OCR một ảnh xám bằng Tesseract (qua PyMuPDF). Trả về danh sách dòng."""
    h, w = gray.shape
    rgb = cv2.cvtColor(gray, cv2.COLOR_GRAY2RGB)  # pdfocr_tobytes trả rỗng với ảnh xám
    pix = pymupdf.Pixmap(pymupdf.csRGB, w, h, rgb.tobytes(), False)
    pix.set_dpi(dpi, dpi)
    with loc_canh_bao():
        data = pix.pdfocr_tobytes(language="vie+eng", tessdata=tessdata)
    with pymupdf.open("pdf", data) as doc:
        if sort:  # sắp theo dòng Tesseract đã nhận, tránh trộn hai dòng
            text = "\n".join(rows(segments(doc[0], ocr_words(doc[0]))))
        else:
            found = {}
            for *_, word, block, line, _ in ocr_words(doc[0]):
                found.setdefault((block, line), []).append(word)
            text = "\n".join(" ".join(words) for words in found.values())
    return [line.strip() for line in text.splitlines() if line.strip()]


# Đường kẻ trong bản quét có khi là nét xám nhạt: ngưỡng Otsu (theo chữ đen) làm đứt nét, các ô dính vào nhau.
# Các số này chỉ dùng để tìm đường kẻ, ảnh đưa vào đọc chữ không đổi.
LINE_GRAY = 235  # lượt dò nét nhạt: xám tối hơn mức này được coi là mực
LINE_THICKEN = 3  # làm dày nét theo chiều vuông góc (điểm ảnh) để đường hơi nghiêng vẫn liền
SOLID = 15  # mảng xám đặc rộng hơn chừng này (hình ảnh, nền tô) không phải đường kẻ


def line_masks(gray, dpi, faint=False):
    ink = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)[1]
    # đường kẻ phải dài ít nhất khoảng 0,4 inch, dài hơn mọi nét chữ
    k = max(20, int(dpi * 0.4))
    rect = lambda w, h: cv2.getStructuringElement(cv2.MORPH_RECT, (w, h))
    across, down = ink, ink
    if faint:
        soft = (gray < LINE_GRAY).astype(np.uint8) * 255
        soft = cv2.subtract(soft, cv2.morphologyEx(soft, cv2.MORPH_OPEN, rect(SOLID, SOLID)))
        soft = cv2.bitwise_or(ink, soft)
        across = cv2.dilate(soft, rect(1, LINE_THICKEN))
        down = cv2.dilate(soft, rect(LINE_THICKEN, 1))
    horizontal = cv2.morphologyEx(across, cv2.MORPH_OPEN, rect(k, 1))
    vertical = cv2.morphologyEx(down, cv2.MORPH_OPEN, rect(1, k))
    return ink, horizontal, vertical


def grid_tables(gray, dpi, faint):
    """Một lượt dò bảng. Trả về [(khung bảng, [khung ô, ...]), ...]. Khung = (x, y, w, h)."""
    _, horizontal, vertical = line_masks(gray, dpi, faint)
    grid = cv2.dilate(cv2.bitwise_or(horizontal, vertical), np.ones((3, 3), np.uint8))
    tables = []
    for contour in cv2.findContours(grid, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0]:
        x, y, w, h = cv2.boundingRect(contour)
        if w < gray.shape[1] * 0.3 or h < dpi * 0.4:
            continue
        inside = cv2.bitwise_not(grid[y:y + h, x:x + w])
        count, _, stats, _ = cv2.connectedComponentsWithStats(inside, connectivity=4)
        cells = []
        for i in range(1, count):
            cx, cy, cw, ch, area = stats[i]
            if cw < dpi * 0.08 or ch < dpi * 0.08 or area < 0.6 * cw * ch:
                continue  # vụn hoặc vùng không phải hình chữ nhật (nền ngoài bảng)
            cells.append((x + cx, y + cy, cw, ch))
        if len(cells) >= 4:
            tables.append(((x, y, w, h), cells))
    return tables


def find_tables(gray, dpi):
    """Trả về [(khung bảng, [khung ô, ...]), ...] sắp từ trên xuống. Khung = (x, y, w, h).

    Lượt dò nét nhạt chỉ được chia nhỏ thêm ô của bảng đã tìm thấy, không tạo bảng mới và không làm bớt ô.
    """
    tables = grid_tables(gray, dpi, False)
    if tables:
        finer = grid_tables(gray, dpi, True)
        near = dpi * 0.1
        for i, (box, cells) in enumerate(tables):
            for other, more in finer:
                if len(more) > len(cells) and all(abs(a - b) <= near for a, b in zip(box, other)):
                    tables[i] = (other, more)
    return sorted(tables, key=lambda t: t[0][1])


def is_cross(ink):
    """Ô chỉ có một dấu 'x'? Tesseract thường bỏ qua ký tự đơn lẻ nên nhận bằng hình dạng."""
    points = cv2.findNonZero(ink)
    if points is None:
        return False
    x, y, w, h = cv2.boundingRect(points)
    if not (10 <= w <= 70 and 10 <= h <= 70 and 0.65 <= w / h <= 1.6):
        return False
    glyph = cv2.resize(ink[y:y + h, x:x + w], (21, 21)) > 60
    diag = np.zeros((21, 21), bool)
    for i in range(21):
        for j in range(21):
            diag[i, j] = abs(i - j) <= 3 or abs(i + j - 20) <= 3
    on = glyph.sum()
    return on > 0 and (glyph & diag).sum() / on > 0.75 and glyph[7:14, 7:14].any()


def read_cell(gray, box, tessdata, dpi, counts=None):
    """Chữ trong một ô, một chuỗi. counts (nếu đưa vào) nhận số ký tự (không kể dấu cách) của từng dòng trong ô."""
    x, y, w, h = box
    pad = 3  # bỏ phần viền còn sót
    crop = gray[y + pad:y + h - pad, x + pad:x + w - pad]
    if crop.size == 0:
        return ""
    ink = (crop < min(150, int(np.median(crop)) - 50)).astype(np.uint8) * 255
    points = cv2.findNonZero(ink)
    if points is None or len(points) < 25:
        return ""  # ô trống
    if is_cross(ink):
        return "x"
    bx, by, bw, bh = cv2.boundingRect(points)
    if bw < dpi * 0.03 or bh < dpi * 0.05:
        return ""  # chỉ là vệt viền còn sót
    tight = crop[max(0, by - 6):by + bh + 6, max(0, bx - 6):bx + bw + 6]
    # nền ô (kể cả nền xanh tiêu đề) đưa về trắng để Tesseract đọc rõ hơn
    background = max(1, int(np.percentile(tight, 90)))
    tight = np.clip(tight.astype(np.float32) * 255.0 / background, 0, 255).astype(np.uint8)
    tight = cv2.copyMakeBorder(tight, 30, 30, 30, 30, cv2.BORDER_CONSTANT, value=255)
    lines = ocr_image(tight, tessdata, dpi, sort=False)  # giữ thứ tự dòng của Tesseract trong ô
    if counts is not None:
        counts[:] = [len("".join(line.split())) for line in lines]
    text = " ".join(lines)
    if len(text) == 1 and text.isalpha() and text not in "xXI":
        return "[?]"  # ký tự đơn lẻ (thường là số thứ tự bị đọc thành chữ): không đoán
    return text if text else "[?]"  # có mực nhưng không đọc được


def cluster(values, gap):
    edges = []
    for v in sorted(values):
        if not edges or v - edges[-1] > gap:
            edges.append(v)
    return edges


def to_markdown(cells, texts, dpi):
    """Xếp ô vào lưới theo mép trái/trên. Ô gộp ghi ở vị trí đầu, phần còn lại để trống."""
    gap = dpi * 0.07
    cols = cluster([c[0] for c in cells], gap)
    rows = cluster([c[1] for c in cells], gap)
    table = [["" for _ in cols] for _ in rows]
    for (x, y, _, _), text in zip(cells, texts):
        r = max(i for i, v in enumerate(rows) if v <= y)
        c = max(i for i, v in enumerate(cols) if v <= x)
        table[r][c] = (table[r][c] + " " + text).strip().replace("|", "\\|")
    out = ["| " + " | ".join(table[0]) + " |", "|" + "---|" * len(cols)]
    out += ["| " + " | ".join(row) + " |" for row in table[1:] if any(row)]
    return out


def read_page_with_tables(page, tessdata, dpi, correct):
    """Trả về (các dòng của trang, số bảng, số ô). correct: hàm sửa danh sách chuỗi (hoặc None)."""
    gray = render(page, dpi)
    tables = find_tables(gray, dpi)
    if not tables:
        return None, 0, 0
    out, top, total = [], 0, 0

    def plain(y0, y1):
        band = gray[y0:y1, :]
        if band.shape[0] < dpi * 0.1 or (band < 150).sum() < 80:
            return []
        lines = ocr_image(cv2.copyMakeBorder(band, 20, 20, 0, 0, cv2.BORDER_CONSTANT, value=255), tessdata, dpi)
        return correct(lines) if correct else lines

    for (x, y, w, h), cells in tables:
        out += plain(top, max(top, y - 2))
        texts = [read_cell(gray, c, tessdata, dpi) for c in cells]
        if correct:
            texts = correct(texts)
        out += [""] + to_markdown(cells, texts, dpi) + [""]
        total += len(cells)
        top = y + h + 2
    out += plain(top, gray.shape[0])
    return out, len(tables), total
