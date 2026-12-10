"""Lọc cảnh báo vô hại của Tesseract (nhúng trong PyMuPDF) khỏi cửa sổ dịch vụ.

Tesseract in thẳng ra luồng lỗi của hệ thống, nên tạm hứng luồng đó vào tệp rồi in lại mọi dòng,
trừ các dòng "tham số của bộ nhận dạng cũ" trong NOISE. Lỗi và cảnh báo khác vẫn hiện.
"""
import os
import tempfile
import threading
from contextlib import contextmanager

NOISE = (
    b"Parameter not found: classify_misfit_junk_penalty",
    b"Parameter not found: language_model_ngram_on",
    # khung chữ chỉ rộng vài điểm ảnh (vạch kẻ, vết bẩn): Tesseract bỏ qua, trang vẫn đọc tiếp
    b"Image too small to scale!!",
    b"Line cannot be recognized!!",
)
_lock = threading.Lock()


@contextmanager
def loc_canh_bao():
    with _lock, tempfile.TemporaryFile() as caught:
        saved = os.dup(2)
        os.dup2(caught.fileno(), 2)
        try:
            yield
        finally:
            os.dup2(saved, 2)
            os.close(saved)
            caught.seek(0)
            for line in caught.read().splitlines(keepends=True):
                if not any(text in line for text in NOISE):
                    os.write(2, line)
