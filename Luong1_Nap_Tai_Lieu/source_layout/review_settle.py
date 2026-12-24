"""Settle review cards that need no human: margin text, specks, closing blocks, agreeing readings.
Tự giải các thẻ không cần người xác minh: chữ lề, vết mực nhỏ, khối kết thúc, các bản đọc trùng nhau.

Runs before targeted OCR retry (saves time) and again when review cards open.
Chạy trước bước đọc lại OCR (đỡ tốn thời gian) và khi mở thẻ xác minh.
"""
import re
import unicodedata

from .blocks import classify
from .content_area import EDGE, EXCLUDED_ROLES, _fold, outside_content
from .decorations import decorative_text

SPECK_H = .007   # Taller than this is a real text line. / Cao hơn mức này là dòng chữ thật.
SPECK_W = .02    # Wider than this may hold a word. / Rộng hơn mức này có thể chứa một từ.
FOLIO_W = .04    # A lone page number at the top/bottom edge. / Số trang đứng riêng ở mép trên/dưới.
UNREAD = ('ocr2docx-gap', 'ocr2docx-unresolved')
RECIPIENTS = re.compile(r'^\W*noi nhan\s*:')
APPENDIX = re.compile(r'^\W*(?:phu luc|mau so|bieu mau)\b')


def _norm(text):
    """Compare readings without Unicode form or spacing noise. / So bản đọc bỏ khác biệt dạng Unicode và khoảng trắng."""
    return re.sub(r'\s+', ' ', unicodedata.normalize('NFC', text or '')).strip()


def _texts(review):
    return [r.get('text') or '' for r in review.get('readings', []) if r.get('engine') not in UNREAD and (r.get('text') or '').strip()]


def _members(regions, review):
    return [r for r in regions if r.get('owner_id') == review.get('owner_id')]


def _drop(regions, review, status):
    """Remove the region from the source. / Bỏ vùng khỏi nguồn."""
    owner = review.get('owner_id')
    regions[:] = [r for r in regions if r.get('owner_id') != owner]
    review.update(status=status, blocking=False, confirmed='', confirmed_by='auto_settle')


def margin(review, texts):
    """Text outside the content frame, including a misread page number. / Chữ ngoài khung nội dung, kể cả số trang đọc sai."""
    x0, y0, x1, y1 = review['box']
    if texts and all(outside_content(dict(box=review['box'], text=t)) for t in texts):
        return True
    at_edge = y1 <= EDGE or y0 >= 1 - EDGE
    return at_edge and x1 - x0 <= FOLIO_W and abs(x0 + x1 - 1) < .2 and all(len(_norm(t)) <= 3 for t in texts)


def speck(review, texts):
    """Ink too small to be a word (an accent or dot split from its line). / Mực quá nhỏ để là một từ (dấu thanh, chấm tách khỏi dòng)."""
    x0, y0, x1, y1 = review['box']
    letters = max((sum(c.isalnum() for c in t) for t in texts), default=0)
    return y1 - y0 < SPECK_H and x1 - x0 < SPECK_W and letters <= 2


def ornament(texts):
    """Every engine read only dashes or bullets. / Mọi bộ đọc chỉ thấy gạch hoặc dấu chấm."""
    return bool(texts) and all(decorative_text(t) for t in texts)


def closing_zone(regions):
    """Band from "Nơi nhận:" down to the page end or the next appendix title.
    Dải từ "Nơi nhận:" xuống cuối trang hoặc tới tiêu đề phụ lục kế tiếp."""
    texts = [(r['box'], _fold(r.get('text'))) for r in regions if r.get('box') and (r.get('text') or '').strip()]
    anchors = [b for b, t in texts if RECIPIENTS.match(t)]
    if not anchors: return None
    top = min(b[1] for b in anchors) - .01
    stops = [b[1] for b, t in texts if b[1] > top + .02 and APPENDIX.match(t)]
    return top, min(stops, default=1.01)


def closing_owners(regions):
    """Owners inside recipient or signature blocks. / Chủ vùng thuộc khối nơi nhận hoặc chữ ký."""
    ordered = sorted((r for r in regions if r.get('box') and (r.get('text') or '').strip()), key=lambda r: (r['box'][1], r['box'][0]))
    owners = {r.get('owner_id') for r, role in zip(ordered, classify(ordered)) if role in EXCLUDED_ROLES and r.get('owner_id')}
    # Two-column closings (list left, signature right) break the line-by-line roles. / Khối hai cột (nơi nhận trái, chữ ký phải) làm đứt chuỗi vai trò.
    zone = closing_zone(regions)
    if zone:
        owners |= {r.get('owner_id') for r in regions if r.get('box') and zone[0] <= r['box'][1] and r['box'][3] <= zone[1]}
    return owners - {None}


def settle_reviews(regions, reviews):
    """Settle what needs no human; return how many. / Tự giải thẻ không cần người; trả số thẻ đã giải."""
    closing = None
    settled = 0
    for review in reviews:
        if review.get('status') != 'PENDING' or review.get('overlapping_owners') or not review.get('box'):
            continue
        texts = _texts(review)
        if margin(review, texts):
            _drop(regions, review, 'IGNORED_MARGIN')
        elif speck(review, texts):
            _drop(regions, review, 'IGNORED_NOISE')
        elif ornament(texts) and not any(r.get('kind') in ('table', 'formula') for r in _members(regions, review)):
            for r in _members(regions, review): r.update(pending=False, non_indexable='decoration')
            review.update(status='IGNORED_DECORATION', blocking=False)
        else:
            if closing is None: closing = closing_owners(regions)
            if review.get('owner_id') not in closing:
                continue
            # Closing blocks are never indexed; the page region answers questions about them.
            # Khối kết thúc không lập chỉ mục; câu hỏi về chúng được trả bằng vùng trang.
            for r in _members(regions, review): r.update(pending=False)
            review.update(status='IGNORED_EXCLUDED', blocking=False, confirmed_by='auto_settle')
        settled += 1
    return settled


def same_reading(variants):
    """True when every variant is the same text. / Đúng khi mọi phương án là cùng một chữ."""
    return len({_norm(v) for v in variants}) <= 1
