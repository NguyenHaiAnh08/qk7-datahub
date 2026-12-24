"""Choose a source reading by agreement between OCR engines, never by writing new text.
Chọn bản đọc nguồn theo sự đồng thuận giữa các bộ OCR; không bao giờ tạo chữ mới.

Rules, tried in order / Các quy tắc, theo thứ tự:
  vote_majority  A1: most full readings are identical / đa số bản đọc trọn vẹn giống hệt nhau.
  vote_chars     A2: the per-character majority equals one existing reading / đa số theo từng ký tự trùng một bản đọc có sẵn.
  vote_lexicon   A3: readings differ only in tone marks; the one whose words occur in verified text wins
                 / chỉ lệch dấu thanh; chọn bản có từ xuất hiện trong văn bản đã xác minh.
Readings that dispute a number, code, negation or name always go to a person, and no rule picks by score.
Bản đọc khác nhau về số, mã, phủ định hoặc tên luôn để người duyệt, và không quy tắc nào chọn theo điểm.
"""
from collections import Counter
from difflib import SequenceMatcher
import re
import unicodedata

from .reading_quality import agree_on_critical

AUDIT_ENGINES = {'ocr2docx-gap', 'ocr2docx-unresolved', 'table-grid', 'table-retry-audit'}
# Characters no Vietnamese administrative text uses; they mark OCR debris. / Ký tự văn bản hành chính không dùng; dấu hiệu rác OCR.
DEBRIS = re.compile(r"[^\w\s.,;:!?()\[\]/%\"'“”‘’&|+–\-°]|[_¡¿]")
WORD = re.compile(r"[^\W\d_]+")


def normal(text):
    """NFC, single spaces. / Chuẩn NFC, một khoảng trắng."""
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", text or "")).strip()


def _edge(text):
    """Without a leading list mark or trailing punctuation. / Bỏ dấu đầu dòng và dấu câu cuối."""
    return re.sub(r"^[\s\-–•+]+|[\s.;:,]+$", "", text)


def _fold(text):
    """No tone marks, lower case. / Bỏ dấu, chữ thường."""
    text = unicodedata.normalize("NFD", text.casefold().replace("đ", "d"))
    return "".join(ch for ch in text if unicodedata.category(ch) != "Mn")


def _reader(reading):
    """Re-readings of one crop by one engine count as a single voice. / Các lượt cùng một engine đọc lại một ảnh cắt chỉ tính là một tiếng nói."""
    engine = reading.get('engine') or ''
    return 'retry' if engine.startswith('retry:region:') else engine


def full_readings(review):
    """Whole-line readings: audit fragments and partial lines (under 60% of the longest) are left out.
    Bản đọc trọn dòng: bỏ mảnh kiểm tra và dòng cụt (ngắn hơn 60% bản dài nhất)."""
    found = [r for r in review.get('readings', [])
             if r.get('engine') not in AUDIT_ENGINES and normal(r.get('text'))]
    longest = max((len(normal(r['text']).replace(' ', '')) for r in found), default=0)
    return [r for r in found if len(normal(r['text']).replace(' ', '')) >= .6 * longest]


def _pick(readings, text):
    """The best-scored reading with this exact text. / Bản đọc điểm cao nhất có đúng nội dung này."""
    return max((r for r in readings if normal(r['text']) == text), key=lambda r: r.get('score', 0))


def vote_majority(readings):
    """A1: at least three identical readings, or two that are more than half. / Ít nhất 3 bản giống hệt, hoặc 2 bản quá nửa."""
    # The same engine and treatment twice is one vote. / Cùng engine và cách xử lý đọc hai lần chỉ là một phiếu.
    counts = Counter(text for text, _ in {(normal(r['text']), r.get('engine')) for r in readings}).most_common(2)
    text, votes = counts[0]
    runner = counts[1][1] if len(counts) > 1 else 0
    if votes > runner and (votes >= 3 or (votes >= 2 and votes > len(readings) / 2)):
        return _pick(readings, text)
    return None


def vote_chars(readings):
    """A2: align every reading to the medoid and vote per character; accept only when the result is an
    existing reading. / Căn từng bản theo bản trung tâm, bỏ phiếu từng ký tự; chỉ nhận khi kết quả trùng một bản có sẵn."""
    texts = [normal(r['text']) for r in readings]
    if len(texts) < 3:
        return None
    medoid = max(texts, key=lambda t: sum(SequenceMatcher(None, t, o, autojunk=False).ratio() for o in texts))
    votes = [Counter() for _ in medoid]
    for text in texts:
        for tag, i1, i2, j1, j2 in SequenceMatcher(None, medoid, text, autojunk=False).get_opcodes():
            if tag == 'equal' or (tag == 'replace' and i2 - i1 == j2 - j1):
                for k in range(i2 - i1):
                    votes[i1 + k][text[j1 + k]] += 1
    consensus = "".join(v.most_common(1)[0][0] if v and v.most_common(1)[0][1] > len(texts) / 2 else ch
                        for ch, v in zip(medoid, votes))
    if consensus in texts and all(v.most_common(1)[0][1] > len(texts) / 2 for v in votes if v):
        return _pick(readings, consensus)
    return None


def vote_lexicon(readings, lexicon):
    """A3: readings equal once tone marks are removed; the reading whose words are most found in verified text,
    with a unique best. / Chỉ lệch dấu thanh; chọn bản có nhiều từ nằm trong văn bản đã xác minh nhất, phải duy nhất."""
    if not lexicon or len({_fold(_edge(normal(r['text']))) for r in readings}) != 1:
        return None
    scores = {}
    for r in readings:
        text = normal(r['text'])
        words = WORD.findall(text.casefold())
        scores[_edge(text)] = sum(1 for w in words if w in lexicon) - sum(1 for w in words if w not in lexicon)
    ranked = sorted(scores.items(), key=lambda item: -item[1])
    if len(ranked) > 1 and ranked[0][1] == ranked[1][1]:
        return None
    best = ranked[0][0]
    # Keep the list mark most readings show. / Giữ dấu đầu dòng theo đa số.
    forms = Counter(normal(r['text']) for r in readings if _edge(normal(r['text'])) == best)
    return _pick(readings, forms.most_common(1)[0][0])


# Letters read for digits next to digits ("l6", "0J"): OCR confusion. / Chữ đọc nhầm thành số cạnh số.
CONFUSED = re.compile(r"(?<![^\W\d_])[lI|]\d|\d[lIJO](?![^\W\d_])")


def _quality(text, lexicon):
    """(clean, support): no debris, then how well verified text backs its words and neighbour pairs.
    (sạch, mức ủng hộ): không rác, rồi mức văn bản đã xác minh ủng hộ các từ và cặp từ kề."""
    tokens = _tokens(text)
    backed = sum(_support(tokens, i, lexicon) for i in range(len(tokens))) if lexicon else 0
    return (not (DEBRIS.search(text) or CONFUSED.search(text)), backed)


def _tokens(text):
    """Lower-case word tokens. / Các từ chữ thường."""
    return re.findall(r"\w+", text.casefold())


def _support(tokens, i, lexicon):
    """How well verified text backs token i: 2 per known neighbour pair, 1 if the word is known.
    Mức văn bản đã xác minh ủng hộ từ thứ i: 2 cho mỗi cặp từ kề đã gặp, 1 nếu từ đã gặp."""
    word = tokens[i]
    pairs = sum((a, b) in lexicon for a, b in ((tokens[i - 1] if i else None, word),
                                              (word, tokens[i + 1] if i + 1 < len(tokens) else None)))
    return 2 * pairs + (word in lexicon)


def supported(best, others, lexicon, votes=None):
    """Every word where another reading differs is backed by verified text more than the other word;
    on a tie, more readings (at least two) must back it. / Mọi từ khác với bản khác được văn bản đã xác minh
    ủng hộ hơn từ kia; nếu hòa, phải có nhiều bản đọc hơn (ít nhất hai) ủng hộ."""
    votes = votes or {}
    mine = _tokens(best)
    for other in others:
        outvoted = votes.get(best, 1) >= 2 and votes.get(best, 1) > votes.get(other, 1)
        theirs = _tokens(other)
        for tag, i1, i2, j1, j2 in SequenceMatcher(None, mine, theirs, autojunk=False).get_opcodes():
            if tag == 'equal':
                continue
            if tag != 'replace' or i2 - i1 != j2 - j1:
                return False
            for k in range(i2 - i1):
                ours, other_side = _support(mine, i1 + k, lexicon), _support(theirs, j1 + k, lexicon)
                # The chosen word itself must be attested: in a known pair, or known and backed by more readings.
                # Từ được chọn phải có thật: nằm trong cặp từ đã gặp, hoặc là từ đã biết và được nhiều bản đọc hơn.
                if ours < other_side or (ours == other_side and not outvoted) or not (ours >= 2 or (ours >= 1 and outvoted)):
                    return False
    return True


def vote_choice(review, lexicon=None):
    """(reading, rule) by the first rule that decides, or (None, None).
    Engines share errors (three Tesseract passes), so a vote never beats a cleaner reading whose words are
    found in verified text: candidates rank by (clean, lexicon score, votes) and the best must be unique.
    Các bộ đọc hay sai giống nhau (ba lượt Tesseract), nên phiếu không thắng được bản sạch hơn có từ nằm trong
    văn bản đã xác minh: xếp theo (sạch, điểm từ điển, số phiếu) và bản tốt nhất phải duy nhất."""
    readings = full_readings(review)
    if len(readings) < 2 or not agree_on_critical([normal(r['text']) for r in readings]):
        return None, None
    # Two re-readings of one crop repeated "KHOÁN" for a printed "KHOẢN". / Hai lượt đọc lại một ảnh cắt cùng ra "KHOÁN" trong khi bản in là "KHOẢN".
    votes = Counter(text for text, _ in {(normal(r['text']), _reader(r)) for r in readings})
    ranked = sorted(votes, key=lambda t: (_quality(t, lexicon), votes[t]), reverse=True)
    best = ranked[0]
    key = (_quality(best, lexicon), votes[best])
    if len(ranked) > 1 and key == (_quality(ranked[1], lexicon), votes[ranked[1]]):
        return None, None
    clean = key[0][0] and supported(best, [t for t in votes if t != best], lexicon or set(), votes)
    if clean and vote_majority(readings) is not None and normal(vote_majority(readings)['text']) == best:
        return _pick(readings, best), 'vote_majority'
    # Tone marks or list marks only: the cleaner, better-known form wins. / Chỉ lệch dấu: bản sạch, quen thuộc hơn thắng.
    if clean and len({_fold(_edge(t)) for t in votes}) == 1 and (key[0][1] > _quality(ranked[1], lexicon)[1] or key[1] > votes[ranked[1]]):
        return _pick(readings, best), 'vote_lexicon'
    chars = vote_chars(readings)
    if clean and chars is not None and normal(chars['text']) == best:
        return chars, 'vote_chars'
    return None, None


def word_counts(texts):
    """How often each lower-case word and neighbour pair occurs in verified text, for the support checks.
    Số lần gặp mỗi từ (chữ thường) và cặp từ kề trong văn bản đã xác minh, dùng để kiểm tra mức ủng hộ."""
    known = Counter()
    for text in texts:
        tokens = _tokens(text or "")
        known.update(tokens)
        known.update(zip(tokens, tokens[1:]))
    return known
