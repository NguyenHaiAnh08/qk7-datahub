"""Signs of a misread field that agreement between passes cannot rule out; they only open a card, never edit text.
Dấu hiệu trường bị đọc sai mà các lượt đọc giống nhau không loại trừ được; chỉ tạo thẻ, không bao giờ sửa chữ.

Passes of one engine repeat the same mistake: "1." read as "]." or "11" read as "1" comes back identical every time.
So these checks look at the form of a list mark, the ink width of a number and what the document says elsewhere.
Các lượt đọc của cùng một engine lặp lại cùng lỗi: "1." thành "]." hay "11" thành "1" lần nào cũng ra y hệt. Vì vậy ở đây
xét hình thức ký hiệu đầu mục, bề rộng nét mực của con số và những gì chính tài liệu viết ở chỗ khác.
"""
from collections import Counter, defaultdict
from functools import lru_cache
import re
import unicodedata

# Reasons that re-reading by the same engine cannot clear. / Lý do mà việc cùng engine đọc lại không xóa được.
UNPROVABLE = {'bad-marker', 'wide-number', 'date-conflict', 'unknown-word', 'odd-glyph'}
# Width of a printed digit is .45-.70 of its height; a lost digit leaves at least .85 per remaining one.
# Chữ số in rộng .45-.70 chiều cao; mất một chữ số thì mỗi chữ số còn lại chiếm từ .85.
WIDEST_DIGIT = .8
SEEN = 3      # A word the library shows this often with its neighbour is real. / Từ gặp chừng này lần cùng từ kề là từ thật.

LEAD = re.compile(r'\s*(\S{1,8}?[.)])(?=\s)')
BULLET = re.compile(r'[-–—•+*.…"\'“”‘’(\[]*[.)]')
NUMBERED = re.compile(r'\(?(?:\d+(?:\.\d+)*[a-zđ]?|[a-zđ]{1,2}|[A-ZĐ]|[IVXLC]+|[ivx]+)[.)]')
# Glyphs that stand in for 1 or 0 in a list mark. / Ký tự hay bị đọc thay cho 1 hoặc 0 ở ký hiệu đầu mục.
STAND_IN = set('lJO|!][}{/\\')
CODE_DATE = re.compile(r'(\d+/(\d{4})/[^\W\d_][\w\-–]*)\s*,?\s*ngày\s+(\d{1,2}\s*(?:/|tháng)\s*\d{1,2}\s*(?:/|năm)\s*(\d{4}))', re.I)

# Signs OCR writes when it cannot name a glyph; Vietnamese text does not print them against a word.
# Ký hiệu OCR ghi ra khi không nhận được nét chữ; văn bản tiếng Việt không in chúng sát một từ.
UNNAMED = '□■▯▢�'
ODD = UNNAMED + '¿¡®©™¤¬¦^`´¸ˆ˜˚£¥¢'
ODD_MARK = re.compile(rf'[{UNNAMED}]|(?<=[^\W_])[{re.escape(ODD)}]+|(?<=[^\W_][)”"’])[{re.escape(ODD)}]+|^\s*[{re.escape(ODD)}]+(?=\s*[^\W_])')
QUESTION_MARK = re.compile(r'(?<=[^\W_])\s?\?')
SENTENCE_END = re.compile(r'[.;!?]\s')
ASKING = {'gì', 'nào', 'ai', 'sao', 'đâu', 'mấy', 'nhiêu', 'chăng', 'liệu'}
ASKING_LAST = {'không', 'chưa', 'hả', 'à', 'ư', 'nhỉ', 'hay'}     # Common words elsewhere; asking only near the end. / Từ thường gặp, chỉ là từ hỏi khi ở gần cuối câu.


def _nfc(text):
    return unicodedata.normalize('NFC', text or '')


def list_marker(text):
    """A valid list mark opening the line ("1.", "2.3.", "a)", "IV."), or None. / Ký hiệu đầu mục hợp lệ mở đầu dòng, hoặc None."""
    found = LEAD.match(_nfc(text))
    return found[1] if found and NUMBERED.fullmatch(found[1]) and not bad_marker(text) else None


def bad_marker(text):
    """A list mark no numbering uses ("].", "l.", "4,2.", "l1."), or None. / Ký hiệu đầu mục mà không kiểu đánh số nào dùng, hoặc None."""
    found = LEAD.match(_nfc(text))
    mark = found and found[1]
    if not mark or BULLET.fullmatch(mark):
        return None
    body = mark[:-1].lstrip('(')
    if re.fullmatch(r'\d+(?:[,;:]\d+)+', body):
        return mark
    # "l)" is a real point; "l." is not a clause. / "l)" là điểm có thật; "l." không phải khoản.
    if body == 'l' and mark.endswith(')'):
        return None
    stands_in = body and len(body) <= 3 and all(c in STAND_IN or c.isdigit() for c in body)
    return mark if stands_in and not body.isdigit() else None


def wide_numbers(words):
    """Numbers whose ink is too wide for their digits: one was dropped. / Con số có nét mực rộng quá so với số chữ số: đã rơi một chữ số."""
    found = []
    for word in words or ():
        text, box = _nfc(word.get('text')).strip(), word.get('raster_box')
        if box and text.isdecimal():
            x0, y0, x1, y1 = box
            if y1 > y0 and (x1-x0)/(y1-y0)/len(text) > WIDEST_DIGIT:
                found.append(text)
    return found


def odd_glyphs(text, before=''):
    """Words touching a sign that stands for an unread glyph, often a footnote number: "chế độ³" read as "chế độ?".
    `before` is the previous line, where a wrapped question may have its question word.
    Các từ dính ký hiệu thay cho nét chữ không đọc được, thường là số chú thích: "chế độ³" thành "chế độ?".
    `before` là dòng liền trước, vì câu hỏi xuống dòng có thể để từ hỏi ở đó."""
    text = _nfc(text)
    spots = [m.start() for m in ODD_MARK.finditer(text)]
    for mark in QUESTION_MARK.finditer(text):
        sentence = SENTENCE_END.split(text[:mark.start()])
        asked = sentence[-1] if len(sentence) > 1 else SENTENCE_END.split(_nfc(before))[-1]+' '+sentence[-1]
        words = re.findall(r'\w+', asked.casefold())
        if not ASKING & set(words) and not ASKING_LAST & set(words[-3:]):
            spots.append(mark.end()-1)
    found = []
    for spot in spots:
        # Name the whole word, so that the card can point at it. / Nêu cả từ để thẻ chỉ đúng chỗ.
        start = re.search(r'\S*\s?$', text[:spot])
        found.append((start[0].strip()+re.match(r'\s*\S+', text[spot:])[0]).strip())
    return list(dict.fromkeys(found))


def date_conflicts(lines):
    """{line index: [date]} where a cited document has another year than its own number, or another date than elsewhere.
    {số dòng: [ngày]} khi văn bản viện dẫn có năm khác với số hiệu của nó, hoặc ngày khác với chỗ khác."""
    text, starts = '', []
    for line in lines:
        starts.append(len(text))
        text += _nfc(line)+' '
    cited = defaultdict(list)
    for m in CODE_DATE.finditer(text):
        cited[m[1].casefold()].append((tuple(map(int, re.findall(r'\d+', m[3]))), m))
    found = defaultdict(list)
    for uses in cited.values():
        dates = Counter(day for day, _ in uses).most_common()
        usual = dates[0][0] if len(dates) == 1 or dates[0][1] > dates[1][1] else None
        for day, m in uses:
            if day != usual or m[2] != m[4]:
                line = max(i for i, start in enumerate(starts) if start <= m.start(3))
                found[line] += [t for t in m[3].split() if any(c.isdigit() for c in t)]
    return dict(found)


def _key(word):
    """Same key for both placings of a tone mark ("hoà", "hòa"). / Cùng khóa cho hai cách đặt dấu thanh."""
    tones = '\u0300\u0301\u0303\u0309\u0323'
    parts = unicodedata.normalize('NFD', word.casefold())
    return ''.join(c for c in parts if c not in tones)+''.join(sorted(c for c in parts if c in tones))


def _bare(word):
    return ''.join(c for c in unicodedata.normalize('NFD', word.casefold().replace('đ', 'd')) if not unicodedata.combining(c))


@lru_cache(maxsize=2)
def load_pairs(path):
    """(known words, words after, words before) from a word-pair table; the first two columns are used.
    (từ đã biết, từ đứng sau, từ đứng trước) từ bảng cặp từ; dùng hai cột đầu."""
    known, after, before = set(), defaultdict(set), defaultdict(set)
    with open(path, encoding='utf8') as rows:
        for row in rows:
            cells = row.rstrip('\n').split('\t')
            if row.startswith('#') or len(cells) < 2 or cells[0] == 'w1':
                continue
            a, b = _key(cells[0]), _key(cells[1])
            known.update((a, b))
            after[a, _bare(b)].add(b)
            before[_bare(a), b].add(a)
    return known, dict(after), dict(before)


def unknown_words(text, pairs, lexicon=None):
    """Words missing from the dictionary while one other marking fits a neighbour; names and words the library repeats are left out.
    Các từ không có trong từ điển trong khi đúng một cách bỏ dấu khác lại hợp với từ kề; bỏ qua tên riêng và từ thư viện lặp lại."""
    known, after, before = pairs
    lexicon = lexicon or {}
    tokens = re.findall(r'\w+', _nfc(text))
    lower = [t.casefold() for t in tokens]
    found = []
    for i, token in enumerate(tokens):
        if not token.isalpha() or len(token) < 3 or _key(token) in known or (token[0].isupper() and not token.isupper()):
            continue
        left, right = lower[i-1] if i else '', lower[i+1] if i+1 < len(lower) else ''
        if max(lexicon.get((left, lower[i]), 0), lexicon.get((lower[i], right), 0)) >= SEEN:
            continue
        fits = after.get((_key(left), _bare(token)), set()) | before.get((_bare(token), _key(right)), set())
        if len(fits) == 1:
            found.append(token)
    return found
