"""Tables with long cells, cells across pages and uneven grids. / Bảng có ô dài, ô tràn trang và lưới bất cân đối."""
from PIL import Image, ImageDraw

from Luong1_Nap_Tai_Lieu.source_layout.native_screen import screen_broken_visible, trusted_native_wins
from Luong1_Nap_Tai_Lieu.table_layout.ruled_grid import ruled_grids


def _page_with_tables():
    """A4 page at 100 dpi: a 1-row 4-column table, a gap, then a 2-row table with dashed rules. / Trang A4: bảng 1 hàng 4 cột, khoảng trống, rồi bảng 2 hàng kẻ đứt."""
    image = Image.new('RGB', (827, 1169), 'white')
    draw = ImageDraw.Draw(image)
    xs = [80, 140, 300, 680, 760]

    def table(top, rows, dashed=False):
        for y in rows:
            for x in range(xs[0], xs[-1], 34 if dashed else 1):
                draw.line((x, y, x + (29 if dashed else 1), y), fill='black', width=2)
        for x in xs:
            for y in range(top, rows[-1], 12 if dashed else 1):
                draw.line((x, y, x, y + (8 if dashed else 1)), fill='black', width=2)
    table(100, [100, 300])
    table(420, [420, 470, 1050], dashed=True)
    # Letters must not become rails. / Chữ không được thành đường dọc.
    draw.text((320, 600), 'Thanh tich ' * 8, fill='black')
    return image


def test_ruled_grids_find_short_and_broken_tables():
    grids = ruled_grids(_page_with_tables())
    shapes = sorted((len(g.xs) - 1, len(g.ys) - 1) for g in grids)
    assert shapes == [(4, 1), (4, 2)]
    assert grids[0].ys[0] >= 400  # Largest first / Lớn nhất trước.


def test_ruled_grids_ignore_prose():
    image = Image.new('RGB', (827, 1169), 'white')
    ImageDraw.Draw(image).text((80, 80), 'Dieu 1. Pham vi dieu chinh ' * 4, fill='black')
    assert ruled_grids(image) == []




def _table(pid, page, rows):
    cells = [dict(row=r, column=c, text=t, box=[c / 4, r / 10, (c + 1) / 4, (r + 1) / 10])
             for r, values in enumerate(rows) for c, t in enumerate(values)]
    return dict(id=pid, cells=cells, section_path=[], regions=[dict(candidate_id=f'c{pid}', engine='ocr2docx-grid')],
                source_refs=[dict(page=page)])


def _search(text, heading):
    return text








def test_broken_font_lines_give_way_to_ocr():
    native = [dict(text='Thường ng n h u h rường h hu nh', box=[.1, .1, .9, .15], score=.3, native_visible=True),
              dict(text='I. TẬP THỂ: 01', box=[.1, .05, .3, .08], score=1., native_visible=True)]
    ocr = [dict(origin='primary', text='Thường vụ Đảng ủy, Ban Giám hiệu Nhà trường', box=[.1, .1, .9, .15]),
           dict(origin='primary', text='I. TẬP THÊ: 01', box=[.1, .05, .3, .08])]
    kept, dropped = screen_broken_visible(native, ocr)
    assert [d['reason'] for d in dropped] == ['BROKEN_FONT_LAYER'] and kept == native[1:]
    assert [c['text'] for c in trusted_native_wins(kept, ocr)] == ['Thường vụ Đảng ủy, Ban Giám hiệu Nhà trường']


def _grid_table(texts):
    cells = [dict(row=r, column=c, text=t, box=[c / 2, r / 2, (c + 1) / 2, (r + 1) / 2], word_boxes=[dict(text=t, score=.6)])
             for r, row in enumerate(texts) for c, t in enumerate(row)]
    return dict(kind='table', engine='ocr2docx-grid', origin='primary', owner_id='o', cells=cells, score=.4,
                pending=True, text='', candidate_id='t')


def test_cell_vote_accepts_table_when_every_cell_agrees():
    from Luong1_Nap_Tai_Lieu.table_layout.cell_vote import vote_tables
    table = _grid_table([['TT', 'THÀNH TÍCH'], ['1', 'Hoàn thành tốt nhiệm vụ']])
    review = dict(status='PENDING', owner_id='o', retry_cells=[
        dict(row=r, column=c, readings=[dict(text=t, score=.9)]) for r, c, t in
        [(0, 0, 'TT'), (0, 1, 'THÀNH TÍCH'), (1, 0, '1'), (1, 1, 'Hoàn thành tốt nhiệm vụ')]])
    assert vote_tables([table], [review], set()) == {'cell_agree': 4}
    assert review['status'] == 'APPROVED' and not table['pending'] and table['text'].endswith('nhiệm vụ')


def test_cell_vote_keeps_card_and_lists_open_cells():
    from Luong1_Nap_Tai_Lieu.table_layout.cell_vote import vote_tables
    table = _grid_table([['TT', 'THÀNH TÍCH'], ['1', 'Hoàn thành tốt nhiệm vu']])
    review = dict(status='PENDING', owner_id='o', retry_cells=[
        dict(row=0, column=0, readings=[dict(text='TT', score=.9)]),
        dict(row=0, column=1, readings=[dict(text='THÀNH TÍCH', score=.9)]),
        dict(row=1, column=0, readings=[dict(text='1', score=.9)]),
        dict(row=1, column=1, readings=[dict(text='Hoàn thành tố nhiệm vụ', score=.9)])])
    assert vote_tables([table], [review], set()) == {}
    assert review['status'] == 'PENDING' and review['cells_pending'] == [dict(row=1, column=1)]
    assert table['cells'][3]['text'] == 'Hoàn thành tốt nhiệm vu'  # Untouched until settled / Giữ nguyên khi chưa chốt.


def test_layout_table_of_other_shape_is_cell_evidence_not_conflict():
    from Luong1_Nap_Tai_Lieu.source_fusion import fuse_candidates
    from storage.source_records import candidate
    grid = dict(_grid_table([['TT', 'THÀNH TÍCH'], ['1', 'Hoàn thành']]), box=[0, 0, 1, 1], pending=False, score=.9, text='x')
    other = dict(kind='table', text='y', box=[0, 0, 1, 1], score=.85,
                 cells=[dict(row=0, column=0, text='TT THÀNH TÍCH', box=[0, 0, 1, .5]),
                        dict(row=1, column=0, text='1 Hoàn thành', box=[0, .5, 1, 1])])
    selected, reviews = fuse_candidates([candidate(grid, 'primary', 1), candidate(other, 'layout', 1)], 'SCANNED')
    assert [r['code'] for r in reviews] == []
    assert len(selected) == 1 and len(selected[0]['cell_alternatives']) == 2
