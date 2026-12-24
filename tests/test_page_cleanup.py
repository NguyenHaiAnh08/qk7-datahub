"""Scanner text-layer screening and page cleanup / Lọc lớp chữ máy quét và làm sạch trang."""

import numpy as np
from PIL import Image, ImageDraw

from document_core.page_cleanup import clean_page, flatten_background, needs_flatten
from language_core.vietnamese_syllables import is_syllable, plausibility
from Luong1_Nap_Tai_Lieu.source_layout.native_screen import judge, screen_hidden_native


def test_syllables_accept_real_words_and_reject_scan_noise():
    words = 'Bộ Quốc phòng nghiêng khuya gì giường quyền thuở người ngoằn khuỷu hoạch thuyết ở ý'.split()
    assert all(map(is_syllable, words))
    assert not any(map(is_syllable, ['QUÔC', 'Jbỉ', 'rvj', 'DI?M', 'mr']))
    assert plausibility('b) Xe làm nhiệm vụ số 03/2025/NĐ-CP') == 1.0
    assert plausibility('Số GPHN QY230305') == 1.0
    assert plausibility("m r t r e c n z c rvj'7.") < .3


def test_judge_drops_only_layers_clearly_worse_than_ocr():
    assert judge('Quan ly, chuyen giao, ket noi', 'Quản lý, chuyển giao, kết nối') == 'ACCENTLESS_LAYER'
    assert judge('THANG DI?M CH?M THI KH?I', 'THANG ĐIỂM CHẤM THI KHỐI') == 'IMPLAUSIBLE_LAYER'
    # A good layer beside a bad OCR stays for human review / Lớp tốt cạnh OCR kém vẫn giữ để người xác minh.
    assert judge('Bộ Quốc phòng', 'B ộ QUÔC PHÒNG') is None
    assert judge('Quản lý', 'Quan ly') is None
    # An accented layer that differs by a mark is a real dispute / Lớp đã có dấu, khác một dấu là tranh chấp thật.
    assert judge('Độc lập - Tự do - Hạnh phúc', 'Độc lập - Tự đo - Hạnh phúc') is None


def test_screen_keeps_visible_text_and_lines_without_ocr():
    box = [.1, .1, .6, .13]
    ocr = [dict(text='Quản lý, chuyển giao', box=[.1, .1, .6, .13])]
    hidden = dict(text='Quan ly, chuyen giao', box=box, native_hidden=True)
    visible = dict(text='Quan ly, chuyen giao', box=box)
    alone = dict(text='m r t r e c', box=[.1, .5, .6, .53], native_hidden=True)
    kept, dropped = screen_hidden_native([hidden, visible, alone], ocr)
    assert kept == [visible, alone]
    assert [d['reason'] for d in dropped] == ['ACCENTLESS_LAYER']
    # A whole table never stands in for one of its lines / Cả bảng không thay cho một dòng của nó.
    table = dict(kind='table', text='Tên chất hóa theo tiếng Việt', box=[0., 0., 1., 1.])
    english = dict(text='methylphosphonofluoridate', box=box, native_hidden=True)
    assert screen_hidden_native([english], [table]) == ([english], [])


def _page():
    """White page with black lines, a red mark and a brown stain / Trang trắng có dòng đen, dấu đỏ và vết ố nâu."""
    image = Image.new('RGB', (800, 1000), 'white')
    draw = ImageDraw.Draw(image)
    for y in range(120, 900, 40):
        draw.rectangle([80, y, 720, y + 8], fill=(20, 20, 20))
    draw.ellipse([560, 700, 700, 840], outline=(200, 30, 30), width=6)
    a = np.asarray(image).astype(np.float32)
    yy, xx = np.mgrid[0:1000, 0:800]
    stain = np.exp(-(((xx - 300) / 160.) ** 2 + ((yy - 400) / 120.) ** 2))[..., None]
    a *= 1 - .3 * stain * np.array([0., .3, .8])
    return Image.fromarray(a.astype(np.uint8))


def test_flatten_only_when_paper_is_stained():
    clean = Image.new('RGB', (800, 1000), 'white')
    ImageDraw.Draw(clean).rectangle([80, 120, 720, 128], fill=(20, 20, 20))
    assert not needs_flatten(clean) and needs_flatten(_page())


def test_flatten_whitens_stain_but_keeps_ink_and_colour():
    clean = np.asarray(flatten_background(_page())).astype(int)
    assert clean[420, 300].min() >= 250          # Stain centre between lines / Tâm vết ố giữa hai dòng.
    assert clean[404, 300].max() <= 60           # Black line under the stain / Dòng đen dưới vết ố.
    red = clean[770, 562]
    assert red[0] > 150 and red[1] < 90          # Seal ink stays red / Mực dấu vẫn đỏ.


def test_clean_page_measures_and_removes_skew():
    page = _page().rotate(3, expand=True, fillcolor='white')
    fixed, info = clean_page(page)
    assert info['flattened'] and abs(info['skew'] + 3) <= .3
    assert fixed.size[0] > page.size[0] - 5


def test_raster_mapping_undoes_upright_rotation():
    """A box read on the turned page maps back to the original corner. / Hộp đọc trên trang đã dựng thẳng quay về đúng góc gốc."""
    from Luong1_Nap_Tai_Lieu.ocr2docx_adapter import RasterMapping
    # Mark the top-left corner of an upside-down page / Đánh dấu góc trên-trái của trang lộn ngược.
    page = Image.new('RGB', (400, 600), 'white')
    ImageDraw.Draw(page).rectangle([20, 30, 60, 50], fill='black')
    for rotation in (90, 180, 270):
        upright = page.rotate(-rotation, expand=True)
        ys, xs = np.nonzero(np.asarray(upright.convert('L')) < 128)
        box = RasterMapping(page.size, upright.size, -rotation).box([int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1])
        assert np.allclose(box, [20 / 400, 30 / 600, 60 / 400, 50 / 600], atol=.01), (rotation, box)


def test_upright_retry_runs_only_on_garbage_and_keeps_better(monkeypatch):
    """Good OCR skips OSD; garbage OCR is re-read upright only when better. / OCR tốt bỏ qua OSD; OCR rác chỉ đọc lại khi tốt hơn."""
    from pathlib import Path
    import document_core.page_cleanup as cleanup
    from Luong1_Nap_Tai_Lieu.source_layout.orientation_retry import upright_retry

    class Vision:
        config, models = {'tesseract': 'tesseract.exe', 'tessdata': 'tessdata'}, Path('.')
    calls = []
    monkeypatch.setattr(cleanup, 'orientation', lambda *a: calls.append(a) or (180, 9.))
    good = ([{'text': 'Bộ Quốc phòng ban hành thông tư'}], [], {})
    garbage = ([{'text': 'ɐɥd ʇɐp uoɥ ƃuɐq'}], [], {})
    reread = lambda *a, rotation: ([{'text': 'Điều 1. Phạm vi điều chỉnh'}], [], {'rotation': rotation})
    assert upright_retry(Vision, None, 'p.png', '.', 1, good, reread) is good and not calls
    assert upright_retry(Vision, None, 'p.png', '.', 1, garbage, reread)[2] == {'rotation': 180}
    worse = lambda *a, rotation: ([{'text': 'xq zz'}], [], {})
    assert upright_retry(Vision, None, 'p.png', '.', 1, garbage, worse) is garbage


def test_soft_scan_is_sharpened():
    """A blurred page is sharpened; a crisp one is left alone. / Trang mờ được làm nét; trang nét giữ nguyên."""
    import cv2
    import numpy as np
    from PIL import Image
    from document_core.page_cleanup import blurred, clean_page
    crisp = np.full((1200, 900, 3), 255, np.uint8)
    for y in range(80, 1150, 30):
        cv2.putText(crisp, "Dieu 1. Pham vi dieu chinh", (40, y), cv2.FONT_HERSHEY_SIMPLEX, .7, (0, 0, 0), 2)
    soft = cv2.GaussianBlur(crisp, (0, 0), 2.5)
    assert not blurred(Image.fromarray(crisp)) and blurred(Image.fromarray(soft))
    assert clean_page(Image.fromarray(soft), deskew=False)[1]["sharpened"]
    assert not clean_page(Image.fromarray(crisp), deskew=False)[1]["sharpened"]
