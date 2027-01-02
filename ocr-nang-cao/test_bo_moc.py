"""Thử bỏ mộc đỏ mà giữ chữ đen và đường kẻ. Chạy: venv\\Scripts\\python -X utf8 test_bo_moc.py (trong ocr-nang-cao)."""
import sys, cv2, numpy as np
sys.path.insert(0, ".")
import tien_xu_ly as t

bad = 0
def check(name, cond):
    global bad
    print(("ĐẠT  " if cond else "LỖI  ") + name); bad += (not cond)

img = np.full((600, 800, 3), 255, np.uint8)
cv2.line(img, (50, 300), (750, 300), (0, 0, 0), 3)          # đường kẻ bảng
cv2.putText(img, "TEXT", (100, 250), cv2.FONT_HERSHEY_SIMPLEX, 2, (0, 0, 0), 4)  # chữ đen
# mộc đỏ đặc phủ lên cả hai
over = img.copy(); ov = over.copy(); cv2.circle(ov, (200, 280), 60, (200, 30, 40), -1)
over = np.where((img < 50).all(axis=2, keepdims=True), (img * 0.5 + np.array([60, 5, 5]) * 0.5).astype(np.uint8), ov)  # chữ đen dưới mực: đỏ sẫm
gray, share = t.remove_red(over)
ink = gray[(img < 50).all(axis=2)]
bg = gray[(np.abs(img.astype(int) - 255).sum(axis=2) == 0) & (cv2.circle(np.zeros((600, 800), np.uint8), (200, 280), 45, 1, -1) > 0)]
check("phát hiện mộc", share > 0.0005)
check("nền mộc thành trắng", bg.size > 0 and np.median(bg) > 190)
check("chữ đen và đường kẻ dưới mộc vẫn tối", ink.size > 0 and np.median(ink) < 120)
plain = np.full((100, 100, 3), 255, np.uint8); cv2.line(plain, (0, 50), (99, 50), (0, 0, 0), 2)
g2, s2 = t.remove_red(plain)
check("trang không có mộc giữ nguyên", s2 == 0.0 and int(g2[50, 10]) < 60)
sys.exit(1 if bad else 0)
