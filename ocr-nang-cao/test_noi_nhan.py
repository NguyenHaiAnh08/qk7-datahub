"""Thử bỏ khối Nơi nhận. Chạy: venv\\Scripts\\python -X utf8 test_noi_nhan.py (trong ocr-nang-cao)."""
import sys, pymupdf
sys.path.insert(0, ".")
import quy_trinh as q

W = 594
def e(x0, y0, x1, y1, t): return {"b": [x0, y0, x1, y1], "t": t}
bad = 0
def check(name, cond):
    global bad
    print(("ĐẠT  " if cond else "LỖI  ") + name); bad += (not cond)

items = [e(100, 600, 500, 612, "Điều 3. thi hành"), e(388, 642, 501, 660, "KT. BỘ TRƯỞNG"),
         e(105, 659, 156, 672, "Nơi nhận:"), e(396, 659, 493, 672, "THỨ TRƯỞNG"),
         e(106, 672, 264, 687, "- Các đ/c Lãnh đạo;"), e(437, 672, 439, 687, "("),
         e(106, 711, 233, 723, "- UBND các tỉnh;"), e(386, 713, 413, 742, "3"),
         e(107, 750, 155, 763, "- Cổng Thông"), e(175, 750, 198, 763, "tin điện"), e(242, 750, 277, 763, "(đề đăng"),
         e(289, 750, 301, 763, "tải);"), e(470, 750, 475, 763, "x"), e(400, 770, 540, 782, "Nguyễn Văn Hiền")]
gone = q.distribution_drop(items, W)
kept = [i["t"] for i in items if id(i) not in gone]
check("bỏ Nơi nhận và mọi dòng danh sách, kể cả dòng nối tiếp", not any(t.startswith(("Nơi", "-", "(đề", "tin")) or t == "tải);" for t in kept))
check("bỏ mảnh vụn con dấu ở cột phải dưới tiêu đề", not any(t in ("(", "3", "x") for t in kept))
check("giữ nội dung trên, tiêu đề chữ ký và họ tên", kept == ["Điều 3. thi hành", "KT. BỘ TRƯỞNG", "THỨ TRƯỞNG", "Nguyễn Văn Hiền"])
check("không có Nơi nhận thì không bỏ gì", q.distribution_drop(items[:2] + items[3:4], W) == set())
check("'Nơi nhận' ở nửa phải không bị coi là khối", q.distribution_drop([e(400, 100, 480, 112, "Nơi nhận:"), e(400, 120, 480, 132, "- a")], W) == set())
sys.exit(1 if bad else 0)
