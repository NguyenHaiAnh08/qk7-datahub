"""Carry word-level OCR evidence into each chunk, so a doubt names the exact number or name instead of the whole passage.
Đưa bằng chứng OCR mức từ vào từng đoạn, để nghi ngờ chỉ đúng con số hoặc tên thay vì cả đoạn.

One weak word used to condemn a whole region while a wrong digit scored high passed. The two page passes see different
images, so a critical word they read differently is suspect whatever its score.
Trước đây một từ yếu làm cả vùng bị nghi, còn chữ số sai nhưng điểm cao thì lọt. Hai lượt đọc trang nhìn hai ảnh khác
nhau, nên từ quan trọng mà hai lượt đọc khác nhau là đáng ngờ bất kể điểm.
"""
import re
import unicodedata

from .reading_quality import NAME, garbled
from .suspect_text import bad_marker, wide_numbers

# A critical word below this score is worth a second look; set on development pages by field-level detection against false alarms.
# Từ quan trọng dưới điểm này đáng xem lại; chọn trên trang phát triển theo tỷ lệ bắt đúng và báo nhầm ở mức trường.
WORD_FLOOR = .92
# A rival reading below this score is noise, not a second opinion. / Bản đọc khác dưới điểm này là nhiễu, không phải ý kiến thứ hai.
RIVAL_FLOOR = .30
EDGES = re.compile(r'^\W+|\W+$')
DIGIT = re.compile(r'\d')


def _plain(text):
    return EDGES.sub('', unicodedata.normalize('NFC', text or ''))


def _word_reason(word):
    """Why this critical word is doubtful, or None. / Vì sao từ quan trọng này đáng ngờ, hoặc None."""
    text = _plain(word['text'])
    rivals = [r for key in ('pass_readings', 'original_readings') for r in word.get(key, [])
              if r.get('score', r.get('confidence', 0)/100) >= RIVAL_FLOOR and _plain(r.get('text'))]
    # A rival that joins or splits words still contains this one. / Bản đọc gộp hoặc tách từ vẫn chứa từ này.
    if any(text not in _plain(r['text']).split() and _plain(r['text']) != text for r in rivals):
        return 'passes-differ'
    return 'low-score' if word.get('score', 1.) < WORD_FLOOR else None


def field_doubts(source):
    """(checked, doubts) of a region or table cell: critical words the page evidence does not fully support.
    (đã kiểm, nghi ngờ) của một vùng hoặc ô bảng: các từ quan trọng mà bằng chứng trên trang chưa ủng hộ trọn vẹn."""
    text = unicodedata.normalize('NFC', source.get('text') or '')
    words = source.get('word_boxes') or []
    names = {part for m in NAME.findall(text) for part in m.split()}
    # Identical passes do not clear these two. / Các lượt đọc giống nhau không xóa được hai dấu hiệu này.
    mark = bad_marker(text)
    doubts = {mark: 'bad-marker'} if mark else {}
    doubts.update((number, 'wide-number') for number in wide_numbers(words))
    checked = bool(words) and all('score' in w for w in words)
    for word in words if checked else ():
        plain = _plain(word['text'])
        if DIGIT.search(plain) or plain in names:
            reason = _word_reason(word)
            # Two fresh readings at ingestion already agreed on it. / Hai bản đọc mới lúc nạp đã cùng xác nhận từ này.
            if reason and plain not in (source.get('reread_confirmed') or ()):
                doubts.setdefault(plain, reason)
    # Another engine that read the whole region but not this number disagrees with it.
    # Engine khác đọc trọn vùng mà không ra con số này tức là không đồng ý.
    for other in source.get('alternatives') or []:
        rival = unicodedata.normalize('NFC', other.get('text') or '')
        if len(rival) < .7*len(text) or garbled(rival) or other.get('native_hidden'):
            continue
        known = {_plain(t) for t in rival.split()}
        for token in {_plain(t) for t in text.split() if DIGIT.search(t)}-known:
            doubts.setdefault(token, 'readers-differ')
    return checked, [dict(text=t, why=w) for t, w in doubts.items() if t]


def describe(refs, raw, sources):
    """Attach score, human verification and doubtful fields to each source ref of a chunk; `sources` maps ref -> region or cell.
    Gắn điểm, trạng thái người xác minh và trường đáng ngờ vào từng nguồn của đoạn."""
    result = []
    for ref in refs:
        source = sources(ref)
        if source is None:
            result.append(ref)
            continue
        extra = {}
        if source.get('verified'):
            extra['verified'] = True
        elif str(ref.get('engine', '')).startswith('pdf'):
            pass    # A visible text layer is exact. / Lớp chữ nhìn thấy là chính xác.
        else:
            checked, doubts = field_doubts(source)
            here = {_plain(t) for t in unicodedata.normalize('NFC', raw[ref['start']:ref['end']]).split()}
            scores = [w['score'] for w in source.get('word_boxes') or [] if 'score' in w]
            extra.update(score=round(float(min(scores) if scores else source.get('score', 1.)), 4), checked=checked,
                         doubts=[d for d in doubts if d['text'] in here])
        result.append(dict(ref, **extra))
    return result
