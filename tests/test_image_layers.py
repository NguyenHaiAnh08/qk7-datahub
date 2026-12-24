"""Image layer separation: seals, signatures, watermark, digital signatures.
Tách lớp ảnh: dấu đỏ, chữ ký, watermark, chữ ký số."""
import json
import sqlite3
import sys
from pathlib import Path

import cv2
import numpy as np
import pymupdf
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'Luong2_Truy_Van'))
from document_core import image_layers
from Luong1_Nap_Tai_Lieu.source_layout import page_marks
from page_marks_answer import marks_question, marks_answer, document_marks

RED, BLUE, BLACK = (210, 30, 40), (30, 60, 200), (0, 0, 0)


def page(watermark=False):
    """A4-like page: black text lines, a red seal over the last line, a blue signature.
    Trang giống A4: dòng chữ đen, dấu đỏ đè dòng cuối, chữ ký xanh."""
    img = np.full((1400, 1000, 3), 255, np.uint8)
    if watermark:
        cv2.putText(img, 'MAU', (150, 900), cv2.FONT_HERSHEY_SIMPLEX, 14, (205, 205, 205), 30)
    for y in range(150, 1100, 60):
        cv2.putText(img, 'Van ban thu nghiem', (80, y), cv2.FONT_HERSHEY_SIMPLEX, 1.2, BLACK, 3)
    cv2.circle(img, (600, 1070), 120, RED, 10)
    cv2.circle(img, (600, 1070), 80, RED, 4)
    cv2.putText(img, 'CONG AN', (510, 1080), cv2.FONT_HERSHEY_SIMPLEX, 1, RED, 3)
    pts = np.array([[620, 1250], [680, 1200], [720, 1290], [780, 1210], [850, 1260]], np.int32)
    cv2.polylines(img, [pts], False, BLUE, 4)
    return img


def test_detects_seal_and_signature_without_false_watermark():
    marks = image_layers.analyze(page())
    assert len(marks['seals']) == 1 and not marks['watermark']
    x0, y0, x1, y1 = marks['seals'][0]
    assert x0 < .6 < x1 and y0 < 1070/1400 < y1
    assert len(marks['signatures']) == 1


def test_clean_removes_colour_but_keeps_black_text_under_seal():
    img = page()
    out = image_layers.clean(img, image_layers.analyze(img))
    hsv = cv2.cvtColor(out, cv2.COLOR_RGB2HSV)
    assert not ((hsv[..., 1] > 70) & (hsv[..., 2] > 70)).any()  # no coloured ink left / không còn mực màu
    # Black text line through the seal survives / Dòng chữ đen dưới dấu vẫn còn.
    band = slice(1040, 1100)
    assert (out[band] < 60).all(axis=2).sum() == (img[band] < 60).all(axis=2).sum()


def test_watermark_detected_and_removed():
    img = page(watermark=True)
    marks = image_layers.analyze(img)
    assert marks['watermark']
    out = image_layers.clean(img, marks)
    gray = cv2.cvtColor(out, cv2.COLOR_RGB2GRAY)
    # Only pixels touching printed text remain / Chỉ còn điểm ảnh sát chữ in.
    assert ((gray > 180) & (gray < 230)).mean() < .01
    assert (gray < 60).sum() >= (cv2.cvtColor(img, cv2.COLOR_RGB2GRAY) < 60).sum()*.95


def test_red_title_strip_is_not_a_seal():
    img = np.full((1400, 1000, 3), 255, np.uint8)
    cv2.putText(img, 'KHAN - MAT', (100, 200), cv2.FONT_HERSHEY_SIMPLEX, 3, RED, 8)
    assert image_layers.analyze(img)['seals'] == []


def test_render_cleaning_and_crop(tmp_path):
    path = tmp_path/'1.png'
    Image.fromarray(page()).save(path)
    marks = page_marks.prepare_render({}, path, tmp_path, 1)
    assert marks['cleaned'] and (tmp_path/'1-original.png').is_file()
    crop = Image.fromarray(page()[900:1300, 400:900])
    cleaned = np.asarray(page_marks.clean_crop(crop, [.4, 900/1400, .9, 1300/1400], tmp_path, 1))
    assert not (cv2.cvtColor(cleaned, cv2.COLOR_RGB2HSV)[..., 1] > 120).any()
    # Disabled in config: the render is untouched / Tắt trong cấu hình: ảnh giữ nguyên.
    assert page_marks.prepare_render({'image_layers': {'enabled': False}}, path, tmp_path, 2) == {}


def test_pdf_digital_signature_field(tmp_path):
    doc = pymupdf.open(); p = doc.new_page()
    w = pymupdf.Widget(); w.field_type = pymupdf.PDF_WIDGET_TYPE_SIGNATURE
    w.field_name = 'Sig1'; w.rect = pymupdf.Rect(300, 600, 500, 680)
    p.add_widget(w)
    sig = doc.get_new_xref()
    doc.update_object(sig, "<< /Type /Sig /Name (Nguyen Van A) /M (D:20250314093000+07'00') /Reason (Phe duyet) >>")
    doc.xref_set_key(p.first_widget.xref, 'V', f'{sig} 0 R')
    found = page_marks.digital_signatures(doc[0])
    assert found[0]['signer'] == 'Nguyen Van A' and found[0]['signed_at'] == '14/03/2025 09:30'
    assert found[0]['box'][0] > .4


def test_marks_answer_reads_recorded_entries():
    db = sqlite3.connect(':memory:')
    db.execute('CREATE TABLE pages(version INTEGER, page INTEGER, reviews TEXT)')
    db.execute('CREATE TABLE extraction_pages(version, page, regions, reviews)')
    entries = page_marks.mark_reviews({'seals': [[.5, .7, .7, .85]], 'signatures': [], 'watermark': False},
                                      [dict(kind='digital_signature', signer='Nguyen Van A', signed_at='14/03/2025 09:30')])
    db.execute('INSERT INTO pages VALUES(1,1,?)', (json.dumps(entries),))
    db.execute('INSERT INTO pages VALUES(2,1,?)', (json.dumps([]),))
    assert all(not e['blocking'] and e['status'] == 'IMAGE_MARK' for e in entries)
    lines = document_marks(db, 1)
    assert lines[0] == 'dấu mộc đỏ: trang 1' and 'Nguyen Van A' in lines[1]
    assert document_marks(db, 2) is None  # indexed before the feature / nạp trước khi có tính năng
    answer = marks_answer(db, {1: dict(id=1, doc='a.pdf', name='a.pdf'), 2: dict(id=2, doc='b.pdf', name='b.pdf')})
    assert 'a.pdf: dấu mộc đỏ' in answer and 'b.pdf: chưa có dữ liệu' in answer and 'chưa kiểm tra hiệu lực' in answer
    # A number in the question picks the document / Con số trong câu hỏi chọn đúng tài liệu.
    only = marks_answer(db, {1: dict(id=1, doc='QD6256.pdf', name='QD6256.pdf'), 2: dict(id=2, doc='b.pdf', name='b.pdf')}, 'Quyết định 6256 có dấu không?')
    assert 'QD6256.pdf' in only and 'b.pdf' not in only


def test_question_routing():
    assert marks_question('Văn bản này có đóng dấu không?') and marks_question('Ai ký số quyết định?')
    assert not marks_question('Ai ký văn bản này?') and not marks_question('Đã ký ngày nào?')


def test_rectangular_received_stamp_and_text_inside_seals():
    """A red "received" stamp (~1.9:1) is a seal; native lines inside it are dropped.
    Dấu "đến" chữ nhật đỏ (~1,9:1) được nhận là dấu; dòng chữ nằm trong dấu bị bỏ."""
    import numpy as np
    import cv2
    from document_core.image_layers import find_seals
    from Luong1_Nap_Tai_Lieu.source_layout.page_marks import outside_seals
    rgb = np.full((1400, 1000, 3), 255, np.uint8)
    cv2.rectangle(rgb, (730, 350), (950, 465), (200, 30, 30), 3)
    for y in range(380, 460, 20):
        cv2.line(rgb, (750, y), (930, y), (200, 30, 30), 2)
    seals = find_seals(rgb)
    assert len(seals) == 1 and seals[0][0] < .74 and seals[0][2] > .94
    lines = [dict(box=[.75, .27, .93, .29], text="VĂN PHÒNG"), dict(box=[.10, .27, .90, .29], text="Căn cứ Luật")]
    assert [r["text"] for r in outside_seals(lines, {"seals": seals})] == ["Căn cứ Luật"]
