"""Page marks: red seals, signatures, watermark and PDF digital signatures.
Dấu trên trang: dấu mộc đỏ, chữ ký, watermark và chữ ký số trong PDF.

Marks are stored as non-blocking review entries (status IMAGE_MARK) so they
travel with the page through checkpoints and revisions without touching text.
Dấu được lưu thành mục xác minh không chặn (IMAGE_MARK) để đi cùng trang qua
các mốc lưu và phiên bản mà không đổi chữ nguồn.
"""
import json
import re
import shutil

import numpy as np
from PIL import Image

from document_core import image_layers

MARK_STATUS = 'IMAGE_MARK'
KIND_NAMES = {'seal': 'dấu mộc đỏ', 'signature': 'chữ ký tay (mực màu)',
              'watermark': 'watermark', 'digital_signature': 'chữ ký số'}


def _enabled(config):
    return (config or {}).get('image_layers', {}).get('enabled', True)


def _red_ink(config):
    # Framed red stamps are cleaned unless turned off. / Dấu đỏ có khung được làm sạch trừ khi tắt.
    return (config or {}).get('image_layers', {}).get('red_ink', True)


def _pdf_date(value):
    # PDF dates look like D:20250314093000+07'00' / Ngày PDF dạng D:20250314093000+07'00'.
    m = re.match(r"D:(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?", value or '')
    if not m: return value or None
    y, mo, d, h, mi = m.groups()
    return f"{d}/{mo}/{y}" + (f" {h}:{mi or '00'}" if h else '')


def _sig_value(doc, xref, key):
    kind, value = doc.xref_get_key(xref, key)
    if kind == 'string': return value.strip() or None
    return None


def digital_signatures(page):
    """Signature fields of the PDF on this page; validity is not checked.
    Trường chữ ký số của PDF trên trang; không kiểm tra hiệu lực chứng thư.
    """
    import pymupdf
    found = []
    try:
        widgets = list(page.widgets() or [])
    except (RuntimeError, ValueError):
        return found
    width, height = page.rect.width, page.rect.height
    for widget in widgets:
        if widget.field_type != pymupdf.PDF_WIDGET_TYPE_SIGNATURE: continue
        doc, item = page.parent, dict(kind='digital_signature', field=widget.field_name)
        kind, ref = doc.xref_get_key(widget.xref, 'V')
        if kind == 'xref':
            sig = int(ref.split()[0])
            item.update(signer=_sig_value(doc, sig, 'Name'), signed_at=_pdf_date(_sig_value(doc, sig, 'M')),
                        reason=_sig_value(doc, sig, 'Reason'), location=_sig_value(doc, sig, 'Location'))
        else:
            item['unsigned'] = True  # empty field waiting for a signature / trường ký còn trống
        r = widget.rect
        if r.width > 0 and r.height > 0:
            item['box'] = [round(max(0, r.x0/width), 4), round(max(0, r.y0/height), 4),
                           round(min(1, r.x1/width), 4), round(min(1, r.y1/height), 4)]
        found.append(item)
    return found


def _store(folder, page_no, marks):
    (folder/f'{page_no}-layers.json').write_text(json.dumps(marks, ensure_ascii=False), encoding='utf-8')


def load(folder, page_no):
    """Marks saved for a page, or none / Dấu đã lưu của trang, nếu có."""
    try:
        return json.loads((folder/f'{page_no}-layers.json').read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return {}


def prepare_render(config, image_path, folder, page_no):
    """Detect layers on the OCR render and replace it with the cleaned copy.
    Dò lớp trên ảnh OCR rồi thay bằng bản đã làm sạch; giữ bản gốc bên cạnh.
    """
    if not _enabled(config): return {}
    with Image.open(image_path) as opened:
        rgb = np.asarray(opened.convert('RGB'))
    marks = image_layers.analyze(rgb, red_ink=_red_ink(config))
    if marks['seals'] or marks.get('stamps') or marks['signatures'] or marks['watermark'] or marks.get('codes'):
        cleaned = image_layers.clean(rgb, marks)
        if cleaned is not rgb:
            shutil.copyfile(image_path, folder/f'{page_no}-original.png')
            Image.fromarray(cleaned).save(image_path)
            marks['cleaned'] = True
    _store(folder, page_no, marks)
    return marks


def detect_native(config, page, folder, page_no):
    """Pages with exact text but embedded images still get a cheap mark scan.
    Trang có lớp chữ chuẩn nhưng chứa ảnh vẫn được dò dấu ở độ phân giải thấp.
    """
    if not _enabled(config): return {}
    import pymupdf
    zoom = 110/72
    pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
    rgb = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width, 3)
    marks = image_layers.analyze(rgb, red_ink=_red_ink(config))
    marks['watermark'] = False  # native text never reads watermark pixels / chữ native không đọc điểm ảnh watermark
    _store(folder, page_no, marks)
    return marks


def clean_crop(image, bounds, folder, page_no):
    """Apply the page's marks to a re-read crop / Áp dấu của trang vào ảnh cắt đọc lại."""
    marks = load(folder, page_no)
    # Only pages that passed the page-level safety check / Chỉ trang đã qua kiểm tra an toàn cấp trang.
    if not marks.get('cleaned'): return image
    rgb = np.asarray(image.convert('RGB'))
    cleaned = image_layers.clean(rgb, marks, offset=bounds, guard=False)
    return image if cleaned is rgb else Image.fromarray(cleaned)


def _covered(box, seal):
    # Share of the line's area inside the seal. / Tỷ lệ diện tích dòng nằm trong dấu.
    w = max(0., min(box[2], seal[2]) - max(box[0], seal[0])); h = max(0., min(box[3], seal[3]) - max(box[1], seal[1]))
    area = max(1e-9, (box[2]-box[0]) * (box[3]-box[1]))
    return w*h/area


def outside_seals(items, marks, share=.7):
    """Drop text lines lying inside a red seal or stamp; tables stay. / Bỏ dòng chữ nằm trong dấu đỏ; bảng giữ nguyên."""
    seals = (marks or {}).get('seals') or []
    return [r for r in items if r.get('kind') == 'table' or not any(_covered(r['box'], s) >= share for s in seals)]


def mark_reviews(marks, signatures):
    """Non-blocking entries describing the page's marks / Mục không chặn mô tả các dấu của trang."""
    entries = [dict(kind='seal', box=b) for b in marks.get('seals', [])]
    entries += [dict(kind='stamp', box=b) for b in marks.get('stamps', [])]
    entries += [dict(kind='signature', box=b) for b in marks.get('signatures', [])]
    entries += [dict(kind='code', box=b) for b in marks.get('codes', [])]
    if marks.get('watermark'): entries.append(dict(kind='watermark', box=[0., 0., 1., 1.]))
    entries += [dict(item, box=item.get('box', [0., 0., 1., 1.])) for item in signatures]
    # Record that the page was checked, so "none found" differs from "never checked".
    # Ghi nhận trang đã được dò để phân biệt "không có dấu" với "chưa dò".
    entries.append(dict(kind='layers_checked', raster=bool(marks), box=[0., 0., 1., 1.]))
    return [dict(e, status=MARK_STATUS, blocking=False, readings=[]) for e in entries]
