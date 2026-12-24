"""Misread fields that every pass repeats must reach a person.
Trường bị đọc sai mà lượt nào cũng lặp lại phải tới tay người duyệt."""
import pytest

from Luong1_Nap_Tai_Lieu.source_fusion import candidate, stable_id
from Luong1_Nap_Tai_Lieu.source_layout.doubtful_fields import close_doubts, open_doubts
from Luong1_Nap_Tai_Lieu.source_layout.reading_quality import agree_on_critical
from Luong1_Nap_Tai_Lieu.source_layout.suspect_text import bad_marker, date_conflicts, list_marker, load_pairs, odd_glyphs, unknown_words, wide_numbers
from Luong1_Nap_Tai_Lieu.source_layout.vote import vote_choice, word_counts


@pytest.mark.parametrize('text', ['l. Phạm vi điều chỉnh', ']. Trách nhiệm giải trình', '|. Đối tượng', '3,1. Hồ sơ gồm', 'l2. Tổ chức thực hiện', 'O. Kinh phí'])
def test_impossible_list_marks(text):
    assert bad_marker(text) == text.split()[0] and list_marker(text) is None


@pytest.mark.parametrize('text', ['1. Phạm vi', '2.3. Hồ sơ', '10. Kinh phí', 'a) Tổ chức', 'l) Bảo vệ', 'đ) Kiểm tra', 'IV. Kết luận', 'I. Mở đầu',
                                  '(1) Ghi chú', '- Các bộ', '... (tiếp)', '1a. Khoản bổ sung', 'phòng. Các đơn vị', '25,28 điểm', 'Điều 5. Quyền', '0,5% mỗi ngày.'])
def test_real_openings_are_left_alone(text):
    assert bad_marker(text) is None


def word(text, width, height=30, x=100, score=.95):
    return dict(text=text, score=score, raster_box=[x, 100, x+width, 100+height], box=[x/1000, .1, (x+width)/1000, .13],
                pass_readings=[dict(text=text, score=score, box=[0, 0, 1, 1])]*2)


@pytest.mark.parametrize('text,width', [('1', 38), ('7', 40), ('20', 58)])
def test_a_number_too_wide_for_its_digits(text, width):
    assert wide_numbers([word(text, width)]) == [text]


@pytest.mark.parametrize('text,width', [('1', 12), ('4', 20), ('11', 36), ('02', 40), ('2025', 78), ('Mức', 90), ('1.', 38)])
def test_normal_numbers_are_not_wide(text, width):
    assert wide_numbers([word(text, width)]) == []


def test_cited_document_dates():
    lines = ['Nghị định số 62/2024/NĐ-CP ngày 05/6/2024', 'theo Nghị định số 62/2024/NĐ-CP ngày', '05/8/2024 của Chính phủ',
             'và Nghị định số 62/2024/NĐ-CP ngày 5 tháng 6 năm 2024']
    # The odd one out is named, on the line that holds it. / Chỉ nêu ngày khác biệt, đúng dòng chứa nó.
    assert date_conflicts(lines) == {2: ['05/8/2024']}
    assert date_conflicts(['Luật số 17/2019/QH14 ngày 12/6/2010']) == {0: ['12/6/2010']}
    # Different documents may share or differ in dates freely. / Văn bản khác nhau thì ngày thế nào cũng được.
    assert date_conflicts(['Thông tư số 11/2022/TT-BQP ngày 01/3/2022', 'Thông tư số 12/2022/TT-BQP ngày 09/3/2022']) == {}


@pytest.fixture
def pairs(tmp_path):
    table = tmp_path/'pairs.tsv'
    table.write_text('# note\nw1\tw2\tcount\nđiều\tkhoản\t9\nquản\tlý\t9\nquân\tlý\t2\nsản\tphẩm\t9\n', encoding='utf8')
    return load_pairs(str(table))


def test_dictionary_only_names_a_suspect_word(pairs):
    assert unknown_words('ĐIỀU KHOAN THI HÀNH', pairs) == ['KHOAN']
    assert unknown_words('các sản phâm mới', pairs) == ['phâm']
    # Known, a proper name, no fitting neighbour, or usual in this library. / Đã biết, tên riêng, không hợp từ kề, hoặc thư viện hay dùng.
    for text in ('điều khoản', 'sản Phâm', 'máy khoan đứng'):
        assert unknown_words(text, pairs) == []
    assert unknown_words('các sản phâm mới', pairs, word_counts(['sản phâm']*3)) == []


def region(text, y=.1, words=None, **more):
    r = candidate(dict(text=text, box=[.1, y, .9, y+.02], score=.95, engine='ocr2docx', word_boxes=words or []), 'primary', 1)
    r.update(owner_id=stable_id(r['candidate_id']), **more)
    return r


@pytest.mark.parametrize('text,words,why', [('l. Phạm vi áp dụng của quy chế', None, 'bad-marker'), ('1', [word('1', 38)], 'wide-number'),
                                            ('Luật số 17/2019/QH14 ngày 12/6/2010', None, 'date-conflict'),
                                            ('Mức hỗ trợ tính theo chế độ?', None, 'odd-glyph')])
def test_equal_rereadings_do_not_clear_the_card(text, words, why):
    line, reviews = region(text, words=words), []
    assert open_doubts([line], reviews) == 1 and line['pending'] and [d['why'] for d in reviews[0]['doubts']] == [why]
    reviews[0]['retry_readings'] = [dict(text=text, score=.99, engine='retry:region:gray'), dict(text=text, score=.99, engine='retry:region:smooth')]
    assert close_doubts([line], reviews) == 0 and reviews[0]['status'] == 'PENDING' and line['text'] == text


def test_clean_line_needs_no_card():
    line, reviews = region('1. Phạm vi áp dụng của quy chế'), []
    assert open_doubts([line], reviews) == 0 and not reviews


def test_existing_card_learns_the_suspect_mark():
    """Otherwise three equal readings of a wrong mark would settle that card. / Nếu không, ba bản đọc cùng sai sẽ chốt thẻ đó."""
    line = region('3,1. Hồ sơ gồm có', pending=True)
    card = dict(owner_id=line['owner_id'], status='PENDING', code='UNVERIFIED_READING', box=line['box'], readings=[])
    assert open_doubts([line], [card]) == 0 and [d['text'] for d in card['doubts']] == ['3,1.']


def reading(engine, text):
    return dict(engine=engine, text=text, score=.95, box=[.1, .1, .9, .12])


@pytest.mark.parametrize('one,other', [('1. Hồ sơ gồm', '7. Hồ sơ gồm'), ('điểm ≥ 9,00', 'điểm > 9,00'), ('mức -5 độ', 'mức 5 độ'),
                                       ('a) Hồ sơ gồm', 'e) Hồ sơ gồm'), ('ngày 15/6/2024', 'ngày 16/6/2024'), ('tăng 5% mỗi năm', 'tăng 5 mỗi năm')])
def test_protected_difference_always_needs_a_person(one, other):
    assert not agree_on_critical([one, other])
    lexicon = word_counts([one]*5)
    readings = [reading('primary', one), reading('layout', one), reading('image-model', one), reading('retry:region:gray', other)]
    assert vote_choice(dict(readings=readings), lexicon) == (None, None)


def test_two_rereadings_of_one_crop_do_not_outvote_the_page():
    """"khoan" and "khoán" are both real words and nothing nearby decides. / "khoan" và "khoán" đều là từ thật, không gì ở gần phân định được."""
    lexicon = word_counts(['khoán', 'khoan', 'máy khoan', 'giao khoán'])
    readings = [reading('primary', 'các khoan mục'), reading('retry:region:gray', 'các khoán mục'), reading('retry:region:smooth', 'các khoán mục')]
    assert vote_choice(dict(readings=readings), lexicon) == (None, None)
    # A second, different reader makes it a real majority. / Có thêm bộ đọc khác thì mới là đa số thật.
    readings.append(reading('image-model', 'các khoán mục'))
    assert vote_choice(dict(readings=readings), lexicon)[1] == 'vote_majority'


def test_rereadings_still_settle_a_word_the_text_supports():
    lexicon = word_counts(['bổ sung kinh phí']*3)
    readings = [reading('primary', 'được bỗ sung'), reading('retry:region:gray', 'được bổ sung'), reading('retry:region:smooth', 'được bổ sung')]
    assert vote_choice(dict(readings=readings), lexicon)[0]['text'] == 'được bổ sung'


def test_repeating_one_reading_adds_no_vote():
    lexicon = word_counts(['giao khoán'])
    same = [reading('retry:region:gray', 'các khoán mục')]*3
    assert vote_choice(dict(readings=[reading('primary', 'các khoan mục')]+same), lexicon) == (None, None)


@pytest.mark.parametrize('text,found', [('Cách tính mức hưởng phụ cấp?', 'cấp?'), ('Cơ quan quản lý? xác nhận hồ sơ', 'lý?'), ('® Điểm này được bổ sung', '®'),
                                        ('Mức chi 5□0 đồng', '5□0'), ('Điều 8® của Luật', '8®'), ('Không áp dụng mức phụ cấp?', 'cấp?')])
def test_sign_written_for_an_unread_glyph(text, found):
    assert odd_glyphs(text) == [found]


@pytest.mark.parametrize('text', ['Vì sao phải nộp hồ sơ?', 'Đơn vị có đồng ý không?', 'Nhận định trên đúng hay sai?', 'Đạt (?)', 'Mức chi 500 đồng.', 'Nhiệt độ 30°C, 5%'])
def test_real_questions_and_signs_are_left_alone(text):
    assert odd_glyphs(text) == []


def test_wrapped_question_uses_the_previous_line():
    assert odd_glyphs('kể từ ngày hết hạn?', 'Người lao động phải làm gì') == []
    assert odd_glyphs('kể từ ngày hết hạn?', 'Vì sao có quy định này? Người lao động nộp hồ sơ') == ['hạn?']


def test_footnote_number_read_three_ways_is_a_dispute():
    assert not agree_on_critical(['mức phụ cấp2', 'mức phụ cấp?'])
    assert not agree_on_critical(['mức phụ cấp', 'mức phụ cấp?'])
    assert agree_on_critical(['mức phụ cấp', 'múc phụ cấp'])
