"""Send a doubtful number or name to the targeted re-read during ingestion, before a question ever depends on it.
Đưa con số hoặc tên đáng ngờ sang bước đọc lại ngay lúc nạp, trước khi có câu hỏi nào dựa vào nó.

Two fresh 300 dpi readings that both show the kept glyphs at the same place clear the doubt; anything else leaves a card
with every reading for a person. Clearing a doubt is not human verification: the region stays machine-read.
Hai bản đọc mới ở 300 dpi cùng ra đúng ký tự đang giữ tại đúng vị trí thì xóa nghi ngờ; còn lại thành thẻ kèm mọi bản
đọc cho người duyệt. Xóa nghi ngờ không phải là người xác minh: vùng vẫn là chữ máy đọc.
"""
from language_core.word_compare import counterparts, glyphs, words
from storage.source_records import physical_order, valid_box

from .field_evidence import field_doubts
from .suspect_text import UNPROVABLE, date_conflicts, odd_glyphs, unknown_words

CODE = 'DOUBTFUL_FIELD'


def doubt_card(region, doubts, rivals):
    """Card that asks a person about named words of one line. / Thẻ hỏi người duyệt về các từ được nêu của một dòng."""
    return dict(box=region['box'], owner_id=region['owner_id'], status='PENDING', code=CODE, blocking=True, severity='S3',
                doubts=doubts, rivals=rivals,
                readings=[dict(text=region['text'], engine=region.get('origin', region['engine']), box=region['box'], score=region['score'])])


def _page_doubts(regions, pairs):
    """{owner: doubts} seen only by comparing lines or a dictionary. / {chủ thẻ: nghi ngờ} chỉ thấy khi so các dòng với nhau hoặc với từ điển."""
    lines = physical_order([r for r in regions if r.get('kind') != 'table' and valid_box(r.get('box'))])
    found = {}
    for i, dates in date_conflicts([r.get('text') for r in lines]).items():
        found.setdefault(lines[i].get('owner_id'), []).extend(dict(text=t, why='date-conflict') for t in dates)
    before = ''
    for line in lines:
        found.setdefault(line.get('owner_id'), []).extend(dict(text=t, why='odd-glyph') for t in odd_glyphs(line.get('text'), before))
        before = line.get('text') or ''
    for line in lines if pairs else ():
        found.setdefault(line.get('owner_id'), []).extend(dict(text=t, why='unknown-word') for t in unknown_words(line.get('text'), pairs))
    return found


def open_doubts(regions, reviews, pairs=None):
    """Add a card for every OCR line whose critical words lack support and that has no card yet.
    Thêm thẻ cho mỗi dòng OCR có từ quan trọng thiếu căn cứ mà chưa có thẻ.

    `pairs` is the optional dictionary of suspect_text.load_pairs. / `pairs` là từ điển tùy chọn của suspect_text.load_pairs."""
    owned = {r.get('owner_id'): r for r in reviews}
    page = _page_doubts(regions, pairs)
    added = 0
    for region in regions:
        if (region.get('kind') == 'table' or region.get('verified')
                or str(region.get('engine', '')).startswith('pdf') or not valid_box(region.get('box'))):
            continue
        doubts = list({d['text']: d for d in field_doubts(region)[1]+page.get(region.get('owner_id'), [])}.values())
        card = owned.get(region.get('owner_id'))
        if card is not None or region.get('pending'):
            # The card is already there: name the word, so that equal readings cannot close it. / Đã có thẻ: nêu tên từ để các bản đọc giống nhau không đóng được thẻ.
            unproven = [d for d in doubts if d['why'] in UNPROVABLE]
            if unproven and card is not None and card.get('status') == 'PENDING':
                card['doubts'] = (card.get('doubts') or [])+unproven
            continue
        if not doubts:
            continue
        rivals = sorted({r['text'] for w in region.get('word_boxes') or [] for r in w.get('pass_readings', [])
                         if glyphs(w['text']) in {glyphs(d['text']) for d in doubts} and glyphs(r['text']) != glyphs(w['text'])})
        region['pending'] = True
        reviews.append(doubt_card(region, doubts, rivals))
        added += 1
    return added


def close_doubts(regions, reviews):
    """Drop the cards whose doubtful words both re-readings confirm in place. / Bỏ thẻ mà cả hai bản đọc lại xác nhận từ đáng ngờ đúng vị trí."""
    cleared = 0
    for review in [r for r in reviews if r.get('code') == CODE and r.get('status') == 'PENDING']:
        members = [r for r in regions if r.get('owner_id') == review['owner_id']]
        readings = review.get('retry_readings') or []
        if len(members) != 1 or len(readings) < 2 or any(d.get('why') in UNPROVABLE for d in review['doubts']):
            continue
        kept = words(members[0]['text'])
        asked = {glyphs(d['text']) for d in review['doubts']}
        places = [counterparts(kept, words(r['text'])) for r in readings]
        checked = [i for i, w in enumerate(kept) if asked & {glyphs(w), *map(glyphs, w.replace('/', ' ').replace('-', ' ').split())}]
        if checked and all(place[i] == glyphs(kept[i]) for place in places for i in checked):
            members[0].update(pending=False, reread_confirmed=[d['text'] for d in review['doubts']])
            reviews.remove(review)
            cleared += 1
    return cleared
