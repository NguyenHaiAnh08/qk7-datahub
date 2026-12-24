"""Find the words a mistyped or OCR-damaged query most likely meant, using only words the readable corpus holds.
Tìm chữ mà câu hỏi gõ sai hoặc bị OCR làm hỏng nhiều khả năng muốn nói, chỉ dùng chữ có trong phần kho được đọc.

The result only widens the SEARCH. It never confirms a figure, a date or a document number: digits are never swapped
for other digits, and every fact is still checked against the original question and the source text.
Kết quả chỉ mở rộng việc TÌM. Nó không xác nhận con số, ngày hay số hiệu: chữ số không bao giờ đổi thành chữ số khác,
và mọi dữ kiện vẫn được đối chiếu với câu hỏi gốc và chữ nguồn.
"""
import json
import math
import re
import sqlite3
import unicodedata
from dataclasses import dataclass, field

# Words too common to identify a passage. / Từ quá phổ biến để nhận ra đoạn.
STOP_TERMS = {"và", "của", "là", "gì", "nào", "được", "những", "các", "cho", "trong", "có", "bao", "nhiêu"}
STOP_FOLDED = {"va", "cua", "la", "gi", "nao", "đuoc", "duoc", "nhung", "cac", "cho", "trong", "co", "bao", "nhieu"}
# Words that ask rather than name; documents seldom hold them, which is not a typing error. / Từ để hỏi; tài liệu ít khi có và đó không phải lỗi gõ.
ASKING = set("ai may gio luc khung khi nhu the tom tat neu nhac liet ke sao ra đau dau nguoi noi ve do vao đen den tu voi hay thi ma"
             " xin hoi biet giup nay đo ay cung bang ten".split())
QUESTION = {"ai", "gi", "nao", "đau", "sao", "may", "nhieu"}
# Characters OCR and keyboards confuse, grouped by the digit they look like. / Ký tự OCR và bàn phím hay nhầm, gom theo chữ số trông giống.
LOOKALIKE = str.maketrans({"o": "0", "l": "1", "i": "1", "g": "6", "b": "8", "s": "5", "z": "2"})
# Letter pairs measured or documented as OCR confusions; a swap inside one costs less than any other. / Cặp chữ OCR hay nhầm; đổi trong cặp rẻ hơn đổi khác.
CONFUSED = {frozenset(pair) for pair in (
    "oc", "ec", "ao", "nm", "nu", "hb", "tf", "il", "lt", "ij", "vy", "uv", "dđ", "ea", "rn", "gq", "hk")}
CLUSTERS = (("rn", "m"), ("cl", "d"), ("li", "h"), ("ii", "u"), ("vv", "w"))
LETTERS = "abcdeghiklmnopqrstuvxyđ"
CHEAP, SPLIT, EDIT = .3, .4, 1.0
MAX_TERMS, MAX_REPAIRS, MAX_VARIANTS, MAX_GUESSES = 50, 8, 2, 12


# One table lookup per character; whole passages are folded while ranking. / Mỗi ký tự một lần tra bảng; khi xếp hạng phải bỏ dấu cả đoạn.
FOLDED = {code: "".join(ch for ch in unicodedata.normalize("NFD", chr(code)) if not unicodedata.combining(ch))
          for code in (*range(0xC0, 0x250), *range(0x300, 0x370), *range(0x1E00, 0x1F00))}


def fold(text):
    """Lower case without marks, exactly like the FTS tokenizer: "đ" stays. / Chữ thường bỏ dấu như tokenizer FTS: giữ "đ"."""
    return text.casefold().translate(FOLDED)


def skeleton(token):
    """Shape of a code after merging look-alike characters: "625G" and "6256" share one. / Dáng của mã sau khi gộp ký tự giống nhau."""
    return fold(token).translate(LOOKALIKE)


def unmarked(text):
    """Typed without any Vietnamese mark. / Gõ hoàn toàn không dấu."""
    return text.isascii()


def edits(token):
    """Every spelling one bounded edit away, with its cost. / Mọi cách viết cách một lần sửa, kèm chi phí."""
    found = {}

    def keep(value, cost):
        if len(value) > 1 and value != token:
            found[value] = min(cost, found.get(value, 9))

    if any(ch.isdigit() for ch in token):
        # A code changes only between look-alikes, so 6256 can never become 6258. / Mã chỉ đổi giữa ký tự giống nhau nên 6256 không thể thành 6258.
        for index, ch in enumerate(token):
            for other in "0123456789" + LETTERS + "sz":
                if other != ch and skeleton(other) == skeleton(ch) and not (other.isdigit() and ch.isdigit()):
                    keep(token[:index] + other + token[index + 1:], CHEAP)
        digits = skeleton(token)
        if digits.isdigit():
            keep(digits, CHEAP)
        return found
    for many, one in CLUSTERS:
        for a, b in ((many, one), (one, many)):
            at = token.find(a)
            if at >= 0:
                keep(token[:at] + b + token[at + len(a):], CHEAP)
    if len(skeleton(token)) > 2 and skeleton(token).isdigit():
        keep(skeleton(token), CHEAP)
    for index in range(len(token) + 1):
        left, right = token[:index], token[index:]
        if right:
            keep(left + right[1:], EDIT)
            for ch in LETTERS:
                keep(left + ch + right[1:], CHEAP if frozenset((ch, right[0])) in CONFUSED else EDIT)
            if len(right) > 1:
                keep(left + right[1] + right[0] + right[2:], EDIT)
        for ch in LETTERS:
            keep(left + ch + right, EDIT)
    return found


@dataclass
class Repair:
    """Search words per query word. / Chữ dùng để tìm cho từng chữ của câu hỏi."""
    tokens: list                                    # folded query words / các chữ của câu hỏi đã bỏ dấu
    variants: dict = field(default_factory=dict)    # position -> [(words, cost)] / vị trí -> [(chữ thay, chi phí)]
    unknown: list = field(default_factory=list)     # positions absent from the corpus / vị trí không có trong kho
    rarity: dict = field(default_factory=dict)      # position -> weight / vị trí -> trọng số độ hiếm
    lonely: list = field(default_factory=list)      # known words whose neighbours never occur beside them / chữ có trong kho nhưng không đi cùng chữ kề

    @property
    def weak(self):
        """Whether the exact words cannot be trusted to find the passage. / Khớp chính xác có đáng ngờ không."""
        return bool(self.unknown or self.lonely)

    @property
    def settled(self):
        """Every doubtful word got a spelling its neighbours confirm. / Mọi chữ đáng ngờ đều có cách viết hợp với chữ kề."""
        return all(i in self.variants for i in (*self.unknown, *self.lonely))

    def text(self):
        """The question with its best spellings, for searching only. / Câu hỏi theo cách viết hợp nhất, chỉ để tìm."""
        return " ".join(" ".join(self.variants[i][0][0]) if i in self.variants else token for i, token in enumerate(self.tokens))

    def phrases(self):
        """Proposed spellings alone and beside their neighbours. / Cách viết đề xuất, đứng riêng và cạnh chữ kề."""
        found = []
        for i, options in self.variants.items():
            for words, _ in options:
                found.append(" ".join(words))
                for j, left in ((i - 1, True), (i + 1, False)):
                    if 0 <= j < len(self.tokens) and self.tokens[j] not in STOP_FOLDED:
                        for side, _ in self.variants.get(j, [((self.tokens[j],), 0)])[:1]:
                            found.append(" ".join((*side, *words) if left else (*words, *side)))
        return list(dict.fromkeys(found))


class Corpus:
    """Word and phrase lookups limited to the readable versions. / Tra chữ và cụm chữ, giới hạn trong phiên bản được đọc."""

    def __init__(self, db, scope, table="search_fields", kept=None):
        """`kept` (a dict the caller owns) carries the word list between questions until the index changes.
        `kept` (dict do bên gọi giữ) mang danh sách chữ qua các câu hỏi cho tới khi chỉ mục đổi."""
        self.db, self.table, self.scope = db, table, json.dumps(list(scope))
        self.phrases, self.vocabulary, self.kept = {}, None, {} if kept is None else kept

    def words(self, candidates):
        """Candidates present in the index; None when the index cannot list its words. / Chữ có trong chỉ mục; None khi không liệt kê được."""
        if self.vocabulary is None:
            try:
                # Vietnamese syllables without marks are few, so reading the list once beats hundreds of lookups. / Âm tiết bỏ dấu không nhiều nên đọc một lần nhanh hơn hàng trăm lần tra.
                self.db.execute(f"CREATE VIRTUAL TABLE IF NOT EXISTS temp.{self.table}_words USING fts5vocab(main,{self.table},row)")
                state = self.db.execute("PRAGMA data_version").fetchone()[0], self.db.total_changes
                if self.kept.get("state") != state:
                    self.kept.update(words=dict(self.db.execute(f"SELECT term,doc FROM temp.{self.table}_words")), state=state)
                    stored = {vid for vid, in self.db.execute("SELECT DISTINCT version FROM chunks")}
                    self.kept["stored"] = stored
                self.vocabulary = self.kept["words"]
                self.kept["whole"] = self.scope if self.kept["stored"] <= set(json.loads(self.scope)) else None
            except sqlite3.OperationalError:
                return None
        return {word for word in candidates if word in self.vocabulary}

    def rarity(self, words):
        """Weight of a word: rare words identify a passage, common ones do not. / Trọng số của từ: từ hiếm nhận ra đoạn, từ phổ biến thì không."""
        most = max(self.vocabulary.values(), default=1) if self.vocabulary else 1
        return max(math.log(1 + most / self.vocabulary.get(word, 1)) for word in words) if self.vocabulary else 1.0

    def has(self, *words):
        """The words stand next to each other somewhere readable. / Các chữ đứng liền nhau ở đâu đó trong phần được đọc."""
        phrase = " ".join(words)
        if len(words) == 1 and self.vocabulary is not None and self.kept.get("whole") == self.scope:
            return phrase in self.vocabulary    # Every stored version is readable. / Mọi phiên bản trong kho đều được đọc.
        if phrase not in self.phrases:
            self.phrases[phrase] = self.db.execute(
                f"""SELECT 1 FROM {self.table} JOIN chunks c ON c.id={self.table}.rowid WHERE {self.table} MATCH ?
                    AND c.version IN (SELECT value FROM json_each(?)) LIMIT 1""", (f'"{phrase}"', self.scope)).fetchone() is not None
        return self.phrases[phrase]


def _supported(corpus, words, before, after):
    """How many neighbours confirm this spelling (0–2). / Số chữ kề xác nhận cách viết này (0–2)."""
    return (bool(before) and corpus.has(before, words[0])) + (bool(after) and corpus.has(words[-1], after))


def repair(question, corpus):
    """Look for better spellings of the words that match nothing or fit nowhere. / Tìm cách viết đúng cho chữ không khớp hoặc không hợp chỗ."""
    tokens = [fold(word) for word in re.findall(r"\w+", question)[:MAX_TERMS]]
    result = Repair(tokens)
    content = [i for i, token in enumerate(tokens) if token not in STOP_FOLDED and token not in ASKING]
    known = corpus.words(set(tokens))
    if known is None or not content:
        return result
    if unmarked(question):
        # "dat" typed for "đat" is the same word without its bar, not a typing error. / "dat" gõ thay "đat" là cùng chữ thiếu gạch, không phải lỗi gõ.
        barred = bar_variants(tokens, corpus)
        tokens[:] = ["đ" + token[1:] if token not in known and "đ" + token[1:] in barred else token for token in tokens]
        known |= barred
    result.unknown = [i for i in content if tokens[i] not in known or not corpus.has(tokens[i])]
    # An unknown neighbour says nothing about the word beside it. / Chữ kề là chữ lạ thì không nói lên điều gì.
    kept = set(content) - set(result.unknown)
    for i in content if result.unknown else ():
        beside = [j for j in (i - 1, i + 1) if j in kept]
        # A known word is doubtful only when every known word beside it never follows or precedes it. / Chữ có trong kho chỉ đáng ngờ khi mọi chữ kề đều chưa từng đi cùng.
        if i not in result.unknown and beside and len(tokens[i]) > 1 and not any(
                corpus.has(tokens[min(i, j)], tokens[max(i, j)]) for j in beside):
            result.lonely.append(i)
    if not result.weak:
        return result
    doubtful = sorted([*result.unknown, *result.lonely])[:MAX_REPAIRS]
    options = {i: edits(tokens[i]) for i in doubtful}
    present = corpus.words({word for found in options.values() for word in found}
                           | {part for i in doubtful for at in range(1, len(tokens[i])) for part in (tokens[i][:at], tokens[i][at:])}
                           | {tokens[i] + tokens[i + 1] for i in doubtful if i + 1 < len(tokens)}
                           | {tokens[i - 1] + tokens[i] for i in doubtful if i}) or set()
    # Documents rarely print question words, so "mào" must still be read as "nào". / Tài liệu hiếm khi in từ để hỏi, nên "mào" vẫn phải hiểu là "nào".
    asking = {word for i in result.unknown for word, cost in options.get(i, {}).items() if cost < EDIT and word in QUESTION}
    present |= asking
    fixed = {}
    for i in doubtful:
        token = tokens[i]
        before = fixed.get(i - 1, (tokens[i - 1],))[-1] if i else None
        after = tokens[i + 1] if i + 1 < len(tokens) else None
        ranked = []
        likely = sorted((cost, -corpus.vocabulary.get(word, 0), word) for word, cost in options[i].items() if word in present)
        for cost, _, word in likely[:MAX_GUESSES]:
            if i not in result.unknown and before and not corpus.has(before, word):
                continue    # A known word is replaced only when every neighbour agrees. / Chữ có trong kho chỉ được thay khi mọi chữ kề đều hợp.
            # Nothing in a document can confirm a question word, but the end of the question is its place. / Tài liệu không xác nhận được từ để hỏi, nhưng cuối câu chính là chỗ của nó.
            support = bool(before) + bool(after) if word in asking and after is None else _supported(corpus, (word,), before, after)
            ranked.append((cost - support * .6, cost, (word,), support))
            # Dearer spellings cannot beat enough cheap ones that every neighbour confirms. / Cách viết đắt hơn không thể vượt đủ số cách rẻ đã được mọi chữ kề xác nhận.
            if sum(entry[3] == bool(before) + bool(after) for entry in ranked) >= MAX_VARIANTS:
                break
        if not any(ch.isdigit() for ch in token):
            for at in range(1, len(token)):
                pair = token[:at], token[at:]
                # A joined pair is accepted only when the two words really occur together. / Chỉ tách khi hai chữ thật sự đi liền nhau trong kho.
                if min(map(len, pair)) > 1 and set(pair) <= present and corpus.has(*pair):
                    support = _supported(corpus, pair, before, after)
                    ranked.append((SPLIT - .6 - support * .6, SPLIT, pair, support))
            for joined, left, right in ((before and before + token, tokens[i - 2] if i > 1 else None, after),
                                        (after and token + after, before, tokens[i + 2] if i + 2 < len(tokens) else None)):
                if joined and joined in present and corpus.has(joined):
                    support = _supported(corpus, (joined,), left, right)
                    ranked.append((SPLIT - support * .6, SPLIT, (joined,), support))
        if i in result.unknown:
            # Without a neighbour to confirm it, a guess for an unknown word is kept only when the edit is cheap.
            # Không có chữ kề xác nhận thì chỉ giữ phỏng đoán cho chữ lạ khi lần sửa rẻ.
            ranked = [entry for entry in ranked if entry[3] or (entry[1] < EDIT and (entry[2][0] in asking or corpus.has(*entry[2])))]
        else:
            # A word the corpus knows is replaced only when every neighbour prefers the other spelling; odd pairs are normal in a well-typed question.
            # Chữ có trong kho chỉ bị thay khi mọi chữ kề đều hợp với cách viết kia; cặp lạ là bình thường trong câu gõ đúng.
            ranked = [entry for entry in ranked if entry[3] >= (2 if before and after else 1) and entry[1] < EDIT + (before is not None and after is not None)]
        ranked.sort(key=lambda entry: (entry[0], entry[2]))
        if ranked:
            result.variants[i] = [(words, cost) for _, cost, words, _ in ranked[:MAX_VARIANTS]]
            fixed[i] = ranked[0][2]
    result.lonely = [i for i in result.lonely if i in result.variants]
    result.rarity = {i: corpus.rarity([word for words, _ in result.variants.get(i, [((tokens[i],), 0)]) for word in words]) for i in content}
    return result


def closeness(result, text):
    """Share of the question found in a passage: whole words, their cheaper spellings, and neighbours kept together (0–1).
    Phần câu hỏi có trong đoạn: đúng chữ, cách viết gần, và các chữ kề đi liền nhau (0–1)."""
    words = re.findall(r"\w+", fold(text))
    held, line = set(words), f" {' '.join(words)} "
    total = got = 0.0
    last = None   # words matched for the previous position / chữ đã khớp ở vị trí trước
    for index, token in enumerate(result.tokens):
        weight = result.rarity.get(index, 0)
        if not weight or len(token) < 2 and index not in result.variants:
            last = None
            continue
        best, matched = 0.0, None
        for option, cost in [((token,), 0.0), *result.variants.get(index, ())]:
            value = 1 - cost / 2
            if value > best and held.issuperset(option) and (len(option) == 1 or f" {' '.join(option)} " in line):
                best, matched = value, option
        total += 2 * weight
        got += best * weight
        if matched and last and f" {last[-1]} {matched[0]} " in line:
            got += best * weight
        last = matched
    return got / total if total else 0.0


def bar_variants(tokens, corpus):
    """"đ" for the "d" of an unmarked question, when the corpus has that word ("dat" → "đat"); no edit involved.
    Đổi "d" thành "đ" cho câu gõ không dấu khi kho có chữ đó; đây là quy về cùng chữ, không phải sửa lỗi."""
    wanted = {"đ" + token[1:] for token in tokens if token[:1] == "d" and len(token) > 1}
    return (corpus.words(wanted) or set()) if wanted else set()
