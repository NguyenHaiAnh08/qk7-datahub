"""Score how much a line looks like real Vietnamese text. / Chấm mức một dòng giống chữ tiếng Việt thật."""

import re
import unicodedata

# Tone marks combine on the vowel; letter marks (ă â ê ô ơ ư đ) are part of the letter. / Dấu thanh ghép trên nguyên âm; dấu chữ (ă â ê ô ơ ư đ) thuộc về chữ cái.
TONES = {'̀': 'huyền', '́': 'sắc', '̃': 'ngã', '̉': 'hỏi', '̣': 'nặng'}
ONSETS = ('ngh', 'ng', 'nh', 'ch', 'gh', 'gi', 'kh', 'ph', 'qu', 'th', 'tr',
          'b', 'c', 'd', 'đ', 'g', 'h', 'k', 'l', 'm', 'n', 'p', 'r', 's', 't', 'v', 'x', '')
# Vowel groups that may end a syllable / Nhóm nguyên âm được phép đứng cuối âm tiết.
OPEN = set('a e ê i o ô ơ u ư y ai ao au ay âu ây eo êu ia iu oa oai oao oay oe oeo oi ôi ơi '
           'ua uây ui uê uy uya uyu uôi uơ ươi ươu ưa ưi ưu iêu yêu uâu'.split())
# Vowel groups that take a final consonant / Nhóm nguyên âm đi với phụ âm cuối.
CLOSED = set('a ă â e ê i o ô ơ u ư y iê yê oa oă oe oo uâ uê uy uyê uô ươ'.split())
CODAS = ('ng', 'nh', 'ch', 'c', 'm', 'n', 'p', 't')
STOPS = ('c', 'ch', 'p', 't')
VOWELS = 'aăâeêioôơuưy'
NUMBER = re.compile(r'^[0-9]+(?:[.,:/-][0-9]+)*%?$')
ABBREVIATION = re.compile(r'^[A-ZĐ]{1,6}$')
ROMAN = re.compile(r'^[IVXLC]+$')
CODE = re.compile(r'^[A-ZĐ]{1,5}[0-9]{2,}[A-Z0-9]*$')
MARKER = re.compile(r'^(?:[a-zđ]|[0-9]{1,3})[).]$')
EDGE = re.compile(r'^[\W_]+|[\W_]+$')


def _split_tone(word):
    """Return the word without tone marks and the tones found. / Trả từ đã bỏ dấu thanh và các dấu thanh tìm thấy."""
    decomposed = unicodedata.normalize('NFD', word)
    tones = [TONES[c] for c in decomposed if c in TONES]
    bare = unicodedata.normalize('NFC', ''.join(c for c in decomposed if c not in TONES))
    return bare, tones


def is_syllable(word):
    """Check onset + vowel group + final consonant + tone rules. / Kiểm âm đầu + nhóm vần + âm cuối + luật dấu thanh."""
    bare, tones = _split_tone(word.lower())
    if len(tones) > 1 or not bare or any(c not in VOWELS and c not in 'bcdđghklmnpqrstvx' for c in bare):
        return False
    for onset in ONSETS:
        if not bare.startswith(onset):
            continue
        rest = bare[len(onset):]
        if onset == 'gi' and not rest:
            return True  # "gì" / "gì" is a full syllable. / "gì" là âm tiết đủ.
        if onset == 'qu' and rest[:1] == 'u':
            continue
        coda = next((c for c in CODAS if rest.endswith(c) and rest != c), '')
        vowel = rest[:len(rest) - len(coda)]
        if not vowel or any(c not in VOWELS for c in vowel):
            continue
        if (vowel in CLOSED if coda else vowel in OPEN):
            # Stop finals only carry sắc or nặng / Âm cuối tắc chỉ mang dấu sắc hoặc nặng.
            return not (coda in STOPS and (not tones or tones[0] not in ('sắc', 'nặng')))
    return False


def tokens(text):
    """Split into word tokens, dropping edge punctuation. / Tách token từ, bỏ dấu câu ở hai đầu."""
    result = []
    for raw in unicodedata.normalize('NFC', text).split():
        if MARKER.match(raw):
            result.append('0')  # List marker "b)" or "2." / Ký hiệu mục "b)" hoặc "2.".
            continue
        for part in re.split(r'[/–-]', raw):
            part = EDGE.sub('', part)
            if part:
                result.append(part)
    return result


def token_valid(token):
    """Numbers, abbreviations and Vietnamese syllables count as valid. / Số, chữ viết tắt và âm tiết tiếng Việt được coi là hợp lệ."""
    if NUMBER.match(token) or ABBREVIATION.match(token) or ROMAN.match(token) or CODE.match(token):
        return True
    if token[:1].isdigit() and token.rstrip('.)').isdigit():
        return True
    # "12a" style numbering is fine; lone consonants are scan noise. / Số kiểu "12a" hợp lệ; phụ âm lẻ là nhiễu quét.
    if re.match(r'^[0-9]+[a-zđ]$', token):
        return True
    return token.isalpha() and is_syllable(token)


def plausibility(text):
    """Share of tokens that are valid; 1.0 for text without tokens. / Tỷ lệ token hợp lệ; 1.0 khi không có token."""
    items = tokens(text)
    return sum(map(token_valid, items)) / len(items) if items else 1.0


def fold(text):
    """Lower-case text without any marks, for accent-insensitive comparison. / Chữ thường không dấu để so sánh bỏ qua dấu."""
    decomposed = unicodedata.normalize('NFD', text.lower().replace('đ', 'd'))
    return re.sub(r'\W+', '', ''.join(c for c in decomposed if not unicodedata.combining(c)))


def marks(text):
    """Count accent and letter marks / Đếm dấu thanh và dấu chữ."""
    return sum(1 for c in unicodedata.normalize('NFD', text) if unicodedata.combining(c)) + text.lower().count('đ')
