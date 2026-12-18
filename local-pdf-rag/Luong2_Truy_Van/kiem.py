"""Verify numbers, image crops and source scope before publishing claims. / Kiểm chứng số, ảnh cắt và phạm vi nguồn trước khi phát từng ý."""
import json
import operator
import re
import subprocess
import tempfile
from decimal import Decimal, DecimalException
from pathlib import Path

from runtime_support.resource_paths import TESSERACT_DIR
from source_locator import pages_for, format_pages

NUM = re.compile(r"(?<!\w)[+-]?\d+(?:[.,]\d+)*(?!\w)")
OPS = {"+": operator.add, "-": operator.sub, "*": operator.mul, "/": operator.truediv}


def numeric(answer, quote, calc):
    """Compare answer numbers with quotes and recompute declared operations using Decimal. / So số trong lời đáp với trích dẫn; tính lại phép toán khai báo bằng Decimal."""
    # Answer numbers must occur in the exact quote or match a recomputed declared calculation. / Khi kiểm tra trích dẫn nguyên văn, mọi chuỗi số trong câu trả lời phải có trong trích dẫn hoặc là kết quả của phép tính khai báo đã được tính lại.

    known = set(NUM.findall(quote))
    if calc:
        try:
            a, op, b, result = calc
            if not all(isinstance(x, str) for x in calc) or a not in known or b not in known:
                return False
            # Convert decimal commas to dots and compare with Decimal arithmetic. / Đổi dấu phẩy thập phân thành dấu chấm và tính bằng Decimal để so kết quả theo số thập phân.
            x, y, z = (Decimal(t.replace(",", ".")) for t in (a,b,result))
            if not z.is_finite() or OPS[op](x,y) != z:
                return False
            known.add(result)
        except (ValueError, TypeError, KeyError, DecimalException):
            return False
    return set(NUM.findall(answer)) <= known


def image_quote(image, bbox, quote, *, complete=False):
    """Independently OCR cited crops; send ambiguous regions for review. / OCR độc lập trên vùng được dẫn để xác nhận chữ; vùng mơ hồ chuyển sang duyệt."""
    from PIL import Image
    if not isinstance(bbox, list) or len(bbox) != 4 or not all(type(x) in (int,float) for x in bbox):
        return False
    # Use normalized left/top/right/bottom coordinates with positive area. / Bốn số là trái, trên, phải, dưới theo tỷ lệ ảnh. Hai cạnh phải tạo thành vùng có diện tích dương.
    x,y,r,b = bbox
    if not (0 <= x < r <= 1 and 0 <= y < b <= 1):
        return False
    # Read the full horizontal band for claims so the crop cannot hide a qualifier. / Đọc cả dải ngang của ý để ảnh cắt không giấu điều kiện.
    if complete:
        x, r = 0, 1
    with tempfile.TemporaryDirectory() as tmp, Image.open(image) as im:
        path = Path(tmp) / "crop.png"
        # Convert ratios to pixels and keep both crop dimensions at least one pixel before independent OCR. / Đổi tỷ lệ sang pixel và giữ vùng cắt rộng, cao ít nhất một pixel trước khi OCR độc lập.
        im.crop((int(x*im.width), int(y*im.height), max(int(r*im.width),int(x*im.width)+1),
                 max(int(b*im.height),int(y*im.height)+1))).save(path)
        try:
            raw = subprocess.check_output([str(TESSERACT_DIR / "tesseract.exe"), str(path),
                                          "stdout", "-l", "vie+eng", "--tessdata-dir",
                                          str(TESSERACT_DIR / "tessdata")],
                                          timeout=45, encoding="utf-8", stderr=subprocess.DEVNULL)
        except (OSError, subprocess.SubprocessError):
            return False
        if complete:
            from claim_support import canonical, statements

            return canonical(quote) in statements(raw)
        return " ".join(quote.casefold().split()) in " ".join(raw.casefold().split())


def verify(line, kho, image, *, details=False):
    """Recheck permissions at publication and discard unsupported claims. / Tái mở phạm vi quyền tại lúc phát, trả chứng cứ đã kiểm tra hoặc bỏ ý lỗi."""
    try:
        obj = json.loads(line)
        cid, quote, answer = (obj[k] for k in ("id","quote","answer"))
        if not all(isinstance(x,str) and x.strip() for x in (answer,quote)):
            return
        if not numeric(answer, quote, obj.get("calc")):
            return
        # Publish image claims only when Tesseract finds the quote inside the specified box. / Nguồn ảnh. Chỉ phát ý khi Tesseract đọc được trích dẫn trong đúng vùng bbox.
        if cid == "IMG" and image and image_quote(image,obj.get("bbox"),quote):
            if details:
                return answer, quote, ("image", image.name), image.name, str(obj["bbox"])
            return answer + f" [Ảnh {image.name}, vùng {obj['bbox']}]\n  “{quote}”"
        if type(cid) is int and kho:
            # Recheck stored version and permissions, then locate the exact quote for document/page/chunk citations. / Nguồn kho. Đọc lại phiên bản và quyền tại lúc phát ý, rồi tìm trích dẫn nguyên văn trong đoạn để tạo dẫn nguồn gồm tài liệu, phiên bản, trang và ID đoạn.

            scope = kho.scope()
            row = kho.chunks([cid], scope).get(cid)
            if row and quote not in row["raw"]:
                # PDF/OCR may insert line breaks or extra whitespace between words. / PDF/OCR có thể xuống dòng hoặc thêm khoảng trắng giữa các từ.
                pattern = r"\s+".join(re.escape(word) for word in quote.split())
                match = re.search(pattern, row["raw"])
                if match:
                    quote = match.group()
            if row and quote in row["raw"]:
                if details:
                    source = scope[row["version"]]
                    return (answer, quote, ("document", row["version"]),
                            source.get("name") or source["doc"], pages_for(row))
                return f"{answer} [{scope[row['version']]['doc']}, v{row['version']}, trang {format_pages(pages_for(row))}, đoạn {cid}]\n  “{quote}”"
    except (ValueError, TypeError, KeyError):
        return
