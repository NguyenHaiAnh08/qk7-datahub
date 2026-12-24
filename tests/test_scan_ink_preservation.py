"""Soft scans must keep every printed stroke; only a real watermark is erased.
Bản quét mờ phải giữ mọi nét chữ in; chỉ xóa watermark thật."""
import cv2
import numpy as np
import pytest

from document_core import image_layers


def soft_page(noise=9, blur=1.4, watermark=None):
    """Printed lines with small accents, blurred and grainy like a poor scan. / Dòng chữ in có dấu nhỏ, mờ và nhiễu như bản quét kém."""
    width, height = 1984, 2806
    text = np.full((height, width), 255, np.uint8)
    for y in range(200, 2600, 62):
        cv2.putText(text, 'Van ban quy dinh ve nhung dieu can thuc hien', (170, y), cv2.FONT_HERSHEY_COMPLEX, 1.9, 40, 3)
        for x in range(200, 1700, 90):
            cv2.line(text, (x, y-46), (x+9, y-54), 90, 2)  # tone marks / dấu thanh
    if watermark:
        layer = np.full((height, width), 255, np.uint8)
        cv2.putText(layer, 'BAN SAO', (240, 1700), cv2.FONT_HERSHEY_SIMPLEX, width/260, watermark, width//110)
        text = np.minimum(text, layer)
    soft = cv2.GaussianBlur(text, (0, 0), blur).astype(np.float32)
    soft += np.random.default_rng(3).normal(0, noise, soft.shape)
    gray = np.clip(soft, 0, 255).astype(np.uint8)
    return cv2.cvtColor(gray, cv2.COLOR_GRAY2RGB)


@pytest.mark.parametrize('noise,blur', [(0, 1.2), (9, 2.2), (16, 3.2)])
def test_soft_print_is_not_a_watermark(noise, blur):
    page = soft_page(noise, blur)
    marks = image_layers.analyze(page)
    assert not marks['watermark']
    assert np.array_equal(image_layers.clean(page, marks), page)


@pytest.mark.parametrize('shade', [205, 225])
def test_real_watermark_is_erased_but_accents_elsewhere_stay(shade):
    page = soft_page(2, 1.4, watermark=shade)
    marks = image_layers.analyze(page)
    assert marks['watermark']
    out = image_layers.clean(page, marks)
    # Lines far from the watermark are untouched. / Dòng ở xa watermark không bị động tới.
    assert np.array_equal(out[150:1000], page[150:1000])
    # Most gray added by the watermark is gone; what overlaps the halo of print is kept on purpose.
    # Phần lớn vùng xám do watermark thêm vào đã mất; chỗ chồng lên viền chữ in được cố ý giữ lại.
    plain = soft_page(2, 1.4)
    gray = lambda image: ((image[1300:1750, 200:, 0] > 180) & (image[1300:1750, 200:, 0] < 236)).sum()
    assert gray(page) > gray(plain) * 1.5
    assert gray(out) - gray(plain) < .35 * (gray(page) - gray(plain))
