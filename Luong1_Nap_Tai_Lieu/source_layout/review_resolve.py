"""Decide disputed words without a human when one reading is clearly impossible.
Tự quyết từ nghi vấn khi một bản đọc rõ ràng không thể đúng.

Rules run per hunk (one disputed word); a card is settled only when every hunk is decided.
Các quy tắc chạy theo từng vị trí nghi vấn; thẻ chỉ tự giải khi mọi vị trí đều đã quyết.
  syllable — only one reading is made of valid Vietnamese syllables, numbers or abbreviations.
             chỉ một bản đọc gồm toàn âm tiết tiếng Việt, số hoặc chữ viết tắt hợp lệ.
  document — a document number/code agrees with the same code elsewhere in the document.
             số hiệu/mã khớp với cùng mã ở chỗ khác trong tài liệu.
  sequence — a list mark a) b) c) / 1. 2. follows the marks before and after it on the page.
             ký hiệu đầu dòng nối tiếp ký hiệu đứng trước và sau trên trang.
"""
import re
import unicodedata

from language_core.vietnamese_syllables import token_valid, tokens
from storage.source_records import physical_order

# Vietnamese list letters skip f, j, w, z. / Chữ cái đầu dòng tiếng Việt bỏ f, j, w, z.
LETTERS = 'a b c d đ e g h i k l m n o p q r s t u v x y'.split()
MARK = re.compile(r'^\(?([a-zđ]|[0-9]{1,3})([).])$')
# Codes worth matching across the document: digits mixed with letters or separators.
# Mã đáng đối chiếu toàn tài liệu: chữ số đi cùng chữ cái hoặc dấu phân cách.
CODE = re.compile(r'^(?=.*\d)(?=.*[A-Za-zĐđ/\-.])[\w/.\-]{4,}$')
EDGE = re.compile(r'^[\s,;:()\[\]"“”]+|[\s,;:()\[\]"“”]+$')


def _nfc(text):
    return unicodedata.normalize('NFC', str(text or '')).strip()


def _valid(text):
    """Every token valid and at least one token. / Mọi token hợp lệ và có ít nhất một token."""
    items = tokens(_nfc(text))
    return bool(items) and all(map(token_valid, items))


def syllable_pick(texts):
    """The only fully valid reading, if the others each hold an invalid token.
    Bản đọc hợp lệ duy nhất, khi mỗi bản còn lại có token sai."""
    texts = [_nfc(t) for t in texts]
    if len(texts) < 2 or not all(tokens(t) for t in texts):
        return None  # An insertion/deletion is never decided here. / Chèn/xóa từ không tự quyết.
    valid = [t for t in texts if _valid(t)]
    return valid[0] if len(valid) == 1 else None


def document_codes(texts):
    """Code-like tokens of settled text in the document. / Token dạng mã trong phần chữ đã chốt của tài liệu."""
    found = set()
    for text in texts:
        for raw in _nfc(text).split():
            word = EDGE.sub('', raw)
            if CODE.match(word):
                found.add(word)
    return found


def document_pick(texts, codes):
    """The only reading whose code appears elsewhere in the document.
    Bản đọc duy nhất có mã xuất hiện ở chỗ khác trong tài liệu."""
    words = [EDGE.sub('', _nfc(t)) for t in texts]
    if len(words) < 2 or not codes or not all(CODE.match(w) for w in words):
        return None
    hits = [t for t, w in zip(texts, words) if w in codes]
    return _nfc(hits[0]) if len(hits) == 1 else None


def _mark(text):
    """(kind, position, closer) of a list mark, or None. / (loại, thứ tự, dấu đóng) của ký hiệu đầu dòng."""
    m = MARK.match(_nfc(text).lower())
    if not m: return None
    value, closer = m.groups()
    if value.isdigit(): return 'digit', int(value), closer
    return ('letter', LETTERS.index(value), closer) if value in LETTERS else None


def tentative_marks(texts):
    """Candidate leading mark of each open region: its disputed mark if only one reading has one,
    'text' when the start is not disputed. / Ký hiệu ứng viên của vùng chưa chốt: ký hiệu đang tranh chấp nếu
    chỉ một dạng, 'text' khi phần đầu vùng không tranh chấp."""
    out = {}
    for focus, owner in texts:
        hunks = focus.get('hunks') or []
        if not hunks: out[owner] = None; continue  # Start unknown. / Không rõ phần đầu.
        if (hunks[0].get('fixed_before') or '').strip(): out[owner] = 'text'; continue
        found = {_mark(v.get('text', '')) for v in hunks[0].get('variants', [])} - {None}
        out[owner] = next(iter(found)) + (False,) if len(found) == 1 else None
    return out


def page_marks(regions, unsettled=(), tentative=None):
    """Open regions block inference. / Không suy diễn xuyên qua vùng chưa chốt."""
    ordered = physical_order([r for r in regions if r.get('box') and (r.get('text') or '').strip()])
    result, seen = [], set()
    for r in ordered:
        owner = r.get('owner_id')
        # A multi-line region counts once, by its first line. / Vùng nhiều dòng chỉ tính một lần, theo dòng đầu.
        if owner is not None and owner in seen: continue
        seen.add(owner)
        mark = _mark(r['text'].split()[0])
        if owner in unsettled:
            mark = ('pending',)
        result.append((owner, mark))
    return result


def sequence_pick(texts, owner, marks):
    """The reading that continues the previous mark and leads to the next one.
    Bản đọc nối tiếp ký hiệu trước và dẫn tới ký hiệu sau."""
    parsed = [_mark(t) for t in texts]
    found = [p for p in parsed if p]
    # A reading without a mark may only be empty or stray punctuation ("]."), never words.
    # Bản đọc không có ký hiệu chỉ được rỗng hoặc dấu rác ("]."), không được chứa chữ.
    if len(parsed) < 2 or not found or len({(p[0], p[2]) for p in found}) != 1:
        return None
    if any(p is None and any(c.isalnum() for c in t) for p, t in zip(parsed, texts)):
        return None
    kind, closer = found[0][0], found[0][2]
    at = next((i for i, (o, _) in enumerate(marks) if o == owner), None)
    if at is None: return None
    same = lambda m: m and (m[0] == 'pending' or (m[0] == kind and m[2] == closer))
    before = next((m for _, m in reversed(marks[:at]) if same(m)), None)
    after = next((m for _, m in marks[at + 1:] if same(m)), None)
    if before is None: return None  # The first mark has nothing to follow. / Ký hiệu đầu tiên không có gì để nối.
    if len(before) != 3 or (after and len(after) != 3): return None
    want = before[1] + 1
    if after is not None and after[1] != want + 1: return None
    hits = [t for t, p in zip(texts, parsed) if p and p[1] == want]
    return _nfc(hits[0]) if len(hits) == 1 else None


def decide_hunks(focus, *, codes=(), marks=(), owner=None):
    """Mark each decidable hunk with auto={text, rule}. / Gắn auto={text, rule} cho vị trí tự quyết được."""
    hunks = focus.get('hunks') or []
    for i, hunk in enumerate(hunks):
        texts = [v.get('text', '') for v in hunk.get('variants', [])]
        if len(texts) < 2: continue
        # A list mark only counts at the start of the region. / Ký hiệu đầu dòng chỉ tính ở đầu vùng.
        leading = i == 0 and not (hunk.get('fixed_before') or '').strip()
        # A missing list marker must not fall through to the syllable rule.
        # Không dùng luật âm tiết thay cho bằng chứng về ký hiệu đầu dòng.
        list_mark = leading and any(_mark(t) for t in texts)
        for rule, pick in (('sequence', lambda: leading and sequence_pick(texts, owner, marks)),
                           ('document', lambda: document_pick(texts, codes)),
                           ('syllable', lambda: not list_mark and syllable_pick(texts))):
            text = pick()
            if text:
                hunk['auto'] = dict(text=next(v['text'] for v in hunk['variants'] if _nfc(v['text']) == text), rule=rule)
                break
    return focus


def resolve_card(card):
    """Whole-card decision when every hunk is decided by a rule or a trusted earlier choice.
    Quyết cả thẻ khi mọi vị trí đã được quy tắc hoặc lựa chọn tin cậy trước đây quyết.
    Returns dict(text, rules, memory) or None. / Trả dict(text, rules, memory) hoặc None."""
    from ..verified_lexicon import compose
    focus = card.get('focus') or {}
    hunks = focus.get('hunks') or []
    if card.get('choice') is not None or card.get('cells') or card.get('image_only') or len(card.get('options') or []) < 2:
        return None
    if not hunks or not focus.get('hunks_editable'):
        return None
    edits, rules, memory = [], set(), set()
    for hunk in hunks:
        hint = hunk.get('suggestion') or {}
        if hint.get('automatic'):
            edits.append(hint['text']); memory.update(hint.get('ids') or [])
        elif hunk.get('auto'):
            edits.append(hunk['auto']['text']); rules.add(hunk['auto']['rule'])
        else:
            return None
    text = compose(hunks, edits)
    return dict(text=text, rules=sorted(rules), memory=sorted(memory)) if text.strip() else None
