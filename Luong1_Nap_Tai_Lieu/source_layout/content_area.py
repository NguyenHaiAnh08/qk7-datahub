"""Keep only the document's content area; margins and closing blocks are not indexed.
Chỉ giữ vùng nội dung văn bản; chữ ngoài lề và khối kết thúc không được lập chỉ mục.

Excluded regions still become paragraph records (for source audit and page-region answers),
but never chunks. / Vùng bị loại vẫn lưu thành bản ghi đoạn (để kiểm toán nguồn và trả lời bằng
vùng trang) nhưng không tạo chunk.
"""
import re
import unicodedata

# Closing blocks shown as page regions instead of text. / Khối kết thúc hiển thị bằng vùng trang thay cho chữ.
EXCLUDED_ROLES = {"recipients", "signature", "signature_name"}
EXCLUDED = "excluded_block"
MARGIN_LABEL = "Ngoài vùng nội dung"

EDGE = .08        # Top/bottom band where running headers and page numbers sit. / Dải mép trên/dưới chứa đầu trang, số trang.
SIDE = .08        # Left/right band for side marks. / Dải mép trái/phải chứa ký hiệu bên lề.
NARROW = .06      # Width of a lone side mark or page number. / Bề rộng của ký hiệu lề hoặc số trang đứng riêng.
PAGE_NUMBER = re.compile(r"[-–]?\s*(?:trang\s*)?\d{1,4}\s*(?:/\s*\d{1,4})?\s*[-–]?")
# E-signature stamps printed in the margin: "Cơ quan phát hành: …", "Người ký: …", "Thời gian ký: …".
# Dòng ký số in ở lề trang.
# A few junk marks (an emblem read as "<4") may lead the line. / Vài ký tự rác (quốc huy đọc thành "<4") có thể đứng đầu dòng.
STAMP = re.compile(r"^\W{0,3}\w{0,2}\W{0,3}(?:(?:co quan\s*)?(?:phat hanh|ban hanh)|co quan|nguoi ky|thoi gian ky|ky boi|ky so boi|email|ngay ky)\s*:")


def _fold(text):
    value = unicodedata.normalize("NFD", (text or "").lower().replace("đ", "d"))
    return "".join(c for c in value if unicodedata.category(c) != "Mn").strip()


def outside_content(region):
    """True for text outside the content frame. / Đúng với chữ nằm ngoài khung nội dung."""
    if region.get("kind") in ("table", "formula") or not (region.get("text") or "").strip():
        return False
    x0, y0, x1, y1 = region["box"]
    text = region["text"].strip()
    at_edge = y1 <= EDGE or y0 >= 1 - EDGE
    if at_edge and x1 - x0 <= NARROW * 1.5 and PAGE_NUMBER.fullmatch(_fold(text)):
        return True
    if at_edge and STAMP.match(_fold(text)):
        return True
    return x1 - x0 <= NARROW and (x1 <= SIDE or x0 >= 1 - SIDE)


def exclude(paragraph, role):
    """Turn a paragraph into a stored-but-unindexed block. / Biến đoạn thành khối được lưu nhưng không lập chỉ mục."""
    paragraph.update(kind=EXCLUDED, block_role=role, heading=None)
    return paragraph
