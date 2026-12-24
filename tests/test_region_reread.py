"""Whole-line re-reading, image model fallback and content-loss gates / Đọc lại nguyên dòng, model đọc ảnh và chốt mất nội dung."""
import json
from types import SimpleNamespace

import numpy as np
import pymupdf
import pytest
from PIL import Image, ImageDraw, ImageFont

from Luong1_Nap_Tai_Lieu.source_layout import image_reread, line_render, orientation_retry, reading_quality as quality
from Luong1_Nap_Tai_Lieu.source_layout.selection import apply_consensus, apply_reading


def lines_page(document, angle=0.):
    """A page with evenly spaced dark bars standing for text lines. / Trang có các vạch đều nhau thay cho dòng chữ."""
    image = Image.new('L', (1275, 1650), 255)
    draw = ImageDraw.Draw(image)
    for i in range(12):
        for x in range(150, 1100, 40):
            draw.rectangle((x, 300+i*50, x+28, 325+i*50), fill=20)
    image = image.rotate(angle, Image.Resampling.BICUBIC, fillcolor=255)
    page = document.new_page(width=612, height=792)
    import io
    stream = io.BytesIO(); image.save(stream, 'PNG')
    page.insert_image(page.rect, stream=stream.getvalue())
    return page


@pytest.mark.parametrize('angle', [0., 1.5, -1.5])
def test_line_crop_is_upright_whole_and_free_of_neighbours(angle):
    with pymupdf.open() as document:
        page = lines_page(document, angle)
        skew = line_render.page_angle(page)
        assert abs(skew+angle) < .4
        # Fifth bar line, one word asked. / Dòng thứ năm, chỉ hỏi một từ.
        part = pymupdf.Rect(300, 240, 340, 252)
        strip = line_render.render_strip(page, part, 300/72, skew)
        dark = np.asarray(strip.image.convert('L')) < 128
        assert strip.image.width > .9*612*300/72
        rows = np.flatnonzero(dark.mean(1) > .2)
        # Exactly one band of bars, and it does not touch the edge. / Đúng một dải vạch và không chạm mép.
        assert len(rows) and (np.diff(rows) <= 2).all() and rows[0] > 0 and rows[-1] < strip.image.height-1


@pytest.mark.parametrize('angle', [0., 2.])
def test_place_maps_crop_boxes_back_to_the_page(angle):
    with pymupdf.open() as document:
        page = document.new_page(width=600, height=800)
        page.draw_rect(pymupdf.Rect(290, 395, 310, 405), fill=(0, 0, 0))
        strip = line_render.render_strip(page, pymupdf.Rect(200, 390, 400, 410), 4, angle)
        ys, xs = np.nonzero(np.asarray(strip.image.convert('L')) < 100)
        box = strip.place([xs.min(), ys.min(), xs.max()+1, ys.max()+1])
        assert abs((box[0]+box[2])/2-300) < .6 and abs((box[1]+box[3])/2-400) < .6


def scan(text):
    return [dict(text=text)], [], {}


@pytest.mark.parametrize('second,applied', [
    ('ɐƃu uộp ƃuợʎ iộɥ ʇèıʌ', False), ('Ban Chấp hành Trung ương ban hành quy định mới', True)])
def test_turned_page_is_kept_only_when_it_reads_as_words(monkeypatch, tmp_path, second, applied):
    # OSD reports 180° on upright pages too. / OSD cũng báo 180° với trang thẳng.
    monkeypatch.setattr('document_core.page_cleanup.orientation', lambda *a: (180, 6.))
    vision = SimpleNamespace(config=dict(tesseract='t', tessdata='d'), models=tmp_path)
    first = scan('xq zzk hành pvv kkt wwq')
    result = orientation_retry.upright_retry(vision, None, None, None, 1, first, lambda *a, **k: scan(second))
    assert (result is not first) == applied


def test_content_loss_names_what_would_be_lost():
    before = 'Quyết định số 12/QĐ-BQP không áp dụng với đồng chí Trần Văn Hải'
    assert quality.content_loss(before, before) is None
    assert quality.content_loss(before, before.replace('12/', '17/')) == 'CRITICAL_LOST'
    assert quality.content_loss(before, before.replace('không ', '')) == 'CRITICAL_LOST'
    assert quality.content_loss(before, before.replace('Hải', 'Hài')) == 'CRITICAL_LOST'
    assert quality.content_loss(before, 'Quyết định') == 'SHORTER'
    assert quality.content_loss('quy định này có hiệu lực', 'ʎnb ıuɥ xq zzk wwq kkt pvv qqz hhx') == 'GARBLED'


def pending(text, *others):
    """One region with its card / Một vùng cùng thẻ của nó."""
    box = [.1, .1, .8, .13]
    region = dict(candidate_id='a', owner_id='o', text=text, box=box, score=.8, engine='primary', origin='primary', kind='text', pending=True)
    readings = [dict(text=text, engine='primary', score=.8, box=box)]+[
        dict(text=t, engine=f'retry:region:{m}', score=.95, box=box) for t, m in zip(others, ('gray', 'smooth'))]
    review = dict(status='PENDING', owner_id='o', box=box, readings=readings, retry_status='STILL_DISPUTED',
                  retry_readings=[dict(r, lines=[dict(text=r['text'], box=box, score=.95)]) for r in readings[1:]])
    return [region], [review]


@pytest.fixture
def scanned(tmp_path, monkeypatch):
    monkeypatch.setattr('ingestion_services.flow_metrics.report', lambda *a: None)
    document = pymupdf.open()
    page = lines_page(document)
    calls = []

    def vision(answer, folder='VL', **config):
        def external(engine, path):
            calls.append(Image.open(path).size)
            return [dict(text=answer, score=.8)]
        return SimpleNamespace(config=dict(vl_rec=folder, runners={}, **config), models=tmp_path, selection={}, calls=calls,
                               external=external, optional_read=lambda name, operation, *args: operation(*args))
    model = tmp_path/'VL'
    model.mkdir()
    (model/'config.json').write_text(json.dumps(dict(vision_config=dict(depth=1))))
    (model/'preprocessor_config.json').write_text('{}')
    (model/'model.safetensors').write_bytes(b'x')
    (tmp_path/'TEXT').mkdir()
    (tmp_path/'TEXT'/'config.json').write_text('{}')
    (tmp_path/'TEXT'/'model.safetensors').write_bytes(b'x')
    yield SimpleNamespace(vision=vision, page=page, folder=tmp_path)
    document.close()


def test_image_model_settles_only_harmless_text_with_ocr_support(scanned):
    good = 'thực hiện nghiêm các nội dung đã nêu ở trên'
    regions, reviews = pending(good.replace('nghiêm', 'nghiệm'), good, 'thực hiện nghiêm các nội dung đã nêu ớ trên')
    vision = scanned.vision(good)
    assert image_reread.reread_images(vision, scanned.page, scanned.folder, 1, regions, reviews) == 1
    assert reviews[0]['image_status'] == 'SUPPORTED' and apply_consensus(regions, reviews[0], 1)
    assert regions[0]['text'] == good and not regions[0]['verified'] and reviews[0]['auto_policy'] == 'image_support_v1'


@pytest.mark.parametrize('answer,status', [
    ('nộp trước ngày 15 tháng 7', 'CRITICAL_NEEDS_PERSON'), ('một nội dung hoàn toàn khác ở đây', 'CRITICAL_NEEDS_PERSON')])
def test_image_model_never_settles_critical_text(scanned, answer, status):
    regions, reviews = pending('nộp trước ngày 16 tháng 7', 'nộp trước ngày 15 tháng 7', 'nộp trước ngày 15 tháng 7')
    image_reread.reread_images(scanned.vision(answer), scanned.page, scanned.folder, 1, regions, reviews)
    assert reviews[0]['image_status'] == status and reviews[0]['status'] == 'PENDING' and 'image_consensus' not in reviews[0]
    assert reviews[0]['readings'][-1]['engine'] == image_reread.ENGINE and not apply_consensus(regions, reviews[0], 1)


def test_text_only_model_is_never_asked_about_an_image(scanned):
    regions, reviews = pending('dòng chữ còn treo', 'dòng chữ khác')
    vision = scanned.vision('đoán bừa', folder='TEXT')
    assert image_reread.reread_images(vision, scanned.page, scanned.folder, 1, regions, reviews) == 0
    assert not vision.calls and reviews[0]['image_status'] == 'NO_IMAGE_MODEL' and reviews[0]['status'] == 'PENDING'


def test_image_calls_are_bounded_and_the_rest_say_so(scanned):
    regions, reviews = [], []
    for i in range(5):
        r, v = pending('dòng chữ còn treo', 'dòng chữ khác')
        r[0]['owner_id'] = v[0]['owner_id'] = str(i)
        regions += r; reviews += v
    vision = scanned.vision('dòng chữ', image_reread=dict(max_regions=2))
    assert image_reread.reread_images(vision, scanned.page, scanned.folder, 1, regions, reviews) == 2
    assert [r['image_status'] == 'BUDGET_LIMIT' for r in reviews].count(True) == 3


@pytest.mark.parametrize('seconds,called,over', [(45., 1, 25.), (12., 1, 0.), (6., 3, 0.)])
def test_image_budget_stops_calls_that_would_not_fit_and_reports_the_overrun(scanned, monkeypatch, seconds, called, over):
    clock, reports = [100.], []
    monkeypatch.setattr(image_reread, 'monotonic', lambda: clock[0])
    monkeypatch.setattr('ingestion_services.flow_metrics.report', lambda name, values: reports.append(values))
    regions, reviews = [], []
    for i in range(3):
        r, v = pending('dòng chữ còn treo', 'dòng chữ khác')
        r[0]['owner_id'] = v[0]['owner_id'] = str(i)
        regions += r; reviews += v
    vision = scanned.vision('dòng chữ', image_reread=dict(max_regions=3, page_seconds=20))
    inner = vision.external

    def slow(engine, path):
        clock[0] += seconds
        return inner(engine, path)
    vision.external = slow
    assert image_reread.reread_images(vision, scanned.page, scanned.folder, 1, regions, reviews) == called
    assert reports[-1]['seconds'] == called*seconds and reports[-1]['over_budget_seconds'] == over
    assert [r['image_status'] == 'BUDGET_LIMIT' for r in reviews].count(True) == 3-called


def test_machine_replacement_refuses_lost_facts_but_people_decide():
    regions, reviews = pending('thu 30 ngày làm việc', 'thu 80 ngày làm việc')
    reading = reviews[0]['retry_readings'][0]
    assert not apply_reading(regions, reviews[0], 1, reading, policy='crop_consensus_v4')
    assert reviews[0]['replacement_refused'] == 'CRITICAL_LOST' and regions[0]['text'] == 'thu 30 ngày làm việc'
    assert apply_reading(regions, reviews[0], 1, reading, policy='person', operator=True)
    assert regions[0]['text'] == 'thu 80 ngày làm việc' and regions[0]['verified']


def ocr_line(text, words, owner='o'):
    """An OCR line with word evidence. / Một dòng OCR có bằng chứng mức từ."""
    box = [.1, .1, .8, .13]
    return dict(candidate_id=owner, owner_id=owner, text=text, box=box, score=.95, engine='ocr2docx', origin='primary',
                word_boxes=[dict(text=t, box=box, score=s, pass_readings=[dict(text=p, score=.95) for p in passes]) for t, s, passes in words])


def test_doubtful_field_is_cleared_in_place_or_left_to_a_person():
    from Luong1_Nap_Tai_Lieu.source_layout.doubtful_fields import CODE, close_doubts, open_doubts
    from Luong1_Nap_Tai_Lieu.source_layout.field_evidence import field_doubts
    text = 'Thời hạn 30 ngày'
    words = [('Thời', .5, ['Thời']), ('hạn', .99, ['hạn']), ('30', .97, ['30', '80']), ('ngày', .99, ['ngày'])]

    def reviewed(*readings):
        regions, reviews = [ocr_line(text, words)], []
        assert open_doubts(regions, reviews) == 1 and regions[0]['pending'] and reviews[0]['code'] == CODE
        # The weak ordinary word is not a critical field. / Từ thường đọc yếu không phải trường quan trọng.
        assert [d['text'] for d in reviews[0]['doubts']] == ['30'] and reviews[0]['rivals'] == ['80']
        reviews[0]['retry_readings'] = [dict(text=t) for t in readings]
        return close_doubts(regions, reviews), regions[0], reviews
    cleared, region, reviews = reviewed(text, text)
    assert cleared == 1 and not reviews and not region['pending'] and not region.get('verified') and not field_doubts(region)[1]
    for readings in ((text, text.replace('30', '80')), (text.replace('30', '80'),)*2, (text,), ('30 Thời hạn 80 ngày',)*2):
        cleared, region, reviews = reviewed(*readings)
        assert cleared == 0 and region['pending'] and reviews[0]['status'] == 'PENDING', readings


@pytest.mark.parametrize('score', [1., .97])
def test_no_score_closes_a_card_that_names_a_doubtful_word(score):
    from Luong1_Nap_Tai_Lieu.auto_source_review import accept_page_choices
    from Luong1_Nap_Tai_Lieu.source_layout.doubtful_fields import doubt_card
    from Luong1_Nap_Tai_Lieu.source_layout.vote import word_counts
    from Luong1_Nap_Tai_Lieu.vote_source_review import review_page as vote_page
    region = dict(ocr_line('Thời hạn 30 ngày', []), score=score, pending=True)
    card = doubt_card(region, [dict(text='30', why='passes-differ')], ['80'])
    # Even readings that repeat it word for word come from the same engine. / Kể cả các bản đọc lặp lại y hệt cũng từ cùng một engine.
    card['readings'] += [dict(card['readings'][0], engine=f'retry:region:{mode}') for mode in ('gray', 'smooth')]
    card['retry_consensus'] = region['text']
    assert accept_page_choices([region], [card], 1) == 0 and card['status'] == 'PENDING' and region['pending']
    assert vote_page([region], [card], 1, word_counts([region['text']]*5)) == 0 and card['status'] == 'PENDING' and region['pending']


def test_rare_spelling_of_a_common_phrase_goes_to_a_person():
    from Luong1_Nap_Tai_Lieu.source_layout.card_reason import card_reason
    from Luong1_Nap_Tai_Lieu.source_layout.rare_spelling import open_rare_spellings
    from Luong1_Nap_Tai_Lieu.source_layout.vote import word_counts
    lexicon = word_counts(['đồng chí Tổng Bí thư']*5+['ông Lê Văn Hương']*2+['ông Lê Văn Hường'])

    def page(*texts, **extra):
        return [dict(ocr_line(t, []), candidate_id=str(i), owner_id=str(i), **extra) for i, t in enumerate(texts)]
    regions, reviews = page('đồng chí Tông Bí thư', 'đồng chí Tổng Bí thư', 'ông Lê Văn Hường', 'ông Trần Lạ Lẫm'), []
    assert open_rare_spellings(regions, reviews, lexicon) == 1 and regions[0]['pending'] and not any(r.get('pending') for r in regions[1:])
    # The kept text is untouched; the common spelling is only a hint. / Chữ đang giữ không đổi; cách viết phổ biến chỉ là gợi ý.
    assert regions[0]['text'] == 'đồng chí Tông Bí thư' and reviews[0]['rivals'] == ['tổng'] and reviews[0]['status'] == 'PENDING'
    assert '“Tông”' in card_reason(reviews[0]) and '“tổng”' in card_reason(reviews[0])
    assert open_rare_spellings(regions, reviews, lexicon) == 0
    # What a person approved, the PDF text layer and tables are never questioned. / Không hỏi lại chữ người đã duyệt, lớp chữ PDF và bảng.
    for extra in (dict(verified=True), dict(engine='pdf'), dict(kind='table')):
        held = page('đồng chí Tông Bí thư')
        held[0].update(extra)
        assert open_rare_spellings(held, [], lexicon) == 0
    assert open_rare_spellings(page('đồng chí Tông Bí thư'), [], word_counts([])) == 0


@pytest.mark.parametrize('native,free_gb,device,expected', [
    (False, 8, 'cpu', 'float32'), (True, 8, 'cpu', None), (False, 1, 'cpu', None), (False, 8, 'gpu:0', None)])
def test_image_model_number_type_follows_the_machine(tmp_path, monkeypatch, native, free_gb, device, expected):
    import psutil
    import torch
    from Luong1_Nap_Tai_Lieu.vision import vl_number_type
    (tmp_path/'model.safetensors').write_bytes(b'x')
    monkeypatch.setattr(torch.cpu, '_is_avx512_bf16_supported', lambda: native, raising=False)
    monkeypatch.setattr(torch.cpu, '_is_amx_tile_supported', lambda: False, raising=False)
    monkeypatch.setattr(psutil, 'virtual_memory', lambda: SimpleNamespace(available=free_gb*1024**3))
    assert vl_number_type(device, tmp_path) == expected
    # Memory need unknown: no weights here, an empty file, or weights only in a subfolder. / Không rõ cần bao nhiêu RAM: thiếu, rỗng hoặc trọng số nằm ở thư mục con.
    for name, content in ((None, b''), ('model.safetensors', b''), ('sub/model.safetensors', b'x')):
        folder = tmp_path/f'unknown-{name}-{len(content)}'.replace('/', '_')
        folder.mkdir()
        if name:
            (folder/name).parent.mkdir(exist_ok=True)
            (folder/name).write_bytes(content)
        assert vl_number_type(device, folder) is None
    monkeypatch.delattr(torch.cpu, '_is_avx512_bf16_supported', raising=False)
    assert vl_number_type(device, tmp_path) is None


def test_layout_model_gets_our_words_and_never_turns_the_page(tmp_path):
    from Luong1_Nap_Tai_Lieu.layout import words_file
    from Luong1_Nap_Tai_Lieu.page_extract import _save_words
    image = tmp_path/'1.png'
    assert not _save_words(image, [dict(text='x')]) and not words_file(image).exists()
    line = ocr_line('Thời hạn', [('Thời', .9, []), ('hạn', .8, [])])
    assert _save_words(image, [line, dict(cells=[dict(word_boxes=[dict(text='ô', box=[0, 0, 1, 1], score=1.)])])])
    assert [w[0] for w in json.loads(words_file(image).read_text(encoding='utf-8'))] == ['Thời', 'hạn', 'ô']


def test_card_says_why_a_person_is_needed():
    from Luong1_Nap_Tai_Lieu.source_layout.card_reason import card_reason
    text = card_reason(dict(doubts=[dict(text='30')], retry_status='STILL_DISPUTED', image_status='NO_IMAGE_MODEL'))
    assert '“30”' in text and 'đọc lại vẫn khác nhau' in text and 'chưa có model đọc ảnh' in text
    assert card_reason({}) is None
