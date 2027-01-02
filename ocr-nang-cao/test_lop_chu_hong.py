"""Thử phát hiện lớp chữ PDF hỏng mã. Chạy: python -X utf8 test_lop_chu_hong.py (trong ocr-nang-cao)."""
import sys, pymupdf
sys.path.insert(0, ".")
import quy_trinh as q

GOOD = ("Căn cứ Luật Tổ chức Quân đội nhân dân Việt Nam; Bộ trưởng Bộ Quốc phòng ban hành quy định về "
        "quản lý tài liệu và bảo đảm an toàn thông tin trong toàn quân, áp dụng đối với mọi cơ quan đơn vị. ") * 2
TABLE = "\n".join(f"{i}  12.345.678  {i*3}.5%  (a) 1) 2) 3) {i}/2026" for i in range(1, 40))
ok = 0
def check(name, cond):
    global ok
    print(("ĐẠT  " if cond else "LỖI  ") + name); ok += (not cond)

check("văn bản tiếng Việt thường không bị chặn", q.broken_layer(GOOD) is None)
check("trang bảng nhiều số không bị chặn", q.broken_layer(TABLE) is None)
check("(cid:n) bị chặn", q.broken_layer("(cid:12)(cid:40)(cid:7) " * 30) is not None)
check("U+FFFD bị chặn", q.broken_layer(("\ufffd\ufffdab " * 100)) is not None)
check("PUA bị chặn", q.broken_layer(("\ue001\ue002\ue003 " * 100)) is not None)
check("chữ dài nhưng không có chữ cái (mất ToUnicode) bị chặn", q.broken_layer("#$%&*+=~^|<>[]{} " * 40) is not None)

# PDF thật: lớp chữ toàn ký tự PUA nhưng rất dài (bẫy điều kiện len>=50 cũ)
FONT = "C:/Windows/Fonts/arial.ttf"
doc = pymupdf.open(); page = doc.new_page()
page.insert_textbox(pymupdf.Rect(40, 40, 550, 800), "#$%&*+=~^|<>[] " * 60, fontsize=9)
page2 = doc.new_page(); page2.insert_font(fontname="arial", fontfile=FONT); page2.insert_textbox(pymupdf.Rect(40, 40, 550, 800), GOOD, fontsize=9, fontname="arial")
d1, i1 = q.inspect(doc[0]); d2, i2 = q.inspect(doc[1])
print("  trang hỏng:", d1, i1, "| trang tốt:", d2, i2)
check("PDF thật lớp chữ hỏng: không coi là chữ số", d1 is False and any("lớp chữ PDF" in x for x in i1))
check("PDF thật lớp chữ tốt: vẫn chữ số", d2 is True)
sys.exit(1 if ok else 0)
