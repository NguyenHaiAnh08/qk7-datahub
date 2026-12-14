"""Segment-level source review / Xác minh nguồn theo từng đoạn ngắn."""
from Luong1_Nap_Tai_Lieu.source_layout.review_focus import text_focus


def line(text, y):
    words = text.split()
    return dict(text=text, box=[.05, y, .05+len(words)*.04, y+.02], word_boxes=[
        dict(text=w, box=[.05+i*.04, y, .08+i*.04, y+.02]) for i, w in enumerate(words)])


A = ('Căn cứ Nghị định số 01/2022/NĐ-CP ngày 30 tháng 11 năm 2022 của Chính phủ quy định chức năng; '
     'Nghị định số 03/2025/NĐ-CP ngày 28 tháng 02 năm 2025 của Chính phủ sửa đổi; '
     'Căn cứ Kế hoạch số 12 của Bộ Quốc phòng.')
B = A.replace('tháng 11', 'tháng 1Í').replace('Chính phủ sửa', 'Chính phú sửa')


def test_segments_rebuild_text_and_isolate_disputes():
    segs = text_focus({}, [], [dict(text=A), dict(text=B)])['segments']
    assert len(segs) >= 3
    # Joining the first reading reproduces the source exactly / Ghép bản đọc 1 ra đúng nguyên văn.
    assert segs[0].get('lead', '')+''.join(s['variants'][0]+s['gap'] for s in segs) == A
    disputed = [s for s in segs if s['differs']]
    assert len(disputed) == 2 and all(len(s['variants'][0]) <= 160 for s in segs)
    assert '1Í' in disputed[0]['variants'][1] and 'phú' in disputed[1]['variants'][1]
    assert not segs[-1]['differs']


def test_segment_crops_cover_only_their_lines():
    lines = [line(t, .1+k*.05) for k, t in enumerate(A.replace('; ', ';\n').split('\n'))]
    segs = text_focus({'retry_readings': [{'lines': lines}]}, [], [dict(text=A), dict(text=B)])['segments']
    first = next(s for s in segs if s['differs'])
    assert first['complete_geometry'] and first['boxes']
    assert all(b[3]-b[1] < .03 for b in first['boxes'])  # one line high / cao một dòng


def test_single_reading_without_unknown_ink_needs_no_step():
    assert not any(s['differs'] for s in text_focus({}, [], [dict(text=A)])['segments'])


def test_multiline_dispute_splits_per_printed_line():
    # A garbled reading over two lines must not become one word step / Bản đọc lỗi trải hai dòng không thành một bước từ.
    a1, a2, b1, b2 = 'C20, C85, C56, C37;', 'Cục Pháp chế BOP', 'm r t', 'r e c n z'
    retry = [{'lines': [line(a1, .1), line(a2, .15)]}, {'lines': [line(b1, .1), line(b2, .15)]}]
    focus = text_focus({'retry_readings': retry}, [], [dict(text=a1+' '+a2), dict(text=b1+' '+b2)])
    assert not focus['hunks_editable'] and focus['hunks'][0]['multiline']
    steps = [s for s in focus['segments'] if s['differs']]
    assert [s['variants'] for s in steps] == [[a1, b1], [a2, b2]]
    assert all(len(s['boxes']) == 1 for s in steps)
