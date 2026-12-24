"""Compare readings by what they say, not by the score an engine gave itself.
So các bản đọc theo nội dung, không theo điểm engine tự chấm.

OCR scores are not comparable between engines and a short or reversed fragment often scores 1.0, so a score may order
readings that are otherwise equal but never proves one of them. / Điểm OCR không so được giữa các engine, và mảnh ngắn hoặc
chữ đọc ngược hay được chấm 1.0; điểm chỉ để xếp thứ tự các bản ngang nhau, không bao giờ chứng minh bản nào đúng.
"""
from collections import Counter
import re
import unicodedata

from language_core.vietnamese_syllables import plausibility, tokens
from storage.source_records import compact, protected

from .suspect_text import list_marker, odd_glyphs

NAME = re.compile(r'[^\W\d_a-zà-ỹđ][a-zà-ỹđ]+(?:\s+[^\W\d_a-zà-ỹđ][a-zà-ỹđ]+)+')
# Below this share of possible Vietnamese words the reading is garbage or upside down. / Dưới tỷ lệ này là chữ rác hoặc đọc ngược.
GARBLED = .5
# Signs that change what a number means. / Dấu làm đổi ý nghĩa con số.
SIGN = re.compile(r'[≥≤<>=±%‰]|(?<!\S)[-–−](?=\d)')
COMPLETE = .8   # A replacement keeps at least this share of the letters. / Bản thay thế giữ ít nhất tỷ lệ chữ này.


def _nfc(text):
    return unicodedata.normalize('NFC', text or '')


def critical(text):
    """Numbers, codes, negation or duty words, and names: a wrong one changes the meaning.
    Số, mã, từ phủ định hoặc nghĩa vụ, và tên: sai một chỗ là đổi nghĩa."""
    text = _nfc(text)
    return protected(text), tuple(' '.join(m.split()) for m in NAME.findall(text))


def has_critical(text):
    """The text states a number, code, negation or name. / Văn bản có số, mã, phủ định hoặc tên."""
    return critical(text) != critical('')


def undecided(review):
    """A blocking card nobody and nothing has settled. / Thẻ chặn chưa được người hay máy giải quyết."""
    return review.get('status') == 'PENDING' and review.get('blocking', True)


def garbled(text):
    """Too few possible Vietnamese words to be a real line. / Quá ít từ tiếng Việt khả dĩ để là dòng chữ thật."""
    return len(tokens(_nfc(text))) >= 3 and plausibility(_nfc(text)) < GARBLED


def agree_on_critical(texts):
    """No reading disputes a number, its sign, an unread glyph, a list mark, code, negation or name.
    Không bản nào khác nhau về số, dấu của số, nét chữ không đọc được, ký hiệu đầu mục, mã, phủ định hoặc tên."""
    return len({(critical(t), list_marker(t), tuple(SIGN.findall(_nfc(t))), len(odd_glyphs(t))) for t in texts}) <= 1


def content_loss(before, after):
    """Why `after` must not replace `before` without a person, or None.
    Lý do không được tự thay `before` bằng `after` khi chưa có người duyệt, hoặc None."""
    if not compact(before):
        return None
    if garbled(after) and not garbled(before):
        return 'GARBLED'
    if len(compact(after)) < COMPLETE*len(compact(before)):
        return 'SHORTER'
    lost = [Counter(old)-Counter(new) for old, new in zip(critical(before), critical(after))]
    return 'CRITICAL_LOST' if any(lost) else None


def ranked(readings):
    """Whole, readable readings first; the score only breaks ties. / Bản trọn vẹn, đọc được đứng trước; điểm chỉ phân định khi ngang nhau."""
    longest = max((len(compact(r['text'])) for r in readings), default=0)

    def key(r):
        whole = len(compact(r['text'])) >= COMPLETE*longest
        return garbled(r['text']), not whole, -round(plausibility(_nfc(r['text'])), 1), -r.get('score', 0), r['text']
    return sorted(readings, key=key)
