"""Fewer review cards: word rules, same-document memory, segment marks, red stamps and retry resolution.
Giảm thẻ xác minh: quy tắc theo từ, nhớ trong cùng tài liệu, tô từ ở thẻ đoạn, dấu đỏ và độ phân giải đọc lại."""
import sqlite3
from contextlib import closing

import cv2
import numpy as np

from document_core import image_layers
from Luong1_Nap_Tai_Lieu import verified_lexicon as vl
from Luong1_Nap_Tai_Lieu.source_layout.retry import retry_zoom
from Luong1_Nap_Tai_Lieu.source_layout.review_resolve import (decide_hunks, document_codes, document_pick, page_marks,
                                                               resolve_card, sequence_pick, syllable_pick,
                                                               tentative_marks)
from Luong1_Nap_Tai_Lieu.source_layout.review_segments import marked_words

RED, BLACK = (210, 30, 40), (0, 0, 0)


def _hunk(a, b, before='', after='', fixed_before='', fixed_after=''):
    return dict(variants=[dict(text=a, before=before, after=after), dict(text=b, before=before, after=after)],
                boxes=[[.1, .1, .2, .2]], fixed_before=fixed_before, fixed_after=fixed_after, prefix='', suffix='')


# (3) Syllable rule / Quy tắc âm tiết
def test_syllable_picks_only_valid_reading():
    assert syllable_pick(['quyết', 'quyêt']) == 'quyết'      # stop final needs sắc/nặng / âm cuối tắc cần sắc/nặng
    assert syllable_pick(['Nghị', 'Nghl']) == 'Nghị'
    assert syllable_pick(['12', 'l2']) == '12'


def test_syllable_never_decides_two_valid_or_empty_readings():
    assert syllable_pick(['tháng', 'thằng']) is None         # both real words / cả hai đều là từ thật
    assert syllable_pick(['Intemet', 'lnternet']) is None    # neither valid / không bản nào hợp lệ
    assert syllable_pick(['', 'và']) is None                 # insertion / chèn từ


# (4) Document code and list sequence / Mã tài liệu và thứ tự đầu dòng
def test_document_code_must_appear_elsewhere_for_one_reading_only():
    codes = document_codes(['Nghị định số 363/2025/NĐ-CP ngày 30', 'theo Nghị định 363/2025/NĐ-CP,'])
    assert '363/2025/NĐ-CP' in codes
    assert document_pick(['363/2025/ND-CP', '363/2025/NĐ-CP'], codes) == '363/2025/NĐ-CP'
    assert document_pick(['363/2025/ND-CP', '368/2025/ND-CP'], codes) is None
    assert document_pick(['và', 'vả'], codes) is None         # plain words are not codes / từ thường không phải mã


def _region(owner, y, text):
    return dict(owner_id=owner, box=[.1, y, .9, y + .03], text=text)


def test_list_mark_follows_previous_and_next_marks():
    regions = [_region('a', .1, 'a) Nội dung một;'), _region('b', .2, 'b) Nội dung hai;'),
               _region('x', .3, 'e) Nội dung ba;'), _region('d', .4, 'd) Nội dung bốn.')]
    marks = page_marks(regions, unsettled={'x'})
    assert sequence_pick(['c)', 'e)'], 'x', marks) == 'c)'
    assert sequence_pick(['c)', 'đ)'], 'x', page_marks(regions[:3], {'x'})) == 'c)'  # no next mark / không có mục sau
    # Unsettled neighbours are no evidence, and the next mark must fit. / Vùng chưa chốt không làm bằng chứng; mục sau phải khớp.
    assert sequence_pick(['c)', 'e)'], 'x', page_marks(regions, {'x', 'b'})) is None
    assert sequence_pick(['c)', 'e)'], 'a', marks) is None   # nothing before / không có mục trước
    # One engine dropped the mark or read junk; words are never replaced by a mark.
    # Một bộ đọc bỏ mất ký hiệu hoặc đọc ra rác; không thay chữ bằng ký hiệu.
    assert sequence_pick(['', 'c)'], 'x', marks) == 'c)'
    assert sequence_pick([']', 'c)'], 'x', marks) == 'c)'
    assert sequence_pick(['Chương', 'c)'], 'x', marks) is None
    assert sequence_pick(['', 'e)'], 'x', marks) is None


def test_open_list_never_supplies_evidence():
    # Whole list a)..e) is still open; each region has one engine that dropped its mark.
    # Cả danh sách a)..e) còn mở; mỗi vùng có một bộ đọc bỏ mất ký hiệu.
    letters = ['a)', 'b)', 'c)', 'd)', 'đ)']  # Vietnamese lists use đ / danh sách tiếng Việt có đ
    regions = [_region(k, .1 * (i + 1), f'{m} Nội dung') for i, (k, m) in enumerate(zip('ABCDE', letters))]
    texts = [(dict(hunks=[_hunk('', m)]), k) for k, m in zip('ABCDE', letters)]
    marks = page_marks(regions, set('ABCDE'), tentative_marks(texts))
    picks = [sequence_pick(['', m], k, marks) for k, m in zip('ABCDE', letters)]
    assert picks == [None] * len(letters)
    # Even an undisputed start must wait. / Cả phần đầu trùng nhau cũng phải chờ chốt.
    texts[1] = (dict(hunks=[_hunk('x', 'y', fixed_before='b) Nội ')]), 'B')
    assert sequence_pick(['', 'c)'], 'C', page_marks(regions, set('ABCDE'), tentative_marks(texts))) is None


def test_resolve_card_needs_every_hunk_decided():
    focus = dict(hunks_editable=True, hunks=[_hunk('quyết', 'quyêt', fixed_before='Ra ', fixed_after=' định.'),])
    card = dict(focus=decide_hunks(focus), options=[dict(text='Ra quyết định.'), dict(text='Ra quyêt định.')],
                choice=None, cells=None, image_only=False)
    assert focus['hunks'][0]['auto'] == dict(text='quyết', rule='syllable')
    assert resolve_card(card) == dict(text='Ra quyết định.', rules=['syllable'], memory=[])
    focus['hunks'].append(_hunk('tháng', 'thằng'))
    decide_hunks(focus)
    assert resolve_card(card) is None
    # A trusted earlier answer covers the open word. / Lựa chọn tin cậy trước đây quyết từ còn lại.
    focus['hunks'][1]['suggestion'] = dict(text='tháng', automatic=True, ids=[4])
    assert resolve_card(card)['memory'] == [4]


# (6) One check per document / Một lần xác minh trong cùng tài liệu
def test_same_document_choice_is_trusted_at_once(tmp_path):
    db = sqlite3.connect(tmp_path / 'index.sqlite3')
    db.execute('CREATE TABLE versions(id INTEGER PRIMARY KEY, sha TEXT, name TEXT)')
    db.execute("INSERT INTO versions VALUES(7,'abc','nd.pdf')")
    hunk = _hunk('vi', 'vì', before='hành', after='trái')
    options = [dict(text='hành vi trái', engine='a', score=.9), dict(text='hành vì trái', engine='b', score=.8)]
    vl.record(db, 7, 1, {'box': [0, 0, 1, 1]}, {'hunks': [hunk]}, options,
              {'text': 'hành vi trái', 'words': [{'hunk': 0, 'text': 'vi'}]})
    other = _hunk('vi', 'vì', before='các', after='này')
    with closing(vl.connect(tmp_path)) as lexicon:
        assert not vl.suggestion(lexicon, other)['automatic']
        assert not vl.suggestion(lexicon, other, 'other-doc')['automatic']
        hint = vl.suggestion(lexicon, other, 'abc')
        assert hint['automatic'] and hint['same_document']


# (5) Segment marks / Tô từ ở thẻ đoạn
def test_marked_words_flags_only_changed_words():
    a, b = marked_words(['Thời hạn là 15 ngày làm việc', 'Thời hạn là 16 ngày lảm việc'])
    assert [t for t, changed in a if changed] == ['15 ', 'làm '] and ''.join(t for t, _ in a) == 'Thời hạn là 15 ngày làm việc'
    assert [t for t, changed in b if changed] == ['16 ', 'lảm ']
    assert marked_words(['chỉ một']) == [[['chỉ một', False]]]


# (1) Framed red stamps / Dấu đỏ có khung
def _stamped_page():
    img = np.full((1400, 1000, 3), 255, np.uint8)
    for y in range(150, 700, 60):
        cv2.putText(img, 'Van ban thu nghiem', (80, y), cv2.FONT_HERSHEY_SIMPLEX, 1.2, BLACK, 3)
    # A flat "ĐẾN" stamp over body text, wider than the seal rule allows (3.5:1).
    # Dấu "ĐẾN" dẹt đè thân văn bản, rộng hơn mức quy tắc dấu tròn cho phép (3,5:1).
    cv2.rectangle(img, (400, 250), (820, 370), RED, 5)
    cv2.putText(img, 'DEN', (560, 325), cv2.FONT_HERSHEY_SIMPLEX, 1.4, RED, 4)
    cv2.putText(img, 'KHAN - MAT', (100, 900), cv2.FONT_HERSHEY_SIMPLEX, 3, RED, 8)  # red title / tiêu đề đỏ
    return img


def test_framed_stamp_is_cleaned_but_black_text_and_red_title_stay():
    img = _stamped_page()
    marks = image_layers.analyze(img)
    assert marks['seals'] == [] and len(marks['stamps']) == 1
    x0, y0, x1, y1 = marks['stamps'][0]
    assert x0 <= .4 and x1 >= .82 and y0 <= 250/1400 and y1 >= 370/1400
    out = image_layers.clean(img, marks)
    band = slice(240, 380)
    assert (out[band] < 60).all(axis=2).sum() == (img[band] < 60).all(axis=2).sum()  # black text kept / giữ chữ đen
    hsv = cv2.cvtColor(out[band], cv2.COLOR_RGB2HSV)
    assert not ((hsv[..., 1] > 70) & (hsv[..., 2] > 70)).any()
    assert (out[820:920] != 255).any()  # unframed red title untouched / tiêu đề đỏ không khung giữ nguyên
    assert image_layers.analyze(img, red_ink=False)['stamps'] == []


# (2) Retry resolution / Độ phân giải đọc lại
def test_retry_zoom_never_below_requested_dpi_and_caps_pixels():
    assert retry_zoom(595, 842) >= 300/72                 # whole A4 region / cả trang A4
    assert retry_zoom(120, 20) == 5.                       # small crop keeps 5x / vùng nhỏ giữ 5 lần
    assert retry_zoom(595, 842, dpi=600, max_pixels=4_000_000)**2*595*842 <= 4_000_000*1.0001
