"""Tie each asked object of a "who does what" question to a person in the asked role.
Gắn từng đối tượng được hỏi trong câu "ai làm gì" với một người đúng vai trò được hỏi.

"Ai trình bày hai chuyên đề A và B?" asks twice: someone presenting A, someone presenting B. A sentence naming a
person who directs B ("Tô Lâm chỉ đạo … B") is true and still no answer for B. Only the wording of the answer and the
question is read here; whether the sentence is true stays with the source checks.
"Ai trình bày hai chuyên đề A và B?" hỏi hai lần: ai trình bày A, ai trình bày B. Câu nêu người chỉ đạo B
("Tô Lâm chỉ đạo … B") có thể đúng mà vẫn không trả lời cho B. Ở đây chỉ đọc lời câu trả lời và câu hỏi; câu có đúng
hay không vẫn do bước đối chiếu nguồn quyết định.
"""
import re

from ask_split import ASK
from query_helpers import content_terms, document_words

# Roles a "who" question asks for, grouped by meaning (diacritic-free). / Vai trò câu hỏi "ai" hỏi, nhóm theo nghĩa.
ROLES = (("trinh bay", "bao cao", "thuyet trinh"), ("phat bieu",), ("chu tri", "dieu hanh"), ("chi dao",),
         ("ket luan",), ("ky",), ("phu trach",), ("truyen dat", "quan triet"), ("ban hanh",))
VERB = "|".join(verb for group in ROLES for verb in group)
# A role outside the list is read as the word after "ai" ("dẫn", "đọc", "điều"); "ai là", "ai có" ask who someone is
# or holds, not a role. / Vai trò ngoài danh sách là chữ ngay sau "ai" ("dẫn", "đọc", "điều"); "ai là", "ai có" hỏi
# danh tính hay quyền, không phải vai trò.
OTHER = r"(?!(?:la|co|va|cung|thi|o|tai|duoc|bi|da|se|dang|phai|can)\b)[^\W\d_]+"
# Tense and voice words before the role are no role ("được giao chủ trì" asks "chủ trì").
# Từ chỉ thì, thể trước vai trò không phải vai trò ("được giao chủ trì" hỏi "chủ trì").
AUX = r"(?:(?:da|se|dang|cung|bi|phai|can|la nguoi|duoc(?:\s+(?:giao|phan cong|cu|moi|chi dinh))?)\s+)*"
ASKED = re.compile(rf"\b(?:ai|nguoi nao)\s+{AUX}({VERB}|{OTHER})\s+(.+)$")
ASKED_AFTER = re.compile(rf"^(.+?)\s+(?:do|duoc|vi|boi)\s+ai\s+{AUX}({VERB}|{OTHER})\b")
KNOWN = {verb for group in ROLES for verb in group}
# "AI" in capitals is the acronym unless the whole question is in capitals; so is a lower-case "ai" right after a word
# that names a technology use ("ứng dụng ai"). The acronym is masked with a word of the same count.
# "AI" viết hoa là chữ viết tắt trừ khi cả câu viết hoa; "ai" thường ngay sau từ chỉ việc dùng công nghệ ("ứng dụng ai")
# cũng vậy. Chữ viết tắt được che bằng một từ để giữ nguyên số từ.
ACRONYM = re.compile(r"\bAI\b")
TECH = re.compile(r"\b(?:ung dung|cong nghe|he thong|mo hinh|cong cu|nen tang|giai phap|tich hop|su dung|ap dung"
                  r"|dung|nho|bang|cua|voi) ai\b")
# A manner ask on the same object means "ai" is the subject of a how-question, not "who".
# Hỏi cách thức trên cùng đối tượng nghĩa là "ai" là chủ ngữ câu hỏi "thế nào", không phải "ai".
MANNER = re.compile(r"\b(?:ra sao|the nao|bang cach nao)\b")


def _fold(text):
    """Diacritic-free words with the acronym "AI" masked. / Chữ bỏ dấu, che chữ viết tắt "AI"."""
    folded = document_words(text if text.isupper() else ACRONYM.sub("AIQ", text))
    return TECH.sub(lambda found: found[0][:-2] + "aiq", folded)
# A count or plural before the objects: "hai chuyên đề", "các báo cáo", "3 văn bản". / Số lượng hay số nhiều trước đối tượng.
PLURAL = re.compile(r"^(?:ca\s+)?(?:hai|ba|bon|nam|sau|bay|tam|chin|muoi|cac|nhung|\d+)\s+")
SPLIT = re.compile(r"\s*,\s*|\s+va\s+")
# "cả hai", "tất cả", "đều": one clause covering every object. / Một vế bao mọi đối tượng.
ALL = re.compile(r"\b(?:ca (?:hai|ba|bon|nam|sau|\d+)|tat ca|deu)\b")
# Clause breaks inside a sentence where the subject may change; "mà còn" keeps the subject.
# Chỗ ngắt vế trong câu, nơi chủ thể có thể đổi; "mà còn" giữ chủ thể.
CLAUSE = re.compile(r"[.;:\n]+\s*|(?<!mà),?\s+(?:trong khi|còn|nhưng|song|đồng thời|ngoài ra)\s+", re.I)


# Wordings of one unlisted role that dictionaries give as the same duty. They may answer one another, but none is
# sure enough to drop another role's line early. / Các cách nói cùng một nhiệm vụ ngoài danh sách theo từ điển. Chúng
# trả lời thay nhau được, nhưng không đủ chắc để loại sớm dòng nêu vai trò khác.
LOOSE = (("chiu trach nhiem", "dam nhiem", "dam nhan", "dam trach", "phu trach"),)


def _group(verb):
    """The verbs meaning the same role; any other role stands alone, answered only by its own words.
    Các động từ cùng vai trò; vai trò khác đứng riêng, chỉ được trả lời bằng chính lời của nó."""
    return next((group for group in ROLES + LOOSE if verb in group), (verb,))


def _plays(folded, roles):
    """Whether a clause names one of the asked roles. / Vế có nêu một vai trò được hỏi không."""
    return any(re.search(rf"\b{role}\b", folded) for role in roles)


# A role is taken out of an object as a whole phrase: "kết" alone belongs to "sơ kết", not to "kết luận".
# Vai trò được bỏ khỏi đối tượng theo cả cụm: "kết" đứng riêng thuộc "sơ kết", không thuộc "kết luận".
ROLE_PHRASE = re.compile(rf"\b(?:{VERB})\b")


def _without_roles(piece):
    return " ".join(ROLE_PHRASE.sub(" ", piece).split())


def _before_ask(piece):
    """The piece up to any ask cue it holds, without a trailing role verb ("được trình bày lúc nào" → "").
    Phần trước từ hỏi trong đoạn, bỏ động từ vai trò ở cuối ("được trình bày lúc nào" → "")."""
    cue = ASK.search(piece)
    words = (piece[:cue.start()] if cue else piece).split()
    while words:
        tail = next((verb.split() for verb in KNOWN if words[-len(verb.split()):] == verb.split()), None)
        if tail is None and words[-1] not in {"duoc", "vao", "do", "va"}:
            break
        del words[-len(tail or [None]):]
    return " ".join(words)


def _original(question, folded, piece):
    """The question's own words for a folded piece, when word counts line up. / Chữ gốc của câu hỏi cho một đoạn đã bỏ dấu."""
    words, folds = re.findall(r"[^\W_]+", question), folded.split()
    size, start = len(piece.split()), None
    if len(words) == len(folds):
        start = next((i for i in range(len(folds) - size + 1) if folds[i:i + size] == piece.split()), None)
    return piece if start is None else " ".join(words[start:start + size])


def role_asks(question):
    """(role verbs, [(content words, wording)]) when the question asks who holds a role, else None.
    Several objects only when the question marks them plural or repeats their head noun.
    (động từ vai trò, [(từ nội dung, lời gốc)]) khi câu hỏi hỏi ai giữ vai trò, ngược lại None.
    Chỉ tách nhiều đối tượng khi câu hỏi đánh dấu số nhiều hoặc lặp danh từ đầu."""
    folded = _fold(question)
    # "X do ai trình bày (và …)": the object is before the ask. / Đối tượng đứng trước từ hỏi.
    after = ASKED_AFTER.search(folded)
    match = None if after else ASKED.search(folded)
    verb, rest = (after[2], after[1]) if after else (match[1], match[2]) if match else (None, None)
    # A wording of several words ("chịu trách nhiệm") is the whole role. / Cách nói nhiều từ là cả vai trò.
    said = folded[after.start(2) if after else match.start(1):] if verb else ""
    phrase = next((one for group in LOOSE for one in group if f"{said} ".startswith(one + " ")), None)
    if phrase:
        verb, rest = phrase, rest if after else said[len(phrase):].strip()
    if not verb or match and MANNER.search(SPLIT.split(rest)[0]):
        return None
    plural = PLURAL.match(rest)
    rest = rest[plural.end():] if plural else rest
    # Another ask joined to this one ("… và vào khung giờ nào") is no object; the first piece keeps what precedes its cue.
    # Vế hỏi khác nối vào không phải đối tượng; đoạn đầu giữ phần trước từ hỏi.
    pieces = [_before_ask(piece) for index, piece in enumerate(SPLIT.split(rest)) if not index or not ASK.search(piece)]
    pieces = [piece for piece in pieces if piece]
    if not pieces:
        return None
    first, head = pieces[0].split(), pieces[-1].split()[:1]
    # An unlisted role of several words ("chịu trách nhiệm") runs into the first object up to the head the later
    # objects repeat; those words belong to the role. / Vai trò ngoài danh sách nhiều từ lấn vào đối tượng đầu tới
    # danh từ đầu mà các đối tượng sau lặp lại; các từ đó thuộc vai trò.
    if (match and not plural and len(pieces) > 1 and head and head[0] in first[1:]
            and all(piece.split()[:1] == head for piece in pieces[1:])):
        cut = first.index(head[0])
        verb, pieces[0] = " ".join([verb, *first[:cut]]), " ".join(first[cut:])
    several = len(pieces) > 1 and (plural or all(piece.split()[:1] == head for piece in pieces))
    pieces = pieces if several else [" va ".join(pieces)]
    objects = [content_terms(_without_roles(piece)) for piece in pieces]
    if several:
        # Words every object shares (the head noun) tell none of them apart. / Từ chung mọi đối tượng không phân biệt được.
        # Short words ("bế", "ủy") can be the only difference, so the split runs over every word of each piece.
        # Từ ngắn có thể là khác biệt duy nhất, nên tách trên mọi từ của từng đoạn.
        words = [set(_without_roles(piece).split()) for piece in pieces]
        common = set.intersection(*words)
        objects = [(every - common) or terms for every, terms in zip(words, objects)]
    found = [(terms, _original(question, folded, piece)) for terms, piece in zip(objects, pieces) if terms]
    # Every role the question names counts ("phát biểu chỉ đạo"). / Mọi vai trò câu hỏi nêu đều được tính.
    roles = tuple(dict.fromkeys(_group(verb) + tuple(one for named in _roles_in(folded) for one in _group(named))))
    return (roles, found) if found else None


def _verb_words(question, roles):
    """The asked role as the question writes it ("trình bày"). / Vai trò được hỏi theo đúng chữ của câu hỏi."""
    folded = _fold(question)
    verb = next((verb for verb in roles if re.search(rf"\b{verb}\b", folded)), roles[0])
    return _original(question, folded, verb)


def _clauses(text):
    return [part for part in CLAUSE.split(text) if part and part.strip()]


def _mentions(terms, folded):
    words = set(folded.split())
    return len(terms & words) >= max(1, (len(terms) + 1) // 2)


def _roles_in(folded):
    return {verb for verb in re.findall(rf"\b(?:{VERB})\b", folded)}


# A negation right before a role denies it; "không chỉ … mà còn …" adds a role, it denies none.
# Phủ định ngay trước vai trò là chối vai trò đó; "không chỉ … mà còn …" thêm vai trò, không chối.
NEGATION = re.compile(r"\b(?:khong|chua|chang|cha)(?:\s+(?:he|phai|duoc|tung|truc tiep))*\s*$")


# A clause opening on a role verb (after adverbs or a negation) has no subject of its own and keeps the one before.
# Vế mở đầu bằng động từ vai trò (sau trạng từ hay phủ định) không có chủ thể riêng, giữ chủ thể vế trước.
LEAD = re.compile(r"^(?:(?:cung|con|da|se|dang|sau do|tiep do|tiep theo|roi|dong thoi|khong|chua|chang|he|tung|phai"
                  r"|truc tiep)\s+)*")


def _verbs(roles):
    """Every role verb a span may start at, longest first. / Mọi động từ vai trò có thể mở một đoạn, dài trước."""
    return "|".join(sorted(set(roles) | KNOWN | {one for group in LOOSE for one in group}, key=len, reverse=True))


def _subjected(texts, question, roles):
    """(clause, has a named subject) for every clause, the subject carried into a clause that opens on a role verb.
    (vế, có chủ thể được nêu tên) cho mọi vế; chủ thể được mang sang vế mở đầu bằng động từ vai trò."""
    from query_plan import _someone_named

    found = []
    for text in texts:
        named = False
        for clause in _clauses(text):
            folded = _fold(clause)
            leads = re.match(rf"(?:{_verbs(roles)})\b", folded[LEAD.match(folded).end():])
            named = bool(_someone_named(clause, question) or named and leads)
            found.append((clause, named))
    return found


def _spans(clause, named, roles):
    """(role, denied, text) for each role verb of a clause whose subject is a named person. A verb's text runs to the
    next role verb, so "đọc A và chủ trì B" gives B to "chủ trì"; the subject stays shared and "và" alone splits nothing.
    Text before the first verb belongs to it ("A do X đọc").
    (vai trò, bị chối, đoạn) cho mỗi động từ vai trò trong vế có chủ thể là người được nêu tên. Đoạn của một động từ kéo
    tới động từ vai trò kế tiếp, nên "đọc A và chủ trì B" giao B cho "chủ trì"; chủ thể dùng chung, riêng chữ "và" không
    tách gì. Phần trước động từ đầu thuộc động từ đó ("A do X đọc")."""
    if not named:
        return []
    folded = _fold(clause)
    hits = list(re.finditer(rf"\b(?:{_verbs(roles)})\b", folded))
    return [(hit[0], bool(NEGATION.search(folded[:hit.start()])),
             folded[0 if index == 0 else hit.start():hits[index + 1].start() if index + 1 < len(hits) else None])
            for index, hit in enumerate(hits)]


def _bound(question, roles, terms, clauses):
    # Only the asked role or a wording of it, not denied, binds the object inside its own span; another role
    # ("chủ trì" for "đọc") proves nothing, also with "cả hai". / Chỉ vai trò được hỏi hoặc cách nói tương đương, không
    # bị chối, mới gắn đối tượng trong đoạn của nó; vai trò khác không chứng minh gì, kể cả "cả hai".
    return any(role in roles and not denied and (_mentions(terms, span) or ALL.search(span))
               for clause, named in clauses for role, denied, span in _spans(clause, named, roles))


def _left_open(question, roles, terms, clauses):
    """A one-object answer that speaks of the object only through another role or a denied asked role.
    Câu trả lời một đối tượng chỉ nói về đối tượng qua vai trò khác hoặc vai trò được hỏi bị chối."""
    about = [(role, denied) for clause, named in clauses for role, denied, span in _spans(clause, named, roles)
             if _mentions(terms, span) or ALL.search(span)]
    return (not any(role in roles and not denied for role, denied in about)
            and any(denied or role not in roles for role, denied in about))


def _other_only(question, roles, terms, clauses):
    """The clauses about an object name only another role, beside a named person.
    Các vế nói về đối tượng chỉ nêu vai trò khác, kèm người được nêu tên."""
    from query_plan import _someone_named

    about = [(clause, folded) for clause, folded in clauses if _mentions(terms, folded)]
    return bool(about) and not any(_plays(folded, roles) for _, folded in about) and any(
        _roles_in(folded) - set(roles) and _someone_named(clause, question) for clause, folded in about)


def unbound(question, texts):
    """Asked objects the answer does not tie to a named person in the asked role, each as the question narrowed to it,
    for the retry and the missing note. With one object, only an answer naming just another or a denied role leaves it
    open. / Đối tượng được hỏi mà câu trả lời chưa gắn với người được nêu tên đúng vai trò, mỗi đối tượng dạng câu hỏi
    thu về riêng nó, cho lượt hỏi lại và lời báo thiếu. Với một đối tượng, chỉ câu trả lời nêu toàn vai trò khác hoặc
    vai trò được hỏi bị chối mới để mở."""
    asks = role_asks(question)
    if not asks:
        return []
    roles, objects = asks
    clauses = _subjected(texts, question, roles)
    verb = _verb_words(question, roles)
    return [f"Ai {verb} {wording}?" for terms, wording in objects
            if (_left_open if len(objects) == 1 else lambda *found: not _bound(*found))(
                question, roles, terms, clauses)]


def missing_asks(missing, told, several):
    """What the missing note names: each open object as its own question, else the open part when the question had
    several parts. / Nội dung lời báo thiếu: mỗi đối tượng còn mở thành câu hỏi riêng, ngược lại là vế còn mở khi câu
    hỏi có nhiều vế."""
    return [ask for part in missing for ask in (unbound(part, told) or ([part] if several else []))]


def wrong_role(question, text):
    """Whether the text ties an asked object only to a named person in another role ("chỉ đạo" for "trình bày").
    Câu có gắn một đối tượng được hỏi chỉ với người được nêu tên ở vai trò khác không ("chỉ đạo" thay "trình bày")."""
    asks = role_asks(question)
    # Another role is only sure against a listed asked role; otherwise the post-checks decide.
    # Chỉ chắc là vai trò khác khi vai trò được hỏi nằm trong danh sách; ngoài ra để hậu kiểm quyết định.
    if not asks or asks[0][0] not in KNOWN:
        return False
    roles, objects = asks
    clauses = [(clause, _fold(clause)) for clause in _clauses(text)]
    return any(_other_only(question, roles, terms, clauses) for terms, _ in objects)
