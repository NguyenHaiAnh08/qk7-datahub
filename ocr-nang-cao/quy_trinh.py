"""Đọc một trang PDF: kiểm tra -> xử lý ảnh -> Tesseract đọc chữ và bảng -> đọc lại dòng đáng ngờ
-> PP-OCRv6 đối chiếu số -> ProtonX sửa dấu -> chấm trang.

Tách từ ocr-protonx (web/quy_trinh.py), chỉ giữ phần nhận dạng. Chỗ máy không chắc được đánh dấu, không đoán.
"""
from loc_canh_bao import loc_canh_bao
import logging
import os
import re
import unicodedata
from difflib import SequenceMatcher
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
import pymupdf

import bang
import sap_dong
import lop_chu
import sua_chu
import thiet_bi
import tien_xu_ly

HERE = Path(__file__).resolve().parent
log = logging.getLogger("ocr-nang-cao")
TESSDATA = str(HERE / "tessdata")
PPOCR = HERE / "ppocr"
# False: chỉ lấy số của PP-OCRv6 khi nó không rơi chữ số và không đổi dấu phân cách (mọi chỗ lệch đều được đánh dấu)
PP_QUYET_DINH_SO = os.environ.get("OCR_NC_PP_QUYET_DINH_SO") == "1"
MAX_CHECKS = 60  # số dòng/ô tối đa đem đối chiếu số trên một trang
PP_TIN_CAY = 0.8  # dưới mức này không dùng kết quả của PP-OCRv6
NUMBER = re.compile(r"\d+(?:[./\-]\d+)*")
SYLLABLE = re.compile(r"(ngh|ng|nh|ch|gh|gi|kh|ph|qu|th|tr|[bcdđghklmnprstvx])?[aăâeêioôơuưy]{1,3}(ch|ng|nh|[cmnpt])?")
TONES = dict.fromkeys(map(ord, "̣̀́̃̉"))
MARKS = {"tuyet mat": "TUYỆT MẬT", "toi mat": "TỐI MẬT", "thuong khan": "THƯỢNG KHẨN",
         "hoa toc": "HỎA TỐC", "khan": "KHẨN", "mat": "MẬT"}


@lru_cache(maxsize=1)
def paddle():
    """PP-OCRv6 chỉ dùng để đối chiếu số (bản chính thức làm mất dấu tiếng Việt)."""
    from rapidocr import ModelType, OCRVersion, RapidOCR

    if not (PPOCR / "PP-OCRv6_rec_medium.onnx").exists():
        raise RuntimeError(f"thiếu model PP-OCRv6 trong {PPOCR}")  # không để thư viện tự lên mạng tải
    params = {"Global.log_level": "warning", "Global.model_root_dir": str(PPOCR),
              "Global.use_preprocess_img": False,
              "Det.ocr_version": OCRVersion.PPOCRV6, "Det.model_type": ModelType.MEDIUM,
              "Rec.ocr_version": OCRVersion.PPOCRV6, "Rec.model_type": ModelType.MEDIUM}
    if thiet_bi.dung_gpu():
        import onnxruntime  # sau torch: dùng chung thư viện CUDA đi kèm torch

        if "CUDAExecutionProvider" in onnxruntime.get_available_providers():
            getattr(onnxruntime, "preload_dlls", lambda: None)()
            params["EngineConfig.onnxruntime.use_cuda"] = True
    so_luong = os.environ.get("OCR_SO_LUONG")  # đọc nhiều tài liệu cùng lúc thì mỗi bộ chỉ dùng phần nhân của mình
    if so_luong:
        params["EngineConfig.onnxruntime.intra_op_num_threads"] = int(so_luong)
    return RapidOCR(params=params)


@lru_cache(maxsize=1)
def corrector():
    return sua_chu.Corrector()


def plain(text):
    text = unicodedata.normalize("NFD", text.lower().replace("đ", "d"))
    return "".join(c for c in text if not unicodedata.combining(c))


def item(box, text, cell=False):
    """Một dòng chữ hoặc một ô bảng: "b" khung (point), "t" chữ máy đọc."""
    out = {"b": [round(float(v), 1) for v in box], "t": text}
    if cell:
        out["cell"] = True
    return out


def is_syllable(word):
    plain = unicodedata.normalize("NFC", unicodedata.normalize("NFD", word.lower()).translate(TONES))
    return bool(SYLLABLE.fullmatch(plain))


def validity(text):
    """(số âm tiết tiếng Việt hợp lệ, tổng số từ chữ). Chữ dính, mất nét, rác đều làm giảm."""
    words = [w for w in re.findall(r"[^\W\d_]+", text) if not (w.isupper() and len(w) <= 4)]
    # từ ASCII dài không phải âm tiết Việt: thường là tiếng Anh, tên hóa chất, không tính là đọc sai
    words = [w for w in words if len(w) > 1 and not (w.isascii() and len(w) >= 6 and not is_syllable(w))]
    return sum(map(is_syllable, words)), len(words)


def ratio(text):
    good, total = validity(text)
    return good / total if total else 1.0


def broken_layer(text):
    """Lớp chữ của PDF có hỏng mã không (mất ToUnicode, font nhúng lệch): chữ nhìn như rác khi đọc ra.
    Trả về lý do (chuỗi) hoặc None. Chặn cứng: chỉ khi có dấu hiệu rõ; trang bảng nhiều số thì không bị chặn."""
    body = re.sub(r"\s", "", text)
    if not body:
        return None
    bad = len(re.findall(r"\(cid:\d+\)", text))
    if bad >= 3:
        return "lớp chữ PDF hỏng mã (cid)"
    odd = sum(1 for c in body if c == "\ufffd" or "\ue000" <= c <= "\uf8ff" or (ord(c) < 32) or "\u0080" <= c <= "\u009f")
    if odd / len(body) > 0.05:
        return "lớp chữ PDF hỏng mã (ký tự lạ)"
    letters = sum(c.isalpha() for c in body)
    # nhiều chữ nhưng gần như không có chữ cái hợp lệ và không phải trang số liệu: mã hỏng
    if len(body) >= 200 and (letters + sum(c.isdigit() for c in body)) / len(body) < 0.3:
        return "lớp chữ PDF gần như không có chữ cái"
    good, total = validity(text)
    if total == 0 and len(body) >= 200 and letters / len(body) < 0.3 and sum(c.isdigit() for c in body) / len(body) < 0.3:
        return "lớp chữ PDF không đọc được thành từ"
    return None


def inspect(page):
    area = page.rect.get_area()
    images = page.get_image_info()
    cover = sum((pymupdf.Rect(i["bbox"]) & page.rect).get_area() for i in images) / area
    layer = page.get_text("text").strip()
    broken = broken_layer(layer)
    digital = cover < 0.5 and len(layer) >= 50 and ratio(layer) >= 0.9 and not broken
    issues = []
    if broken:
        issues.append(broken + ", đã đọc lại bằng OCR")
    if not digital:
        large = [i for i in images if pymupdf.Rect(i["bbox"]).get_area() > 0.5 * area]
        if large:
            dpi = max(i["width"] / (pymupdf.Rect(i["bbox"]).width / 72) for i in large)
            if dpi < 140:
                issues.append(f"ảnh quét độ phân giải thấp (~{dpi:.0f} DPI)")
    return digital, issues


def distribution_drop(entries, width):
    """Mục thuộc khối "Nơi nhận" và mảnh vụn của con dấu dưới tiêu đề chữ ký (cần bỏ khỏi chữ lưu).

    entries: [{"b": [x0, y0, x1, y1], "t": chữ}] theo điểm của trang rộng `width`. Trả về tập id() cần bỏ.
    Chỉ làm khi thấy dòng "Nơi nhận" ở nửa trái trang. Khối gồm các dòng gạch đầu dòng và dòng nối tiếp
    (thụt vào) nằm dưới nó, trong cột trái. Dưới hàng "Nơi nhận", cột phải chỉ giữ dòng chữ thật
    (từ 2 âm tiết hợp lệ trở lên, ví dụ họ tên người ký); mảnh 1-2 ký tự là vết con dấu, nét ký.
    """
    clean = lambda e: " ".join(e["t"].replace("\u00ad", "-").split())  # \xa0 và dấu gạch mềm hay gặp trong lớp chữ
    anchor = next((e for e in sorted(entries, key=lambda e: e["b"][1])
                   if plain(clean(e)).startswith("noi nhan") and e["b"][0] < 0.5 * width), None)
    if anchor is None:
        return set()
    ax, ay = anchor["b"][0], anchor["b"][1]
    gone = {id(anchor)}
    below = sorted((e for e in entries if e is not anchor and e["b"][1] >= ay - 2), key=lambda e: (e["b"][1], e["b"][0]))
    in_block = True
    for e in below:
        left = e["b"][0] < 0.45 * width
        text = clean(e)
        if left and in_block:
            if (text.startswith(("-", "–", "—", "•", "+", "(")) or text[:1].islower() or e["b"][0] > ax + 8
                    or abs(e["b"][1] - ay) < 4):
                gone.add(id(e))
            elif e["b"][1] - ay > 6:
                in_block = False  # gặp dòng không phải danh sách (thường không có): khối đã hết
        elif not left:
            if e["b"][1] > ay + 4 and sum(c.isalnum() for c in text) <= 2:
                gone.add(id(e))  # vết con dấu, nét chữ ký bị đọc thành ký tự lẻ
    # mảnh cuối của dòng danh sách bị tách khỏi dòng ("tải);" ở xa hơn cột trái): cùng hàng với mục đã bỏ, nằm bên phải nó
    dropped = [e for e in below if id(e) in gone]
    for e in below:
        if id(e) in gone or e["b"][0] >= 0.6 * width:
            continue
        mid = (e["b"][1] + e["b"][3]) / 2
        if any(d["b"][1] <= mid <= d["b"][3] and e["b"][0] >= d["b"][0] for d in dropped):
            gone.add(id(e))
    return gone


def red_marks(rgb):
    """Đọc riêng chữ trong các cụm mực đỏ để không mất dấu độ mật, độ khẩn khi bỏ mực đỏ."""
    hue, saturation, _ = cv2.split(cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV))
    red = (((hue < 12) | (hue > 160)) & (saturation > 60)).astype(np.uint8)
    count, _, stats, _ = cv2.connectedComponentsWithStats(cv2.dilate(red, np.ones((15, 15), np.uint8)))
    areas = sorted((stats[i] for i in range(1, count) if stats[i][2] >= 100 and stats[i][3] >= 40),
                   key=lambda s: -s[4])[:4]
    found = []
    for x, y, w, h, _ in areas:
        ink = red[y:y + h, x:x + w]
        parts, labels, sizes, _ = cv2.connectedComponentsWithStats(ink)
        frame = [i for i in range(1, parts) if sizes[i][2] >= 0.45 * w and sizes[i][3] >= 0.45 * h]
        image = np.where((ink > 0) & ~np.isin(labels, frame), 0, 255).astype(np.uint8)  # bỏ khung dấu
        image = cv2.copyMakeBorder(image, 60, 60, 60, 60, cv2.BORDER_CONSTANT, value=255)
        for angle in (0, -25, -30, -20, -10, 25, 20, 10):  # dấu thường đóng nghiêng
            turned = tien_xu_ly.rotate(image, angle) if angle else image
            points = cv2.findNonZero((turned < 128).astype(np.uint8))
            if points is None:
                break
            left, top, width, height = cv2.boundingRect(points)
            tight = cv2.copyMakeBorder(turned[top:top + height, left:left + width], 40, 40, 40, 40,
                                       cv2.BORDER_CONSTANT, value=255)
            words = " " + " ".join(re.findall(r"[a-z]+", plain(" ".join(bang.ocr_image(tight, TESSDATA, 300))))) + " "
            name = next((name for key, name in MARKS.items() if f" {key} " in words), None)
            if name:
                if name not in found:
                    found.append(name)
                break
    return found


def read(page, dpi, with_tables=True):
    """Một lượt đọc: chữ ngoài bảng theo dòng, bảng theo ô.

    Trả về (các khối theo thứ tự, các mục chữ kèm vị trí, số bảng, các từ ngoài bảng kèm vị trí).
    """
    gray = bang.render(page, dpi)
    tables = bang.find_tables(gray, dpi) if with_tables else []
    scale = 72 / dpi
    areas = [pymupdf.Rect(x, y, x + w, y + h) * scale for (x, y, w, h), _ in tables]
    with loc_canh_bao():
        textpage = page.get_textpage_ocr(language="vie+eng", dpi=dpi, full=True, tessdata=TESSDATA)
    found_words = sap_dong.ocr_words(page, textpage)
    words = [(*(pymupdf.Rect(w[:4]) * page.rotation_matrix), w[4]) for w in found_words]
    outside = [item(box, text) for box, text in sap_dong.segments(page, found_words, areas)]
    blocks, items, rest, strays = [], [], list(outside), []
    for ((_, y, _, _), cells), area in zip(tables, areas):
        above = [i for i in rest if i["b"][1] < area.y0]
        rest = [i for i in rest if i["b"][1] >= area.y0]
        blocks.append(("lines", above))
        found = []
        for x, cy, w, h in cells:
            box = (x * scale, cy * scale, (x + w) * scale, (cy + h) * scale)
            counts = []
            entry = item(box, bang.read_cell(gray, (x, cy, w, h), TESSDATA, dpi, counts), cell=True)
            if len(counts) > 1:
                entry["n"] = counts  # chỗ ngắt dòng trong ô, chỉ để dựng lại trang; chữ vẫn là một chuỗi
            found.append(entry)
        over, under = stray_lines(page, found_words, area, [f["b"] for f in found])
        if over:
            blocks.append(("lines", over))
        blocks.append(("table", (cells, found)))
        if under:
            blocks.append(("lines", under))
        strays += over + under
        items += found
    blocks.append(("lines", rest))
    return blocks, outside + strays + items, len(tables), words


def stray_lines(page, found_words, area, cells):
    """Chữ nằm trong khung bảng nhưng không thuộc ô nào (ô bị sót): giữ thành dòng riêng, không để mất.

    Trả về (các dòng ở nửa trên, các dòng ở nửa dưới) để đặt trước hoặc sau bảng.
    """
    boxes = [pymupdf.Rect(b) for b in cells]
    lost = []
    for word in found_words:
        box = pymupdf.Rect(word[:4]) * page.rotation_matrix
        centre = pymupdf.Point((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2)
        if centre in area and sum((box & cell).get_area() for cell in boxes) < 0.3 * box.get_area():
            lost.append(word)
    over, under = [], []
    middle = (min(b.y0 for b in boxes) + max(b.y1 for b in boxes)) / 2 if boxes else area.y0
    for box, text in sap_dong.segments(page, lost):
        text = " ".join(text.replace("|", " ").split())
        if len(re.findall(r"[^\W_]", text)) < 2:
            continue  # vệt viền, dấu chấm
        entry = item(box, text)
        entry["stray"] = True
        (over if (box[1] + box[3]) / 2 < middle else under).append(entry)
    return over, under


def markdown(blocks, dpi):
    out = []
    for kind, value in blocks:
        if kind == "lines":
            out += sap_dong.rows([(i["b"], i["t"]) for i in value])
        else:
            cells, items = value
            out += [""] + bang.to_markdown(cells, [i["t"] for i in items], dpi) + [""]
    return "\n".join(out).strip()


MAX_REREADS = 40  # số dòng tối đa đọc lại trên một trang
def mark_count(text):
    """Số dấu tiếng Việt trong chuỗi."""
    return sum(unicodedata.combining(c) > 0 or c in "đĐ" for c in unicodedata.normalize("NFD", text))


def lost_marks(text):
    """Dòng nhiều chữ mà không có dấu nào: gần như chắc là máy đọc rơi hết dấu."""
    return len(re.findall(r"[^\W\d_]{2,}", text)) >= 4 and not mark_count(text)


def fixes_word(old, new):
    """Một cụm của bản đọc lại chỉ được nhận khi bản cũ đang có từ sai và bản mới ít từ sai hơn, số không đổi."""
    a, b = " ".join(old), " ".join(new)
    return (bool(new) and NUMBER.findall(a) == NUMBER.findall(b)
            and len(sua_chu.strange_words(b)) < len(sua_chu.strange_words(a)))


def better(old, new):
    """Chữ sau khi ghép với bản đọc lại (trả về chữ cũ nếu bản mới không dùng được)."""
    a, b = sua_chu.skeleton(old), sua_chu.skeleton(new)
    if not b or len(b) < 0.9 * len(a) or len(b) > 1.15 * len(a) + 1 or SequenceMatcher(None, a, b).ratio() < 0.6:
        return old  # không còn là dòng đó
    if lost_marks(old):  # cả dòng rơi dấu: lấy trọn bản mới nếu nó đọc được dấu
        good = (NUMBER.findall(old) == NUMBER.findall(new) and mark_count(new) >= 3
                and len(sua_chu.strange_words(new)) <= len(sua_chu.strange_words(old)))
        return new if good else old
    text = sua_chu.merge(old, new, fixes_word)[0]
    return old if text.split() == old.split() else text


def line_reading(gray, box, dpi, pad, scale):
    """Tesseract đọc riêng một dòng; pad: phần lề lấy thêm trên dưới, scale: cỡ ảnh."""
    x0, y0, x1, y1 = (int(v * dpi / 72) for v in box)
    crop = gray[max(0, y0 - pad):y1 + pad, max(0, x0 - 15):x1 + 15]
    if min(crop.shape) < 10:
        return ""
    crop = cv2.copyMakeBorder(crop, 30, 30, 30, 30, cv2.BORDER_CONSTANT, value=255)
    if scale != 1:
        crop = cv2.resize(crop, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    return " ".join(bang.ocr_image(crop, TESSDATA, int(dpi * scale)))


def reread(gray, items, dpi):
    """Cắt riêng từng dòng đáng ngờ cho Tesseract đọc lại. Trả về số dòng đã thay."""
    suspects = [i for i in items if not i.get("cell") and (sua_chu.strange_words(i["t"]) or lost_marks(i["t"]))]
    replaced = 0
    for entry in suspects[:MAX_REREADS]:
        bare = lost_marks(entry["t"])
        # dòng mất hết dấu: thử nhiều cách cắt, lấy bản đọc được nhiều dấu nhất;
        # dòng chỉ có từ sai: dùng bản đầu tiên sửa được
        tries = [(pad, scale) for pad in ((6, 14) if bare else (6,)) for scale in ((1.0, 0.7, 0.5) if bare else (1.0, 0.7))]
        best = entry["t"]
        for pad, scale in tries:
            combined = better(entry["t"], line_reading(gray, entry["b"], dpi, pad, scale))
            if combined != entry["t"] and (best == entry["t"] or mark_count(combined) > mark_count(best)):
                best = combined
                if not bare:
                    break
        if best != entry["t"]:
            if bare:
                entry["bare"] = True
            entry["t"] = best
            replaced += 1
    return replaced


def text_rows(crop):
    """Cắt một ô nhiều dòng thành từng dòng (model nhận dạng chỉ đọc được một dòng)."""
    ink = (crop < 150).sum(axis=1) > 1
    rows, start = [], None
    for y, on in enumerate(np.append(ink, False)):
        if on and start is None:
            start = y
        elif not on and start is not None:
            if y - start > 12:
                rows.append(crop[max(0, start - 5):y + 5])
            start = None
    return rows


def recognize(crop):
    if crop.ndim < 2 or min(crop.shape[:2]) < 4:
        return "", 0.0
    try:
        result = paddle()(cv2.cvtColor(crop, cv2.COLOR_GRAY2BGR), use_det=False, use_cls=False, use_rec=True)
    except Exception as exc:
        log.warning("PP-OCRv6 bỏ qua vùng ảnh %sx%s do lỗi tiền xử lý/nhận dạng: %s",
                    crop.shape[1], crop.shape[0], exc)
        return "", 0.0
    if result.txts is None or not len(result.txts):
        return "", 0.0
    return result.txts[0], float(result.scores[0])


def number_spans(entry, words):
    """Các cụm từ quanh con số của một dòng (mỗi bên thêm một từ làm ngữ cảnh): [(x0, x1)].

    None nếu không xác định chắc được, khi đó phải đọc cả dòng.
    """
    x0, y0, x1, y1 = entry["b"]
    line = sorted((w for w in words if x0 - 1 <= (w[0] + w[2]) / 2 <= x1 + 1 and y0 <= (w[1] + w[3]) / 2 <= y1),
                  key=lambda w: w[0])
    ranges = []
    for i, word in enumerate(line):
        if not re.search(r"\d", word[4]):
            continue
        first, last = max(0, i - 1), min(len(line) - 1, i + 1)
        if ranges and first <= ranges[-1][1] + 1:
            ranges[-1][1] = last
        else:
            ranges.append([first, last])
    picked = " ".join(w[4] for a, b in ranges for w in line[a:b + 1])
    if not ranges or NUMBER.findall(picked) != NUMBER.findall(entry["t"]):
        return None  # có số không nằm trong các từ tìm được
    return [(line[a][0], max(w[2] for w in line[a:b + 1])) for a, b in ranges]


def join_spans(gray, entry, spans, dpi):
    """Ghép các cụm của một dòng thành một ảnh ngắn, để model chỉ phải đọc một lần."""
    top, bottom = max(0, int(entry["b"][1] * dpi / 72) - 6), int(entry["b"][3] * dpi / 72) + 6
    band = gray[top:bottom]
    blank = np.full((band.shape[0], max(10, band.shape[0] // 2)), 255, np.uint8)
    pieces = []
    for left, right in spans:
        pieces += [band[:, max(0, int(left * dpi / 72) - 8):int(right * dpi / 72) + 8], blank]
    return np.hstack(pieces[:-1])


def second_reading(gray, entry, dpi, spans=None):
    x0, y0, x1, y1 = (int(v * dpi / 72) for v in entry["b"])
    if spans:
        parts = [join_spans(gray, entry, spans, dpi)]
    elif entry.get("cell"):
        parts = text_rows(gray[y0 + 4:y1 - 4, x0 + 4:x1 - 4])[:8]
    else:
        parts = [gray[max(0, y0 - 6):y1 + 6, max(0, x0 - 8):x1 + 8]]
    readings = [recognize(p) for p in parts if p.size]
    if not readings:
        return "", 0.0
    return " ".join(t for t, _ in readings), min(s for _, s in readings)


def reconcile(text, other, score):
    """So số giữa hai lần đọc rồi ghép số của PP-OCRv6 vào chữ của Tesseract. Trả về (chữ, lý do cần kiểm hoặc None).

    Hai bên thấy cùng số lượng số thì số lấy theo PP-OCRv6 (đặt PP_QUYET_DINH_SO = False để chỉ lấy khi an toàn:
    không rơi chữ số, không đổi dấu phân cách). Khác số lượng thì không biết ghép vào đâu: giữ nguyên. Mọi chỗ lệch
    đều đánh dấu.
    """
    mine, theirs = NUMBER.findall(text), NUMBER.findall(other)
    if mine == theirs or score < PP_TIN_CAY or (not theirs and score < 0.95):
        return text, None
    digits = lambda n: sum(c.isdigit() for c in n)
    marks = lambda n: re.sub(r"\d", "", n)
    replaced, risky = [], False
    if len(mine) == len(theirs):
        pairs = [(a, b) for a, b in zip(mine, theirs) if a != b]
        safe = lambda a, b: digits(b) > digits(a) or digits(b) == digits(a) and marks(a) == marks(b)
        aligned = all(safe(a, b) for a, b in pairs)
        pieces, last = [], 0
        for match, new in zip(NUMBER.finditer(text), theirs):
            old = match.group()
            if old != new and (PP_QUYET_DINH_SO or digits(new) > digits(old) or aligned):
                pieces += [text[last:match.start()], new]
                last = match.end()
                replaced.append(f"{old} → {new}")
                risky = risky or not safe(old, new)
        text = "".join(pieces) + text[last:]
    reason = f"hai model đọc số khác nhau (Tesseract: {', '.join(mine) or 'không có'}; PP-OCRv6: {', '.join(theirs) or 'không có'})"
    if replaced:
        reason += "; đã lấy theo PP-OCRv6: " + ", ".join(replaced)
        if risky:
            reason += " (CHÚ Ý: PP-OCRv6 đọc ít chữ số hơn hoặc khác dấu phân cách, đối chiếu ảnh)"
    else:
        reason += "; không ghép được, giữ theo Tesseract"
    return text, reason


def check_numbers(gray, items, words, blue, dpi):
    """Sửa số rơi chữ, ghi lý do cần kiểm vào mục (khóa "k"). Trả về số chỗ đã đối chiếu."""
    checked = 0
    for entry in items:
        has_digit = bool(re.search(r"\d", entry["t"]))
        labelled = bool(re.search(r"(?i)\b(số|só|sô|ngày|tháng)\b", entry["t"]))
        if not (has_digit or (labelled and not entry.get("cell"))):
            continue
        x0, y0, x1, y1 = (int(v * dpi / 72) for v in entry["b"])
        ink = blue[y0:y1, x0:x1]
        handwritten = ink.size and ink.mean() > 0.008
        reason = None
        if checked < MAX_CHECKS:
            checked += 1
            # ô bảng và dòng nghi chữ viết tay vẫn đọc trọn
            spans = None if entry.get("cell") or handwritten else number_spans(entry, words)
            entry["t"], reason = reconcile(entry["t"], *second_reading(gray, entry, dpi, spans))
        if handwritten:
            reason = "; ".join(filter(None, ["có mực xanh, có thể là chữ viết tay", reason]))
        if reason:
            entry["k"] = reason
    return checked


def known_lines(model, items, known):
    """Gắn chữ đã sửa ("f") vào từng mục để so trước sau khi chấm trang."""
    missing = list(dict.fromkeys(i["t"] for i in items if " ".join(i["t"].split()) not in known))
    if missing:
        known = known | {" ".join(a.split()): b for a, b in zip(missing, model(missing))}
    for entry in items:
        entry["f"] = known[" ".join(entry["t"].split())]


# rác máy đọc từ vết bẩn, mép giấy quanh tiêu đề: "; Điều 14. Trình", "Ti Điều 15. Trình", "- Chương III -"
HEADING_TAIL = re.compile(r"^([^\w|\n]*(?:Chương[ \t]+[IVXLC]+|Mục[ \t]+\d+))(?:[ \t]*[\-–—.:;_]|[ \t]+[A-Z](?!\w))+[ \t]*$", re.M)
HEADING_HEAD = re.compile(r"^[ \t\-–—;:.,_'*~•]*(?:[A-ZĐ][a-z]?[ \t]+)?"
                          r"(?=Điều[ \t]+\d+[ \t]*[.:][ \t]+[A-ZĐÂĂÊÔƠƯ]|(?:Chương[ \t]+[IVXLC]+|Mục[ \t]+\d+)[ \t]*$)", re.M)


def clean_headings(text):
    return HEADING_HEAD.sub("", HEADING_TAIL.sub(r"\1", text))


PICTURE_SHARE = 0.45  # trang chữ thường phủ dưới 0,2 (đo trên một sách 435 trang), bìa trên 0,6


def picture_share(page):
    """Phần trang có màu đậm hoặc tối. Cao là bìa, ảnh minh họa kín trang; giấy ngả vàng không tính."""
    pix = page.get_pixmap(dpi=40, colorspace=pymupdf.csRGB)
    a = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width, 3).astype(np.int16)
    return float(((a.mean(2) < 140) | (a.max(2) - a.min(2) > 70)).mean())


def run(page, dpi=300, beams=4, min_left=0.0, book=False):
    """Trả về {"text", "source": "text" | "ocr", "grade", "valid" (0-100), "marks", "issues", "review", "items", "size"}.

    min_left > 0: chỉ xử lý dòng bắt đầu từ tỉ lệ bề ngang này trở sang phải (khối chữ ký).
    "items": từng dòng hoặc ô kèm khung, tính theo point của trang cỡ "size" (chỉ có khi OCR).

    book: chế độ sách số hóa. Cần đọc được ý và nhanh, không cần soát từng số: dùng lớp chữ sẵn có nếu tốt;
    bỏ dò bảng, dấu đỏ, khối "Nơi nhận" và đối chiếu số; chỉ đánh dấu đoạn đọc kém.

    Không an toàn khi gọi song song: bên gọi phải cho chạy lần lượt.
    """
    digital, issues = inspect(page)
    if book and not digital:
        # sách quét đã có lớp chữ ẩn đủ dấu và gần như toàn âm tiết hợp lệ: dùng luôn, khỏi OCR
        layer = page.get_text("text").strip()
        if len(layer) >= 200 and ratio(layer) >= 0.95 and not broken_layer(layer) and not lost_marks(layer):
            digital, issues = True, ["dùng lớp chữ có sẵn trong tệp"]
    if book and not digital and picture_share(page) > PICTURE_SHARE:
        # bìa, ảnh minh họa: chữ nghệ thuật trên nền ảnh đọc ra rác, giữ nguyên ảnh gốc
        return {"text": "", "source": "image", "grade": None, "valid": 0.0, "marks": [], "issues": [], "review": [],
                "size": (page.rect.width, page.rect.height), "turn": 0, "items": []}
    if digital:
        text = page.get_text("text", sort=True).strip()
        lines = [{"b": ln["bbox"], "t": "".join(sp["text"] for sp in ln["spans"])}
                 for blk in page.get_text("dict", sort=True)["blocks"] if blk.get("type") == 0 for ln in blk["lines"]]
        gone = distribution_drop(lines, page.rect.width) if lines and not book else set()
        if gone:  # lớp chữ cũng bỏ khối Nơi nhận; trang không có khối này thì giữ nguyên
            text = "\n".join(e["t"] for e in lines if id(e) not in gone).strip()
            log.info("đã bỏ khối Nơi nhận (%d dòng) khỏi lớp chữ", len(gone))
        return {"text": text, "source": "text", "grade": "tốt", "valid": 100,
                "marks": [], "issues": issues, "review": [], "items": [], "size": [page.rect.width, page.rect.height]}

    rgb = tien_xu_ly.render(page, dpi)
    if cv2.Laplacian(cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY), cv2.CV_64F).var() < 300:
        issues.append("ảnh mờ")
    marks = [] if book else red_marks(rgb)
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    follow = [(((hsv[:, :, 0] > 95) & (hsv[:, :, 0] < 140) & (hsv[:, :, 1] > 60)) * 255).astype(np.uint8)]
    cleaned, done = tien_xu_ly.clean(page, dpi, TESSDATA, follow)
    blue = follow[0] > 127
    if done != "ảnh không cần chỉnh":
        issues += [part for part in done.split(", ") if not part.startswith("xóa") or int(part.split()[1]) > 200]

    target = cleaned[0]
    blocks, items, _, words = read(target, dpi, not book)
    text = markdown(blocks, dpi)
    if ratio(text) < 0.8 and done != "ảnh không cần chỉnh":  # đọc kém: thử lại trên ảnh gốc
        other = read(page, dpi, not book)
        if validity(markdown(other[0], dpi))[0] > validity(text)[0]:
            target, (blocks, items, _, words) = page, other
            blue = (hsv[:, :, 0] > 95) & (hsv[:, :, 0] < 140) & (hsv[:, :, 1] > 60)

    if min_left:
        edge = min_left * target.rect.width
        keep = lambda entries: [e for e in entries if e["b"][0] >= edge]
        items = keep(items)
        wanted = {id(e) for e in items}
        blocks = [(kind, [e for e in value if id(e) in wanted]) if kind == "lines"
                  else (kind, tuple(map(list, zip(*[p for p in zip(*value) if id(p[1]) in wanted]))) or ([], []))
                  for kind, value in blocks]
        blocks = [b for b in blocks if b[0] == "lines" or b[1][0]]
    # Bỏ khối "Nơi nhận" và vết con dấu: chữ lưu chỉ gồm nội dung văn bản và khối ký
    gone = set() if book else distribution_drop(items, target.rect.width)
    if gone:
        items = [e for e in items if id(e) not in gone]
        wanted = {id(e) for e in items}
        blocks = [(kind, [e for e in value if id(e) in wanted]) if kind == "lines"
                  else (kind, tuple(map(list, zip(*[p for p in zip(*value) if id(p[1]) in wanted]))) or ([], []))
                  for kind, value in blocks]
        blocks = [b for b in blocks if b[0] == "lines" or b[1][0]]
        log.info("đã bỏ khối Nơi nhận và vết con dấu (%d mục)", len(gone))
    reread(bang.render(target, dpi), items, dpi)  # rẻ, trả lại dấu cho dòng đọc hỏng: sách cũng cần
    if not book:
        if check_numbers(bang.render(target, dpi), items, words, blue, dpi) >= MAX_CHECKS:
            issues.append(f"trang nhiều số: chỉ đối chiếu {MAX_CHECKS} chỗ đầu")

    model = corrector()
    model.rejected.clear()
    model.refused.clear()
    corrected = sua_chu.correct_markdown(model, markdown(blocks, dpi), beams)
    fixed = clean_headings(corrected["fixed"])
    known_lines(model, items, corrected["known"])
    for entry in items:
        entry["f"] = clean_headings(entry["f"])

    # lớp chữ ẩn có sẵn trong PDF scan: chỗ hai bên đọc khác nhau thì đánh dấu để người kiểm tra
    turned = target is not page and any(part.startswith("xoay ") for part in done.split(", "))
    layer_notes = lop_chu.compare([e.get("f", e["t"]) for e in items], [e["b"] for e in items],
                                  lop_chu.layer_words(page), use_y=not turned) if not book else {}
    if layer_notes:
        issues.append(f"lớp chữ trong PDF khác OCR ở {sum(len(v) for v in layer_notes.values())} chỗ")

    review = []
    for position, entry in enumerate(items):
        reasons = [entry["k"]] if entry.get("k") else []
        reasons += layer_notes.get(position, [])
        if entry.pop("stray", False):
            reasons.append("chữ nằm trong khung bảng nhưng ngoài ô: kiểm tra")
        final = entry.get("f", entry["t"])
        if NUMBER.findall(entry["t"]) != NUMBER.findall(final):
            reasons.append("ProtonX đã đổi số")
        letters = [c for c in entry["t"] if c.isalpha()]
        if (len(letters) >= 6 and sum(c.isupper() for c in letters) > 0.8 * len(letters)
                and sua_chu.skeleton(entry["t"]) != sua_chu.skeleton(final)):
            reasons.append("ProtonX đổi chữ trong dòng viết hoa (tên cơ quan, tiêu đề)")
        proposal = model.refused.get(" ".join(entry["t"].split()))
        if proposal:
            reasons.append("ProtonX muốn đổi chữ cái hoặc chữ số, đã giữ bản đọc ở từ đó (đề xuất: " + proposal + ")")
        strange = sua_chu.strange_words(final)
        if strange:
            reasons.append("còn từ không phải tiếng Việt: " + ", ".join(strange[:5]))
        if entry.pop("bare", False):
            reasons.append("lần đọc đầu mất hết dấu, đã đọc lại riêng dòng này: kiểm tra dấu")
        elif lost_marks(entry["t"]) and mark_count(final):
            reasons.append("máy đọc mất hết dấu, dấu trong kết quả là do ProtonX đoán")
        if "[?]" in final:
            reasons.append("ô có mực nhưng không đọc được")
        good, total = validity(final)
        if total >= 3 and good / total < 0.6:
            reasons.append("đoạn đọc kém (nhiều chữ vô nghĩa, có thể là con dấu, chữ ký, công thức hoặc tiếng nước ngoài)")
        if book:  # sách chỉ cần soát đoạn đọc kém, không soát từng số, từng dấu
            reasons = [r for r in reasons if r.startswith("đoạn đọc kém")]
            entry.pop("k", None)
        if reasons:
            entry["k"] = "; ".join(reasons)
            review.append({"text": final, "read": entry["t"], "reason": entry["k"], "y": entry["b"][1]})
    if marks:
        review.insert(0, {"text": ", ".join(marks), "read": "", "reason": "chữ trên dấu đỏ (đã bỏ khỏi bản chữ): kiểm tra độ mật, độ khẩn", "y": 0})
    elif "bỏ mực đỏ" in done:
        issues.append("đã bỏ mực đỏ: xem ảnh gốc nếu có chữ đỏ cần giữ")
    review.sort(key=lambda r: r["y"])

    share = ratio(fixed)
    if share < 0.75 or "ảnh mờ" in issues and share < 0.9 or len(fixed) < 20:
        grade = "kém"
    elif review or share < 0.93:
        grade = "cần kiểm"
    else:
        grade = "tốt"
    result = {"text": fixed, "source": "ocr", "grade": grade, "valid": round(100 * share, 1),
              "marks": marks, "issues": issues, "review": review, "size": [target.rect.width, target.rect.height],
              "items": [{"b": e["b"], "t": e.get("f", e["t"]), "flag": bool(e.get("k")), "cell": bool(e.get("cell")),
                         "n": e.get("n"),
                         "why": e.get("k"), "odd": sua_chu.strange_words(e.get("f", e["t"]))}
                        for e in items],
              # trang đã được xoay khi tiền xử lý: nơi hiển thị xoay trang gốc theo cho khớp tọa độ
              "turn": 0 if target is page else next((int(p[5:-1]) for p in done.split(", ") if p.startswith("xoay ")), 0)}
    model.rejected.clear()
    model.refused.clear()
    return result
