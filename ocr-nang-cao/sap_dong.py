"""Ghép từ của Tesseract thành dòng đúng thứ tự.

Không dùng get_text(sort=True) cho chữ OCR: có từ mang khung cao bằng hai dòng, sắp theo toạ độ
từng từ sẽ trộn hai dòng vào nhau. Ở đây giữ nguyên dòng do Tesseract nhận, rồi mới xếp các dòng.
"""
from statistics import median

import pymupdf


GAP = 0.07  # khe giữa hai chữ cái, tính theo chiều cao dòng; trong một từ khe bằng 0


def ocr_words(page, textpage=None):
    """Như get_text("words") nhưng tách thêm ở chỗ có khe mà MuPDF quên chèn dấu cách ("đềnghịcủa").

    Chỉ dùng cho lớp chữ do Tesseract tạo.
    """
    out = []
    for block, content in enumerate(page.get_text("rawdict", textpage=textpage)["blocks"]):
        for line, row in enumerate(content.get("lines", [])):
            height = row["bbox"][3] - row["bbox"][1]
            words, current = [], []
            for char in (c for span in row["spans"] for c in span["chars"]):
                space = char["c"].isspace()
                if current and (space or char["bbox"][0] - current[-1]["bbox"][2] > GAP * height):
                    words.append(current)
                    current = []
                if not space:
                    current.append(char)
            if current:
                words.append(current)
            for number, chars in enumerate(words):
                box = pymupdf.Rect(chars[0]["bbox"])
                for char in chars[1:]:
                    box |= pymupdf.Rect(char["bbox"])
                out.append((*box, "".join(c["c"] for c in chars), block, line, number))
    return out


def segments(page, words, skip=()):
    """Trả về [([x0, y0, x1, y1], chữ)], từ trên xuống. Khoảng trống lớn (hai cột) thì tách.

    skip: các khung bỏ qua (bảng).
    """
    groups = {}
    for x0, y0, x1, y1, word, block, line, _ in words:
        box = pymupdf.Rect(x0, y0, x1, y1) * page.rotation_matrix
        center = pymupdf.Point((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2)
        if not any(center in area for area in skip):
            groups.setdefault((block, line), []).append((box, word))
    out = []
    for parts in groups.values():
        parts.sort(key=lambda p: p[0].x0)
        # lấy trung vị: từ đầu dòng đôi khi mang khung cao bằng cả hai dòng
        top, bottom = median(b.y0 for b, _ in parts), median(b.y1 for b, _ in parts)
        run = [parts[0]]
        for part in parts[1:] + [None]:
            if part and part[0].x0 - run[-1][0].x1 <= 1.6 * (bottom - top):
                run.append(part)
                continue
            out.append(([run[0][0].x0, top, max(b.x1 for b, _ in run), bottom], " ".join(w for _, w in run)))
            run = [part]
    out.sort(key=lambda s: (s[0][1], s[0][0]))
    if not out:
        return out
    usual = median(box[3] - box[1] for box, _ in out)
    for entry in list(out):  # từ đầu dòng bị tách riêng với khung cao hai dòng: trả về dòng của nó
        (x0, y0, x1, y1), word = entry
        if y1 - y0 <= 1.5 * usual or entry not in out:
            continue
        for index, (box, text) in enumerate(out):
            if 0 <= box[0] - x1 <= usual and y0 + 0.4 * usual < box[1] < y1 - 0.2 * usual:
                out[index] = ([x0, *box[1:]], word + " " + text)
                out.remove(entry)
                break
    for index, (box, _) in enumerate(out):
        # Tesseract có khi cho cả dòng trên một khung lấn xuống dòng dưới: cắt tại đỉnh dòng dưới
        for other, _ in out[index + 1:]:
            if box[1] + 0.5 * usual < other[1] < box[3] - 0.15 * usual and min(box[2], other[2]) > max(box[0], other[0]):
                box[3] = other[1]
                break
    return out


def rows(items):
    """Các đoạn cùng hàng và không đè nhau theo chiều ngang được ghép thành một dòng (tiêu đề hai cột)."""
    lines = []
    for box, text in items:
        center, height = (box[1] + box[3]) / 2, box[3] - box[1]
        for line in reversed(lines[-4:]):
            if (abs(center - line["center"]) < 0.5 * min(height, line["height"])
                    and all(min(box[2], b[2]) - max(box[0], b[0]) <= 1 for b, _ in line["parts"])):
                line["parts"].append((box, text))
                break
        else:
            lines.append({"center": center, "height": height, "parts": [(box, text)]})
    return ["   ".join(t for _, t in sorted(line["parts"], key=lambda p: p[0][0])) for line in lines]


def page_lines(page, textpage, skip=()):
    """Các dòng chữ của một trang đã OCR."""
    return rows(segments(page, ocr_words(page, textpage), skip))
