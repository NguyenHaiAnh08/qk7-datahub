"""Exact PDF tables, QR codes, handwriting tails, shifted scanner text. / Bảng PDF chính xác, mã QR, đuôi nét tay, lớp chữ máy quét lệch."""
import cv2
import numpy as np
import pymupdf

from document_core.image_layers import clean, find_codes
from Luong1_Nap_Tai_Lieu.page_extract import native_candidates, structured_table
from Luong1_Nap_Tai_Lieu.source_layout.ink_tails import garbage, trim
from Luong1_Nap_Tai_Lieu.source_layout.native_screen import screen_hidden_native
from Luong1_Nap_Tai_Lieu.source_layout.native_tables import native_tables
from Luong1_Nap_Tai_Lieu.source_fusion import fuse_candidates
from storage.source_records import _table_valid, candidate


def ruled_page():
    """3x3 ruled table; the left cell spans two rows. / Bảng 3x3 có kẻ; ô trái gộp hai hàng."""
    doc = pymupdf.open()
    page = doc.new_page(width=400, height=300)
    for x0, y0, x1, y1, text in [(20, 20, 120, 60, 'Time'), (120, 20, 380, 60, 'Topic'),
                                 (20, 60, 120, 140, '08h00'), (120, 60, 380, 100, 'First talk'),
                                 (120, 100, 380, 140, 'Second talk')]:
        page.draw_rect(pymupdf.Rect(x0, y0, x1, y1), width=.8)
        page.insert_text((x0+5, y0+20), text, fontsize=10)
    return doc, page


def test_native_table_keeps_merged_cells():
    doc, page = ruled_page()
    native, _ = native_candidates(page)
    tables = [t for t in page.find_tables().tables if structured_table(t)]
    built = native_tables(page, tables, native)
    assert len(built) == 1 and _table_valid(built[0])
    cells = {(c['row'], c['column']): c for c in built[0]['cells']}
    assert cells[(1, 0)]['text'] == '08h00' and cells[(1, 0)]['row_end'] == 3
    assert cells[(2, 1)]['text'] == 'Second talk'


def test_exact_table_ignores_disagreeing_ai_grid():
    doc, page = ruled_page()
    native, _ = native_candidates(page)
    exact = native_tables(page, [t for t in page.find_tables().tables if structured_table(t)], native)[0]
    # An AI grid that shifted the columns must not raise a review card. / Lưới AI lệch cột không được tạo thẻ xác minh.
    wrong = dict(exact, engine='docling', cells=[dict(c, column=(c['column']+1) % 2) for c in exact['cells']])
    candidates = [candidate(exact, 'native:table', 1), candidate(wrong, 'layout', 1),
                  *(candidate(r, 'native', 1) for r in native)]
    selected, reviews = fuse_candidates(candidates, 'DIGITAL')
    assert [r['engine'] for r in selected if r.get('kind') == 'table'] == ['pdf-table'] and not reviews


def coloured_qr():
    """A red QR code on white paper / Mã QR màu đỏ trên nền trắng."""
    code = cv2.QRCodeEncoder.create().encode('https://example.test/doc')
    code = cv2.resize(code, None, fx=6, fy=6, interpolation=cv2.INTER_NEAREST)
    page = np.full((900, 700, 3), 255, np.uint8)
    h, w = code.shape
    tile = np.where(code[..., None] < 128, np.array([200, 30, 30], np.uint8), 255).astype(np.uint8)
    page[300:300+h, 200:200+w] = tile
    return page, (200/700, 300/900, (200+w)/700, (300+h)/900)


def test_coloured_qr_is_found_and_blanked():
    page, expected = coloured_qr()
    codes = find_codes(page)
    # The box covers the code plus a frame margin. / Khung phủ mã cộng phần lề khung.
    assert len(codes) == 1 and all(c <= e for c, e in zip(codes[0][:2], expected[:2]))
    assert all(c >= e for c, e in zip(codes[0][2:], expected[2:])) and codes[0][2]-codes[0][0] < 1.8*(expected[2]-expected[0])
    assert clean(page, dict(seals=[], signatures=[], watermark=False, codes=codes)).min() == 255


def test_plain_text_page_has_no_codes():
    page = np.full((600, 600, 3), 255, np.uint8)
    for row in range(10):
        cv2.putText(page, 'O 0 D Q', (30, 50+row*50), cv2.FONT_HERSHEY_SIMPLEX, 1.2, (0, 0, 0), 2)
    assert find_codes(page) == []


def test_handwriting_tail_is_cut():
    assert garbage('/2zz.') and garbage('(is') and not garbage('P16.') and not garbage('2') and not garbage('Lưu:')
    native = [dict(text='- Lưu: VT, THBĐ. P16.', box=[.103, .917, .271, .929])]
    reading = dict(text='Lưu: VT, THBD. P16. /2zz.', box=[.103, .917, .311, .932])
    text, box, tail = trim(reading, native)
    assert text == 'Lưu: VT, THBD. P16.' and tail == '/2zz.' and box[2] < .311
    # Without a PDF layer to compare, nothing is cut. / Không có lớp chữ PDF để so thì không cắt.
    assert trim(reading, []) is None


def test_shifted_scanner_line_is_dropped():
    hidden = dict(text='Hà Nội, ', box=[.441, .127, .514, .143], native_hidden=True, score=.35)
    ocr = dict(text='Hà Nội, ngày 20 tháng 11 năm 2026', box=[.508, .122, .833, .145])
    kept, dropped = screen_hidden_native([hidden], [ocr])
    assert not kept and dropped[0]['reason'] == 'MISPLACED_LAYER'
    # The same text under the line stays. / Cùng chữ nằm đúng dưới dòng thì giữ.
    kept, _ = screen_hidden_native([dict(hidden, box=[.508, .122, .833, .145])], [ocr])
    assert kept
