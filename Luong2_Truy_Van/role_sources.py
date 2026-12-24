"""Each person–object pair a "who does what" answer states must stand together in one cited source.
Mỗi cặp người–đối tượng mà câu trả lời "ai làm gì" nêu phải cùng nằm trong một nguồn được dẫn.

A sentence citing row A for a name and row B for a topic can pass every per-source check and still join the person of
one row to the task of another (Q046). Here each pair is checked against the cited source that holds the object best:
the person's whole name, in order and with its diacritics, must be written there or in the text of a cell that source
shares: a merged cell it carries from ingestion, or a linked cell whose text the link itself carries (same version, page
and table). A link with an id alone lends nothing, and the owner row's other text never proves a name. When the source
itself says who holds the asked role for the object, it must be this person, and a person it denies the role never
counts. The whole sentence need not sit in one source, only each pair.
Câu dẫn hàng A cho tên người và hàng B cho chủ đề có thể qua mọi bước đối chiếu từng nguồn mà vẫn ghép người của hàng
này với nhiệm vụ của hàng khác (Q046). Ở đây từng cặp được đối chiếu với nguồn được dẫn khớp đối tượng nhất: nguyên tên
người, đúng thứ tự và dấu, phải được ghi ở đó hoặc trong chữ của ô mà nguồn đó dùng chung: ô gộp hàng mang từ lúc nạp,
hoặc ô liên kết mà chính liên kết mang chữ (cùng phiên bản, trang, bảng). Liên kết chỉ có mã không cho mượn gì,
và phần chữ khác của hàng chủ không bao giờ chứng minh tên. Khi chính nguồn nói ai giữ vai trò được hỏi với đối tượng thì phải là
người này, và người bị nguồn chối vai trò không được tính. Không đòi cả câu nằm trong một nguồn, chỉ từng cặp.
"""
import json
import re
import unicodedata

from query_helpers import SOURCE_CODE, document_words
from role_binding import NEGATION, _mentions, _verbs, role_asks

# Sentence breaks; commas and table bars do not break, a topic or a row may hold them.
# Chỗ ngắt câu; dấu phẩy và vạch cột không ngắt, vì chủ đề hay một hàng bảng có thể chứa chúng.
BREAK = re.compile(r"[.;!?\n]+")
# A role word inside a quoted title ("Kết luận về …") is part of the title, not a role.
# Từ vai trò nằm trong tên được trích dẫn ("Kết luận về …") thuộc tên đó, không phải vai trò.
QUOTED = re.compile(r"“[^”]*”|\"[^\"]*\"")
WORD = re.compile(r"[^\W\d_]+")
# Words that end a name read without capitals (diacritic-free). / Chữ kết thúc một tên đọc không dựa vào chữ hoa.
NAME_STOP = {"la", "da", "duoc", "va", "cung", "se", "dang", "voi", "tai", "trong", "cua", "do", "thi", "nguoi", "co",
             "boi", "vi", "ve", "cac", "nhung", "hai", "ba", "deu"}
NAME_SIZE = 4   # Most words read as one name without capitals. / Số chữ tối đa đọc thành một tên khi không có chữ hoa.


def _exact(text):
    """Words with their diacritics, case folded: "Túc" and "Tục" stay apart. / Chữ giữ dấu, bỏ hoa thường."""
    return [word.casefold() for word in WORD.findall(unicodedata.normalize("NFC", text))]


def _marked(text):
    """(exact words, which are capitalised) of a source text. / (chữ giữ dấu, chữ nào viết hoa) của một chữ nguồn."""
    words = WORD.findall(unicodedata.normalize("NFC", text))
    return [word.casefold() for word in words], [word[:1].isupper() for word in words]


def _has(phrase, words):
    """Whether the words hold the phrase whole and in order. / Các chữ có chứa nguyên cụm, đúng thứ tự không."""
    return any(tuple(words[index:index + len(phrase)]) == phrase for index in range(len(words) - len(phrase) + 1))


def _pairs(text, roles, title=lambda index, words: False, loose=False):
    """(name runs, object text, kind) for each role verb of each sentence; kind is "asked", "denied", "other" or, for a
    sentence with no role verb, "plain" with all its names. A run is a tuple of capitalised words; a lone capital
    opening the sentence is grammar, not a name. Names before a verb are its subject; names after the last verb count
    only when no verb has a name before it. A verb with no name takes the nearest named verb before it, else after it
    ("X do A trình bày"). / (cụm tên, đoạn đối tượng, loại) cho mỗi động từ vai trò của từng câu; loại là "asked",
    "denied", "other" hoặc, với câu không có động từ vai trò, "plain" kèm mọi tên. Cụm là bộ chữ viết hoa liền nhau; một
    chữ hoa đứng riêng đầu câu là ngữ pháp, không phải tên. Tên trước động từ là chủ ngữ của nó; tên sau động từ cuối
    chỉ được tính khi không động từ nào có tên đứng trước. Động từ không có tên lấy tên của động từ có tên gần nhất phía
    trước, nếu không có thì phía sau ("X do A trình bày").
    `loose` (an answer, not a source) also reads names without capitals: after "đồng chí", and after "và" or a comma
    following a name. / `loose` (câu trả lời, không phải nguồn) đọc cả tên không viết hoa: sau "đồng chí", và sau "và"
    hay dấu phẩy nối tiếp một tên."""
    verbs = [verb.split() for verb in _verbs(roles).split("|")]
    out = []
    for sentence in BREAK.split(unicodedata.normalize("NFC", text)):
        quoted = [found.span() for found in QUOTED.finditer(sentence)]
        found = list(WORD.finditer(sentence))
        words = [document_words(one[0]) for one in found]
        hits, index = [], 0
        while index < len(words):
            verb = next((verb for verb in verbs if words[index:index + len(verb)] == verb), None)
            if verb and not any(start <= found[index].start() < end for start, end in quoted):
                hits.append((index, index + len(verb), " ".join(verb)))
                index += len(verb)
            else:
                index += 1
        used = {index for start, end, _ in hits for index in range(start, end)}
        caps = {index for index, one in enumerate(found)
                if one[0][:1].isupper() and index not in used and not title(index, words)}
        # Only a space joins two capitals into one name; a comma or a bar ends it ("Túc, Phó Thủ tướng").
        # Chỉ khoảng trắng nối hai chữ hoa thành một tên; dấu phẩy hay vạch cột kết thúc tên.
        gap = lambda index: sentence[found[index - 1].end():found[index].start()].strip()
        apart = lambda index: bool(gap(index))
        if loose:
            caps |= _unwritten(words, used, gap, caps)
        runs = [run for run in _runs(sorted(caps), apart) if run != [0]]
        # A run keeps the words written after it, up to the next mark, so a name in mixed case ("Phạm gia tục") is
        # read whole. / Cụm giữ các chữ viết sau nó tới dấu câu kế tiếp, để tên viết lẫn hoa thường được đọc trọn.
        tail = lambda last: tuple(found[index][0].casefold() for index in range(last + 1, min(last + 5, len(found)))
                                  if all(not apart(one) for one in range(last + 1, index + 1)))
        name = lambda run: (tuple(found[index][0].casefold() for index in run), tail(run[-1]))
        if not hits:
            if words:
                out.append(([name(run) for run in runs], " ".join(words), "plain"))
            continue
        held = {k: [] for k in range(len(hits))}
        after = []
        for run in runs:
            k = next((k for k, (start, _, _) in enumerate(hits) if start > run[0]), None)
            (held[k] if k is not None else after).append(run)
        if not any(held.values()):
            held[len(hits) - 1] = after
        for k, (start, _, verb) in enumerate(hits):
            subject = [run[0] for run in held.get(k + 1, ())]
            end = min(subject) if subject else hits[k + 1][0] if k + 1 < len(hits) else len(words)
            near = next((held[j] for j in [*range(k, -1, -1), *range(k + 1, len(hits))] if held[j]), [])
            kind = "other" if verb not in roles else "denied" if NEGATION.search(" ".join(words[:start])) else "asked"
            out.append(([name(run) for run in near], " ".join(words[0 if k == 0 else start:end]), kind))
    return out


def _unwritten(words, used, gap, caps):
    """Indexes of names an answer writes without capitals: the words after "đồng chí", and after "và" or a comma that
    follows a name (a second person, a title), up to a role verb, a function word or a mark.
    Chỉ số các tên câu trả lời viết không hoa: các chữ sau "đồng chí", và sau "và" hay dấu phẩy nối tiếp một tên (người
    thứ hai, chức danh), tới động từ vai trò, hư từ hay dấu câu."""
    def grab(start):
        got = []
        for index in range(start, min(start + NAME_SIZE, len(words))):
            if index in used or words[index] in NAME_STOP or index > start and gap(index):
                break
            got.append(index)
        return got

    named = set(caps)
    for index in range(2, len(words)):
        if words[index - 2:index] == ["dong", "chi"] and not gap(index) and not gap(index - 1):
            named.update(grab(index))
    grown = True
    while grown:
        grown = False
        for run in _runs(sorted(named), lambda index: bool(gap(index))):
            start = run[-1] + 1
            if start < len(words) and words[start] == "va" and not gap(start):
                start += 1
            elif not (start < len(words) and gap(start) == ","):
                continue
            if words[start:start + 2] == ["dong", "chi"]:
                start += 2
            new = set(grab(start)) - named if start < len(words) else set()
            if new:
                named |= new
                grown = True
    return named


def _misspelt(text, texts):
    """Whether the answer writes a name of a cited source with other diacritics ("phạm gia tục" for "Phạm Gia Túc"),
    in any case. / Câu trả lời có viết tên của một nguồn được dẫn với dấu khác không, bất kể hoa thường."""
    known = {}
    for words, capital in texts:
        for start in range(len(words)):
            for size in range(2, NAME_SIZE + 1):
                if all(capital[start:start + size]) and start + size <= len(words):
                    exact = tuple(words[start:start + size])
                    known.setdefault(tuple(map(document_words, exact)), set()).add(exact)
    said = _exact(text)
    return any(tuple(said[start:start + size]) not in known.get(tuple(map(document_words, said[start:start + size])),
                                                                  {tuple(said[start:start + size])})
               for size in range(2, NAME_SIZE + 1) for start in range(len(said) - size + 1))


def _runs(indexes, apart):
    """Consecutive indexes grouped unless `apart` splits them. / Gom các chỉ số liền nhau trừ khi `apart` tách chúng."""
    runs = []
    for index in indexes:
        if runs and runs[-1][-1] == index - 1 and not apart(index):
            runs[-1].append(index)
        else:
            runs.append([index])
    return runs


def _person(runs, asked):
    """Every name a subject gives, each person of a list and each title, leaving runs the question itself writes (a
    topic such as "Hồ Chí Minh"). / Mọi tên chủ ngữ nêu, từng người trong danh sách và từng chức danh, bỏ cụm mà chính
    câu hỏi đã viết (chủ đề như "Hồ Chí Minh")."""
    return [(run, tail) for run, tail in runs if not _has(run, asked)]


def _found(run, tail, marked):
    """Whether a source writes the name: the run whole, and where the source's name runs on in capitals, the words the
    claim writes next must be those words, diacritics included, when they are the same words without them; so
    "Phạm gia tục" is not "Phạm Gia Túc", while "Phạm Gia Túc trình bày" is. / Nguồn có ghi tên không: nguyên cụm, và
    khi tên trong nguồn còn tiếp bằng chữ hoa, các chữ ý viết tiếp phải đúng các chữ đó kể cả dấu nếu bỏ dấu thì trùng;
    nên "Phạm gia tục" không phải "Phạm Gia Túc", còn "Phạm Gia Túc trình bày" thì đúng."""
    words, capital = marked
    for start in range(len(words) - len(run) + 1):
        if tuple(words[start:start + len(run)]) != run:
            continue
        same = []
        for said, at in zip(tail, range(start + len(run), len(words))):
            if not capital[at]:
                break
            same.append((said, words[at]))
        cut = next((index for index, (said, own) in enumerate(same) if document_words(said) != document_words(own)),
                   len(same))
        if all(said == own for said, own in same[:cut]):
            return True
    return False


def _evidence(row):
    """The row's ingestion record, {} when absent or broken. / Bản ghi lúc nạp của hàng, {} khi thiếu hoặc hỏng."""
    evidence = row.get("evidence")
    try:
        evidence = json.loads(evidence) if isinstance(evidence, str) else evidence
    except ValueError:
        return {}
    return evidence if isinstance(evidence, dict) else {}


def _inherited(row):
    """Text of the merged cells the row itself carries from ingestion. / Chữ của các ô gộp mà chính hàng mang từ lúc nạp."""
    cells = _evidence(row).get("inherited_cells")
    return [cell["text"] for cell in cells or () if isinstance(cell, dict) and isinstance(cell.get("text"), str)]


def _same_table(row, owner):
    """Same version and page, and the same table when both rows record one. / Cùng phiên bản, trang, và cùng bảng khi
    cả hai hàng có ghi bảng."""
    tables = {_evidence(one).get("table_id") for one in (row, owner)} - {None, ""}
    return (owner["version"], owner["page"]) == (row["version"], row["page"]) and len(tables) <= 1


def _source(cid, rows, cells, roles):
    """(texts, object text, pairs) of a cited row; texts are its own and those of the cells it shares, only the linked
    cell's own text and only from an owner of the same version, page and table. / (các chữ, chữ đối tượng, các cặp) của hàng
    được dẫn; các chữ gồm chữ của chính hàng và của các ô nó dùng chung, chỉ chữ của chính ô liên kết và chỉ từ hàng chủ
    cùng phiên bản, trang và bảng."""
    row = rows[cid]
    linked = [text for owner, texts in (cells.get(cid) or {}).items() if owner in rows
              and _same_table(row, rows[owner]) for text in texts]
    texts = [_marked(text) for text in [row["raw"], *_inherited(row), *linked]]
    return texts, document_words(row["raw"]), _pairs(row["raw"], roles)


def _proves(person, terms, source):
    """Whether one source puts the person with the object. / Một nguồn có đặt người cùng đối tượng không."""
    texts, text, pairs = source
    if not all(any(_found(run, tail, marked) for marked in texts) for run, tail in person) or not _mentions(terms, text):
        return False
    # A source name is read with the words written after it, so a title the answer writes in one piece across a
    # lower-case word ("Tổng Bí thư Ban Chấp hành") still matches. / Tên trong nguồn được đọc kèm các chữ viết sau nó,
    # để chức danh câu trả lời viết liền qua một chữ thường vẫn khớp.
    named = lambda held: all(any(_has(run, [*one, *after]) for one, after in held) for run, _ in person)
    about = [(held, kind) for held, said, kind in pairs if _mentions(terms, said)]
    if any(kind == "denied" and named(held) for held, kind in about):
        return False
    stated = [held for held, kind in about if kind == "asked" and held]
    return not stated or any(named(held) for held in stated)


def paired(question, claim, rows, cells):
    """Whether every person the claim ties to an asked object stands with that object in one of its cited sources.
    `cells` is {row id: {owner id: [shared cell texts]}}.
    Mọi người mà ý gắn với một đối tượng được hỏi có đứng cùng đối tượng đó trong một nguồn được dẫn không.
    `cells` là {mã hàng: {mã hàng chủ: [chữ ô dùng chung]}}."""
    asks = role_asks(question)
    if not claim or not asks:
        return True
    roles, objects = asks
    asked = _exact(question)
    ids = [cid for cid in claim[2] if cid in rows]

    def title(index, words):
        # The title "đồng chí" names nobody. / Danh xưng "đồng chí" không phải tên người.
        return words[index:index + 2] == ["dong", "chi"] or words[index - 1:index + 1] == ["dong", "chi"]

    sources = [_source(cid, rows, cells or {}, roles) for cid in ids]
    text = SOURCE_CODE.sub("", claim[0])
    if _misspelt(text, [marked for texts, _, _ in sources for marked in texts]):
        return False
    for runs, about, _ in _pairs(text, roles, title, loose=True):
        person = _person(runs, asked)
        # A piece of the claim speaks of the objects it fits best; a shared head noun ("chuyên đề") fits all loosely.
        # Một đoạn của ý nói về các đối tượng khớp nó nhất; danh từ đầu dùng chung ("chuyên đề") khớp lỏng với tất cả.
        fits = [_fit(terms, about) for terms, _ in objects]
        for (terms, _), fit in zip(objects, fits):
            if not person or fit < max(fits) or not _mentions(terms, about):
                continue
            # The object's source is the cited one naming most of its words; a looser match elsewhere ("đổi mới" for
            # "môi trường") is another row. / Nguồn của đối tượng là nguồn được dẫn nêu nhiều chữ của nó nhất; nơi khớp
            # lỏng hơn ("đổi mới" cho "môi trường") là hàng khác.
            scores = [_fit(terms, text) for _, text, _ in sources]
            if not any(score == max(scores) and _proves(person, terms, source)
                       for score, source in zip(scores, sources)):
                return False
    return True


def _fit(terms, text):
    """Share of an object's words a text holds. / Tỷ lệ chữ của đối tượng có trong một đoạn."""
    return len(terms & set(text.split())) / len(terms)
