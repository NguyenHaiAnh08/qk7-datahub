"""Doubt a name whose spelling is rare while the same phrase with one other mark is common ("Tông Bí" beside many "Tổng Bí").
Nghi một tên có cách viết hiếm trong khi cùng cụm từ chỉ khác một dấu lại phổ biến ("Tông Bí" cạnh nhiều "Tổng Bí").

The same engine can lose the same faint mark in every pass and re-reading, so agreement proves nothing here; the rest of
the text shows it. The word is never rewritten: a person decides on a card that names the common spelling as a hint.
Cùng một engine có thể mất cùng một dấu mờ ở mọi lượt đọc và đọc lại, nên sự đồng thuận không chứng minh được gì; phần còn
lại của văn bản mới cho thấy. Từ đó không bao giờ bị sửa: người duyệt quyết định trên thẻ có nêu cách viết phổ biến làm gợi ý.
"""
import re
import unicodedata

from storage.source_records import valid_box

from .doubtful_fields import doubt_card
from .reading_quality import NAME

COMMON = 4    # The other spelling must be seen this often. / Cách viết kia phải gặp ít nhất chừng này lần.
TIMES = 4     # And this many times more than the present one. / Và gấp chừng này lần cách viết đang có.
MARKED = ('aàáảãạăằắẳẵặâầấẩẫậ', 'eèéẻẽẹêềếểễệ', 'iìíỉĩị', 'oòóỏõọôồốổỗộơờớởỡợ', 'uùúủũụưừứửữự', 'yỳýỷỹỵ', 'dđ')
FAMILY = {char: group for group in MARKED for char in group}


def _other_marks(word):
    """The word with the mark of one letter changed. / Từ đó với dấu của đúng một chữ cái được đổi."""
    for i, char in enumerate(word):
        for other in FAMILY.get(char, ''):
            if other != char:
                yield word[:i]+other+word[i+1:]


def rare_spellings(text, lexicon):
    """{word: common spelling} for name words whose neighbour pair is far more common with another mark; `lexicon` counts pairs.
    {từ: cách viết phổ biến} cho các từ trong tên mà cặp từ kề phổ biến hơn hẳn khi đổi một dấu; `lexicon` đếm cặp từ."""
    text = unicodedata.normalize('NFC', text or '')
    names = [m.span() for m in NAME.finditer(text)]
    tokens = [(m.group(), m.start()) for m in re.finditer(r'\w+', text)]
    lower = [t.casefold() for t, _ in tokens]
    found = {}
    for i, (word, start) in enumerate(tokens):
        if not any(a <= start < b for a, b in names):
            continue
        for near, pair in ((i-1, lambda w: (lower[i-1], w)), (i+1, lambda w: (w, lower[i+1]))):
            if not 0 <= near < len(tokens):
                continue
            usual, other = max(((lexicon.get(pair(o), 0), o) for o in _other_marks(lower[i])), default=(0, ''))
            if usual >= COMMON and usual >= TIMES*lexicon.get(pair(lower[i]), 0):
                found[word] = other
                break
    return found


def open_rare_spellings(regions, reviews, lexicon):
    """Add a card for each settled machine-read line with such a name; returns how many cards were added.
    Thêm thẻ cho mỗi dòng máy đọc đã chốt có tên như vậy; trả số thẻ đã thêm."""
    owned = {r.get('owner_id') for r in reviews}
    added = 0
    for region in regions if lexicon else ():
        # A line that already had a card keeps that answer. / Dòng đã có thẻ thì giữ câu trả lời của thẻ đó.
        if (region.get('kind') == 'table' or region.get('pending') or region.get('verified') or region.get('owner_id') in owned
                or str(region.get('engine', '')).startswith('pdf') or not valid_box(region.get('box'))):
            continue
        words = rare_spellings(region.get('text'), lexicon)
        if words:
            region['pending'] = True
            reviews.append(doubt_card(region, [dict(text=w, why='rare-spelling') for w in words], sorted(set(words.values()))))
            added += 1
    return added
