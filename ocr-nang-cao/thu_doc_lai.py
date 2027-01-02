"""Thử nghiệm đọc lại riêng những dòng khó (không đụng dịch vụ đang chạy, không ghi vào cơ sở dữ liệu).

    venv\\Scripts\\python thu_doc_lai.py "D:\\scan\\van-ban.pdf"          đọc lại các dòng bị đánh dấu
    venv\\Scripts\\python thu_doc_lai.py "D:\\scan\\van-ban.pdf" --trang 2,3 --tat-ca
    venv\\Scripts\\python thu_doc_lai.py --mau D:\\thu                     tự tạo trang cong, mờ rồi thử

Kết quả: thư mục <tên tệp>_doc_lai cạnh tệp PDF, mở bao_cao.html. Thư mục này chứa ảnh cắt của tài liệu,
giữ kín như tài liệu gốc và xóa sau khi xem.
"""
import argparse
import html
import json
import re
import time
from difflib import SequenceMatcher
from pathlib import Path

import cv2
import numpy as np
import pymupdf

import bang
import quy_trinh
import sua_chu
import tien_xu_ly

DPI_DAU = 300  # lượt đọc chính, như dịch vụ
DPI_LAI = 450  # lượt đọc lại riêng từng dòng
CONG_IT_NHAT = 0.12  # độ cong dưới 12% chiều cao dòng thì coi là thẳng


def chuan(text):
    return " ".join(re.findall(r"\w+", quy_trinh.plain(text)))


def giong(a, b):
    return SequenceMatcher(None, a, b, autojunk=False).ratio()


def tach_dong(gray, box):
    """Cắt vùng quanh một dòng và chỉ giữ mực của dòng đó (xóa mực dòng trên, dòng dưới lọt vào)."""
    x0, y0, x1, y1 = (int(v * DPI_LAI / 72) for v in box)
    cao = max(20, y1 - y0)
    top, bottom = max(0, y0 - cao), min(gray.shape[0], y1 + cao)
    crop = gray[top:bottom, max(0, x0 - 20):x1 + 20]
    ink = cv2.threshold(crop, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)[1]
    # nối các chữ cùng dòng theo chiều ngang, dính cả dấu ở trên và dưới
    blob = cv2.dilate(ink, cv2.getStructuringElement(cv2.MORPH_RECT, (int(cao * 0.9), max(3, int(cao * 0.12)))))
    _, labels, stats, _ = cv2.connectedComponentsWithStats(blob)
    band = labels[max(0, y0 - top) + cao // 3: max(0, y0 - top) + 2 * cao // 3]
    area = np.bincount(band.ravel(), minlength=len(stats))
    area[0] = 0
    keep = np.flatnonzero(area > 0.04 * area.sum()) if area.sum() else []
    mask = np.isin(labels, keep)
    if not mask.any():
        return crop, ink > 0
    out = np.where(mask, crop, 255).astype(np.uint8)
    rows, cols = np.nonzero(mask)
    window = (slice(rows.min(), rows.max() + 1), slice(cols.min(), cols.max() + 1))
    return out[window], (ink[window] > 0) & mask[window]


def nan_thang(crop, ink):
    """Dò đường chân chữ (đường cong bậc 3), dịch từng cột cho thẳng. Trả về (ảnh, độ cong theo chiều cao chữ)."""
    cols = np.flatnonzero(ink.any(axis=0))
    if len(cols) < 40:
        return crop, 0.0
    bottom = np.array([np.flatnonzero(ink[:, c]).max() for c in cols], np.float64)
    heights = [np.ptp(np.flatnonzero(ink[:, c])) for c in cols]
    chu = max(10.0, float(np.percentile(heights, 80)))
    use = np.ones(len(cols), bool)
    for _ in range(6):  # bỏ dần các cột là đuôi chữ (g, y, p) và dấu nặng để đường bám đúng chân chữ
        fit = np.polyfit(cols[use], bottom[use], 3)
        off = bottom - np.polyval(fit, cols)
        limit = max(3.0, 0.15 * chu, float(np.percentile(np.abs(off[use]), 70)))
        use = np.abs(off) <= limit
        if use.sum() < 30:
            return crop, 0.0
    curve = np.polyval(fit, np.arange(crop.shape[1]).clip(cols[0], cols[-1]))
    bend = float(np.ptp(curve)) / chu
    if bend < CONG_IT_NHAT:
        return crop, bend
    shift = (curve - np.median(curve)).astype(np.float32)
    pad = int(np.abs(shift).max()) + 4
    big = cv2.copyMakeBorder(crop, pad, pad, 0, 0, cv2.BORDER_CONSTANT, value=255)
    mx, my = np.meshgrid(np.arange(big.shape[1], dtype=np.float32), np.arange(big.shape[0], dtype=np.float32))
    return cv2.remap(big, mx, my + shift, cv2.INTER_CUBIC, borderValue=255), bend


def sat_le(image):
    """Cắt sát vùng mực: PP-OCRv6 co ảnh theo chiều cao, thừa lề thì chữ còn quá nhỏ để đọc."""
    ink = cv2.threshold(image, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)[1]
    ink = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))  # bỏ chấm nhiễu
    points = cv2.findNonZero(ink)
    if points is None:
        return image
    x, y, w, h = cv2.boundingRect(points)
    return image[max(0, y - 6):y + h + 6, max(0, x - 10):x + w + 10]


def vien(image):
    return cv2.copyMakeBorder(image, 40, 40, 40, 40, cv2.BORDER_CONSTANT, value=255)


def cac_phien_ban(crop, ink):
    thang, bend = nan_thang(crop, ink)
    net = lambda g: cv2.addWeighted(g, 1.8, cv2.GaussianBlur(g, (0, 0), 2.0), -0.8, 0)
    den_trang = lambda g: cv2.adaptiveThreshold(g, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 41, 15)
    out = {"độ phân giải cao": crop, "tăng nét": net(crop), "tách nền đen trắng": den_trang(crop)}
    if bend >= CONG_IT_NHAT:
        out.update({"làm thẳng": thang, "làm thẳng + tăng nét": net(thang)})
    return {name: vien(image) for name, image in out.items()}, bend


def doc_lai(image):
    """Hai bộ đọc trên cùng một ảnh: (chữ Tesseract, chữ PP-OCRv6, độ khớp 0-1)."""
    tess = " ".join(bang.ocr_image(image, quy_trinh.TESSDATA, DPI_LAI))
    pp = quy_trinh.recognize(sat_le(image))[0]
    return tess, pp, giong(chuan(tess), chuan(pp))


def chon(old, readings):
    """Chỉ đề xuất thay khi hai bộ đọc khớp nhau, cùng con số, và không nhiều từ lạ hơn chữ cũ."""
    good = []
    for name, (tess, pp, agree) in readings.items():
        if (agree >= 0.92 and quy_trinh.NUMBER.findall(tess) == quy_trinh.NUMBER.findall(pp)
                and len(chuan(tess)) >= 0.9 * len(chuan(old))
                and len(sua_chu.strange_words(tess)) <= len(sua_chu.strange_words(old))):
            good.append((len(sua_chu.strange_words(tess)), -agree, -quy_trinh.mark_count(tess), name, tess))
    if not good:
        return None, None
    *_, name, text = min(good)
    return name, text


def dong_dung(truth, text):
    """Tỷ lệ giống (giữ nguyên dấu) với dòng đúng gần nhất, chỉ dùng cho trang mẫu."""
    squash = lambda t: " ".join(t.split())
    return max((giong(squash(line), squash(text)) for line in truth), default=0.0)


def anh(path, image):
    path.write_bytes(cv2.imencode(".png", image)[1].tobytes())  # cv2.imwrite không ghi được đường dẫn có dấu
    return path.name


def xu_ly(pdf, pages, tat_ca):
    out = pdf.with_name(pdf.stem + "_doc_lai")
    out.mkdir(exist_ok=True)
    truth_file = pdf.with_suffix(".json")
    truth = json.loads(truth_file.read_text(encoding="utf-8")) if truth_file.exists() else None
    rows, total = [], {"dong": 0, "thay": 0, "cong": 0, "giay": 0.0, "truoc": 0.0, "sau": 0.0}

    read_goc, seen = quy_trinh.read, []

    def ghi_lai(page, dpi):  # để biết lượt chính cuối cùng dùng ảnh đã xử lý hay trang gốc
        result = read_goc(page, dpi)
        seen.append((page, [i["b"] for i in result[1]]))
        return result

    quy_trinh.read = ghi_lai
    with pymupdf.open(pdf) as doc:
        for number in pages or range(1, doc.page_count + 1):
            page = doc[number - 1]
            seen.clear()
            result = quy_trinh.run(page, DPI_DAU, 4)
            if result["source"] != "ocr":
                print(f"Trang {number}: co san lop chu, khong can OCR")
                continue
            lines = [i for i in result["items"] if not i["cell"] and (tat_ca or i["flag"]) and i["t"].strip()]
            print(f"Trang {number}: {len(result['items'])} dong, doc lai {len(lines)} dong")
            if not lines:
                continue
            first = {tuple(i["b"]) for i in result["items"]}
            used = max(seen, key=lambda s: len(first & {tuple(b) for b in s[1]}))[0]
            if used is page:
                gray = bang.render(page, DPI_LAI)
            else:
                cleaned, _ = tien_xu_ly.clean(page, DPI_LAI, quy_trinh.TESSDATA)
                gray = bang.render(cleaned[0], DPI_LAI)
            for index, entry in enumerate(lines):
                started = time.time()
                crop, ink = tach_dong(gray, entry["b"])
                versions, bend = cac_phien_ban(crop, ink)
                readings = {name: doc_lai(image) for name, image in versions.items()}
                name, text = chon(entry["t"], readings)
                total["giay"] += time.time() - started
                total["dong"] += 1
                total["thay"] += bool(text) and text != entry["t"]
                total["cong"] += bend >= CONG_IT_NHAT
                stem = f"t{number}_d{index + 1}"
                before = anh(out / f"{stem}_goc.png", vien(crop))
                after = anh(out / f"{stem}_xu_ly.png", versions.get("làm thẳng", versions["tăng nét"]))
                score = ""
                if truth:
                    a = dong_dung(truth[number - 1], entry["t"])
                    b = dong_dung(truth[number - 1], text or entry["t"])
                    total["truoc"] += a
                    total["sau"] += b
                    score = f"<br>giống chữ đúng: {a:.0%} → <b>{b:.0%}</b>"
                detail = "".join(
                    f"<li>{html.escape(k)} (khớp {v[2]:.0%}): {html.escape(v[0])}</li>" for k, v in readings.items())
                verdict = f"<b>Đề xuất thay</b> ({html.escape(name)}): {html.escape(text)}" if text and text != entry["t"] \
                    else "Hai bộ đọc khớp với chữ cũ" if text else "Không đủ chắc: giữ chữ cũ, để người kiểm"
                rows.append(
                    f"<tr><td>Trang {number}, dòng {index + 1}<br>độ cong {bend:.0%}</td>"
                    f"<td><img src='{before}'><br><img src='{after}'></td>"
                    f"<td>Chữ cũ: {html.escape(entry['t'])}<br>{verdict}{score}<ul>{detail}</ul></td></tr>")
    quy_trinh.read = read_goc

    summary = (f"Doc lai {total['dong']} dong, trong do {total['cong']} dong cong; de xuat thay {total['thay']} dong; "
               f"trung binh {total['giay'] / max(1, total['dong']):.1f} giay/dong")
    if truth and total["dong"]:
        summary += f"; giong chu dung {total['truoc'] / total['dong']:.1%} -> {total['sau'] / total['dong']:.1%}"
    (out / "bao_cao.html").write_text(
        "<!doctype html><meta charset='utf-8'><style>body{font:14px sans-serif}td{border:1px solid #bbb;padding:8px;"
        "vertical-align:top}table{border-collapse:collapse}img{max-width:700px;border:1px solid #ddd}</style>"
        f"<p>{html.escape(summary)}</p><table>{''.join(rows)}</table>", encoding="utf-8")
    print(summary)
    print(f"Bao cao: {out / 'bao_cao.html'}")


MAU = [
    "Căn cứ Thông tư số 177/2025/TT-BQP ngày 15 tháng 9 năm 2025 của Bộ Quốc phòng",
    "quy định về công tác giáo dục và đào tạo trong các nhà trường quân đội;",
    "Xét đề nghị của Trưởng phòng Đào tạo tại Tờ trình số 482/TTr-ĐT ngày 20 tháng 10,",
    "Hiệu trưởng Trường Quân sự Quân khu 7 quyết định ban hành kế hoạch huấn luyện",
    "chiến sĩ mới năm 2026 cho các đơn vị trực thuộc, gồm những nội dung chủ yếu sau:",
    "Thời gian huấn luyện là 12 tuần, bắt đầu từ ngày 05 tháng 3 đến ngày 28 tháng 5.",
    "Quân số tham gia gồm 350 chiến sĩ, được biên chế thành ba đại đội huấn luyện.",
    "Các cơ quan, đơn vị có trách nhiệm bảo đảm đầy đủ vũ khí, trang bị, thao trường,",
    "tài liệu và kinh phí theo đúng quy định hiện hành, tuyệt đối an toàn về người.",
    "Quyết định này có hiệu lực kể từ ngày ký. Thủ trưởng các đơn vị chịu trách nhiệm",
    "tổ chức thực hiện nghiêm túc và báo cáo kết quả về Ban Giám hiệu trước ngày 10.",
]


def tao_mau(folder):
    """Ba trang A4 giả lập: trang 1 võng nhẹ, trang 2 cong mạnh phía gáy sách (200 DPI), trang 3 vừa cong vừa nhạt, nhiễu (130 DPI)."""
    from PIL import Image, ImageDraw, ImageFont

    folder.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(7)
    font = ImageFont.truetype("C:/Windows/Fonts/times.ttf", 52)
    doc = pymupdf.open()
    for sag, spine, blur, noise, ink, width in ((22, 0, 0.9, 9, 20, 1654), (25, 95, 1.1, 9, 20, 1654), (20, 60, 1.1, 22, 110, 1075)):
        sheet = Image.new("L", (2480, 3508), 255)
        draw = ImageDraw.Draw(sheet)
        for row, text in enumerate(MAU):
            draw.text((230, 450 + row * 190), text, font=font, fill=ink)
        flat = np.array(sheet)
        h, w = flat.shape
        mx, my = np.meshgrid(np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32))
        u = mx / w
        my = my - (sag * np.sin(np.pi * u) + spine * np.exp(-u / 0.16)).astype(np.float32)
        bent = cv2.remap(flat, mx, my, cv2.INTER_CUBIC, borderValue=255)
        bent = cv2.resize(bent, (width, width * 3508 // 2480), interpolation=cv2.INTER_AREA)
        bent = cv2.GaussianBlur(bent, (0, 0), blur)
        bent = np.clip(bent + rng.normal(0, noise, bent.shape), 0, 255).astype(np.uint8)
        page = doc.new_page(width=595, height=842)
        page.insert_image(page.rect, stream=cv2.imencode(".png", bent)[1].tobytes())
    pdf = folder / "mau_cong.pdf"
    doc.save(pdf)
    pdf.with_suffix(".json").write_text(json.dumps([MAU] * 3, ensure_ascii=False), encoding="utf-8")
    return pdf


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("pdf", nargs="?", type=Path)
    parser.add_argument("--mau", type=Path, help="tạo trang mẫu vào thư mục này rồi thử")
    parser.add_argument("--trang", help="ví dụ 1,3,4")
    parser.add_argument("--tat-ca", action="store_true", help="đọc lại mọi dòng, không chỉ dòng bị đánh dấu")
    args = parser.parse_args()
    if args.mau:
        args.pdf = tao_mau(args.mau)
    if not args.pdf or not args.pdf.is_file():
        parser.error("cần đường dẫn tệp PDF, hoặc --mau <thư mục>")
    xu_ly(args.pdf.resolve(), [int(n) for n in args.trang.split(",")] if args.trang else None, args.tat_ca)


if __name__ == "__main__":
    main()
