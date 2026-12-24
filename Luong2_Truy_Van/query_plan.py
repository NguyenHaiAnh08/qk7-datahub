"""Plan retrieval and preserve explicit filters separately from dates in questions. / Lập kế hoạch truy xuất, tách bộ lọc rõ ràng khỏi ngày nhắc trong câu hỏi."""
from dataclasses import dataclass
from datetime import date
import json
import re

from query_helpers import DOCUMENT_QUERY, content_terms, document_words, named_document
from session_context import session_question
from ask_split import split_asks
from row_cells import labels, lent_cells
from role_binding import unbound, wrong_role
from subject_names import BODY_PAIR, BODY_WORD, TITLE, _body_names, _codes, _proper_names, _body_places, \
    SYLLABLE, _places_agree, _same_core, places_conflict, same_body

AS_OF = re.compile(
    r"(?:tính đến|tại thời điểm|có hiệu lực(?: vào| tại)?|còn hiệu lực(?: vào| tại)?)\s+"
    r"(?:ngày\s+)?(\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{4})\b", re.I
)


@dataclass(frozen=True)
class QueryPlan:
    question: str
    mode: str
    parts: tuple
    as_of: date | None
    comparison: bool
    overview: bool
    entities: tuple = ()
    required_fields: tuple = ()
    intent: str = "search"

    @classmethod
    def build(cls, question, mode, image=None, scope=None):
        terms = document_words(question)
        compare = bool(re.search(r"\b(?:so sanh|so voi|doi chieu)\b", terms))
        if mode == "auto":
            if image:
                mode = "mixed" if compare or "trong kho" in terms else "image"
            else:
                mode = "count" if re.search(DOCUMENT_QUERY, question, re.I) else "search"
        match = AS_OF.search(question)
        as_of = None
        if match:
            stamp = match[1]
            try:
                as_of = (date(*map(int, reversed(stamp.split("/")))) if "/" in stamp
                         else date.fromisoformat(stamp))
            except ValueError as exc:
                raise ValueError("Ngày tra cứu hiệu lực không hợp lệ: " + stamp) from exc
        elif re.search(r"\b(?:hien hanh|dang co hieu luc)\b", terms):
            as_of = date.today()
        overview = bool(re.search(
            r"tom tat|tong quan|tong quat|khai quat|noi dung chinh|noi dung co ban|"
            r"co noi dung gi|noi ve gi|trinh bay gi", terms
        ))
        separator = r"(?<=\?)\s+|\s*;\s*"
        parts = [part.strip() for part in re.split(separator, question) if part.strip()]
        if len(parts) == 1 and not compare:
            # "bao nhiêu … và ai …?" asks twice: each ask gets its own retrieval. / Hỏi hai lần: mỗi vế được truy xuất riêng.
            parts = list(split_asks(question))
        if compare and len(parts) == 1:
            sides = re.split(r"\s+(?:so với|với)\s+", question, flags=re.I)
            if len(sides) == 1 and scope:
                # Split on “và” only when both sides identify different documents. / Chỉ tách tại và khi hai phía chỉ hai tài liệu khác nhau.
                for match in re.finditer(r"\s+và\s+", question, re.I):
                    left, right = question[:match.start()], question[match.end():]
                    first, second = named_document(left, scope), named_document(right, scope)
                    if first and second and first != second:
                        sides = [left, right]
                        break
            # A side names a thing to compare, not a question: its yes/no tail and end mark go (Q148), and a side too
            # short to name anything ("so với trước") is no part at all (Q12).
            # Mỗi phía nêu một đối tượng để so, không phải câu hỏi: bỏ đuôi có/không và dấu cuối (Q148); phía quá ngắn
            # không nêu được gì ("so với trước") thì không thành vế (Q12).
            if len(sides) > 1:
                sides = [re.sub(r"\s+(?:hay\s+|hoặc\s+)?(?:không|chưa)$", "", side.strip().rstrip("?.!").strip(),
                                flags=re.I) for side in sides]
                sides = sides if min(len(side.split()) for side in sides) > 1 else [question]
            parts = sides
        parts=tuple(dict.fromkeys(parts))
        entities=tuple(dict.fromkeys(name for part in parts if scope and (name:=named_document(part,scope))))
        return cls(question,mode,parts,as_of,compare,overview,entities,tuple(field_types(p) for p in parts),
                   "overview" if overview else "compare" if compare else mode)


def field_types(question):
    """Recognize typed requested fields / Nhận diện loại trường cần trả lời."""
    text=document_words(question)
    patterns={
        'numeric':r'\b(?:bao nhieu|ty le|chenh lech|may nguoi|may don vi)\b',
        'temporal':r'\b(?:khi nao|may gio|ngay nao|khung gio|ngay thang nam nao|thoi han|thoi diem)\b',
        'location':r'\b(?:o dau|dia diem|dia chi)\b',
        # "Thuộc tỉnh nào": the answer must name the unit, not only repeat the asked commune.
        # "Thuộc tỉnh nào": câu trả lời phải nêu đơn vị, không chỉ lặp lại xã được hỏi.
        # "Cơ quan nào" asks for a body, not a district. / "Cơ quan nào" hỏi cơ quan, không hỏi quận.
        'place':r'\b(?:tinh|huyen|(?<!co )quan|xa|phuong|thi xa|thi tran|thanh pho) nao\b',
        # "Ai trình bày", "do ai", "người trình bày": the answer must name someone, not repeat the topic.
        # "Ai trình bày", "do ai", "người trình bày": câu trả lời phải nêu người, không lặp lại chủ đề.
        'person':r'\b(?:ai ky|nguoi nao|ai phu trach|ai chi dao|co quan nao|don vi nao|to chuc nao|do ai|nguoi trinh bay'
                 r'|ai (?:trinh bay|bao cao|phat bieu|chu tri|truyen dat|dieu hanh|quan triet))\b',
    }
    return tuple(name for name,pattern in patterns.items() if re.search(pattern,text))


# Forms of address, kept with their tone marks so "ba" (three) or "chỉ" never pass, that only count when a
# capitalised name follows ("đồng chí" alone names nobody).
# Cách xưng hô, giữ dấu để "ba" (số ba) hay "chỉ" không lọt, chỉ được tính khi có tên viết hoa theo sau
# ("đồng chí" trơn không nêu ai).
ADDRESS = (("đồng", "chí"), ("ông",), ("bà",), ("anh",), ("chị",))
# Body names often written with only the first word capitalised (Ủy ban nhân dân, Văn phòng).
# Tên cơ quan thường chỉ viết hoa chữ đầu (Ủy ban nhân dân, Văn phòng).
BODY_HEAD = re.compile(r"\b(?:uy ban|van phong|hoi dong|ban chi dao|ban chap hanh|ban thuong vu|bo chinh tri|ban bi thu)\b")
# Lower-case nouns that make the capitalised run after them a place (thành phố Hồ Chí Minh, tỉnh Quảng Ninh); kept
# with tone marks so the preposition "do" never reads as "đô".
# Danh từ viết thường khiến cụm viết hoa theo sau là địa danh (thành phố Hồ Chí Minh, tỉnh Quảng Ninh); giữ dấu để
# giới từ "do" không bị đọc thành "đô".
PLACE_BEFORE = {"tỉnh", "huyện", "quận", "xã", "phường", "phố", "trấn", "vùng", "miền", "sông", "nước", "đô"}
# Capitalised runs opening documents or phrases, never a person's name. A bare name needs three capitalised words,
# which already keeps two-word places (Hà Nội, Việt Nam) out.
# Cụm viết hoa mở đầu văn bản hay cụm từ, không phải tên người. Tên trơn cần ba chữ viết hoa, nên địa danh hai chữ
# (Hà Nội, Việt Nam) đã bị loại.
NOT_NAME = {"luat", "nghi", "quyet", "ke", "chi", "thong", "hien", "chuong", "de", "theo", "tai", "trong", "ve", "thu",
            "nhan", "cong", "dai", "chuyen", "phu", "muc", "dieu", "khoan"}
BODY_QUESTION = re.compile(r"\b(?:co quan nao|don vi nao|to chuc nao)\b")


def _capital_runs(rest):
    """Runs of two or more capitalised words, as (start, end). / Cụm từ hai chữ viết hoa trở lên, dạng (đầu, cuối)."""
    runs, start = [], None
    for i, (word, _) in enumerate(rest + [("", "")]):
        if word[:1].isupper() and start is None:
            start = i
        elif not word[:1].isupper() and start is not None:
            if i - start >= 2:
                runs.append((start, i))
            start = None
    return runs


def _beyond_topic(text, question, skip_first=False):
    """Words of the answer, as (word, folded), outside the topic it repeats from the question.
    Từ của câu trả lời, dạng (từ, bỏ dấu), nằm ngoài phần chủ đề lặp lại từ câu hỏi."""
    words = re.findall(r"[^\W\d_]+", text)
    folded = [document_words(word) for word in words]
    asked = document_words(question).split()
    # Words in a three-word run the question already holds are the topic, not the answer; shorter runs
    # ("do Bộ") are too common to tell topic from answer.
    # Từ thuộc cụm ba từ đã có trong câu hỏi là chủ đề, không phải câu trả lời; cụm ngắn hơn ("do Bộ") quá phổ biến.
    runs3 = set(zip(asked, asked[1:], asked[2:]))
    topic = {i + k for i in range(len(words) - 2) if tuple(folded[i:i + 3]) in runs3 for k in range(3)}
    return [(word, fold) for i, (word, fold) in enumerate(zip(words, folded)) if i not in topic and (i or not skip_first)]


def _place_named(text, question=""):
    """Whether the answer names a place beyond the asked subject: "Xã Buôn Đôn." repeats it and answers no "tỉnh nào".
    Câu trả lời có nêu địa danh ngoài đối tượng được hỏi không: "Xã Buôn Đôn." chỉ lặp lại, không trả lời "tỉnh nào"."""
    # A sentence's first word is capitalised whatever it is ("Thuộc tỉnh."), so it never counts alone.
    # Chữ đầu câu luôn viết hoa dù là gì ("Thuộc tỉnh."), nên không tự mình được tính.
    rest = _beyond_topic(text, question, skip_first=True)
    return any(word[:1].isupper() and word.lower() not in PLACE_BEFORE | {"thành", "thị"} and fold not in NOT_NAME
               for word, fold in rest)


def _someone_named(text, question=""):
    """Whether the answer names a person (or, asked for a body, a body) outside the topic it repeats from the question.
    A name inside the asked topic, a body or place name, a bare "ba" (three), "bộ" or "đồng chí" never counts.
    Câu trả lời có nêu người (hoặc, khi hỏi cơ quan, nêu cơ quan) ngoài phần chủ đề lặp từ câu hỏi không. Tên nằm trong
    chủ đề được hỏi, tên cơ quan hay địa danh, chữ "ba" (số ba), "bộ" hay "đồng chí" trơn không được tính."""
    rest = _beyond_topic(text, question)
    short = {i for i, (word, fold) in enumerate(rest) if len(word) > 1 and word.isupper() and not SYLLABLE.match(fold)}
    runs = _capital_runs(rest)

    def body(a, b):
        return (rest[a][1] in BODY_WORD or tuple(fold for _, fold in rest[a:a + 2]) in BODY_PAIR
                or any(a <= i < b for i in short))

    def place(a):
        return a > 0 and rest[a - 1][0] in PLACE_BEFORE

    bodies = [(a, b) for a, b in runs if body(a, b) or place(a)]
    if BODY_QUESTION.search(document_words(question)):
        return bool(bodies or short or BODY_HEAD.search(" ".join(fold for _, fold in rest)))
    # An office named inside a body's name (Ban Bí thư) is the body, not a person.
    # Chức danh nằm trong tên cơ quan (Ban Bí thư) là cơ quan, không phải người.
    inside = {i for a, b in bodies for i in range(a, b)} | short
    plain = " ".join(fold if i not in inside else "|" for i, (_, fold) in enumerate(rest))
    addressed = any(tuple(word.lower() for word, _ in rest[i:i + len(form)]) == form and i + len(form) < len(rest)
                    and rest[i + len(form)][0][:1].isupper() and i + len(form) not in inside
                    and rest[i + len(form)][1] not in NOT_NAME
                    for form in ADDRESS for i in range(len(rest)))
    named = any(b - a >= 3 and (a, b) not in bodies and rest[a][1] not in NOT_NAME for a, b in runs)
    return bool(TITLE.search(plain) or addressed or named)


def field_covered(field,text,question=''):
    """Check value shape, never treat keyword hit as field completion.
    Kiểm dạng giá trị; không xem khớp từ khóa là đã trả đủ trường.
    """
    from claim_support import CLOCK, DATE
    value=document_words(text)
    if field=='numeric':
        # A heading number alone is not a measurement / Số đề mục không phải số liệu.
        cleaned=re.sub(r'^\s*(?:Dieu|Điều|Khoản|Mục)?\s*\d+[.)]\s*','',text,flags=re.I)
        return bool(re.search(r'\d',cleaned))
    if field=='temporal':
        return bool(CLOCK.search(text) or DATE.search(text) or re.search(r'\b(?:\d+ (?:ngay|thang|nam|gio|phut)|ke tu ngay|thu hai|thu ba|thu tu|thu nam|thu sau|thu bay|chu nhat|ngay ky)\b',value))
    if field=='location':
        return bool(re.search(r'\b(?:tai|dia diem|dia chi|tru so|hoi truong|phong hop)\b',value))
    if field=='place':
        return _place_named(text,question)
    if field=='person':
        return _someone_named(text,question)
    return True


def unanswered_parts(parts, evidence, claims):
    """Give each requested part its own relevant claim rather than reusing a retrieval hit. / Mỗi vế cần một ý liên quan riêng, không dùng lại một kết quả truy xuất thay câu trả lời."""
    scores = []
    for index, part in enumerate(parts):
        anchors = set(evidence.get(part, ()))
        terms = content_terms(part)
        for cid, (text, ids) in enumerate(claims):
            overlap = len(terms & content_terms(text))
            fields = field_types(part)
            # A typed ask may be answered from a gathered section passage, not only its own hits, when the claim holds the value and shares two terms.
            # Vế có kiểu có thể được trả lời từ đoạn thu theo mục, không chỉ kết quả truy xuất riêng, khi ý chứa giá trị và trùng hai từ.
            anchored = anchors.intersection(ids) or (fields and overlap >= 2)
            if anchored and (not terms or overlap) and all(field_covered(field, text, part) for field in fields):
                scores.append((-overlap, index, cid))
    answered, used = set(), set()
    for _, index, cid in sorted(scores):
        # A claim holding the asked typed value (a count, a date) may answer several asks.
        # Ý chứa đúng giá trị có kiểu được hỏi (số lượng, ngày) có thể trả lời nhiều vế.
        typed = bool(field_types(parts[index]))
        if index not in answered and (typed or cid not in used):
            answered.add(index)
            used.update(() if typed else (cid,))
    # Every object of "ai trình bày A và B" needs its own person in the asked role.
    # Mỗi đối tượng của "ai trình bày A và B" cần người riêng đúng vai trò được hỏi.
    texts = [text for text, _ in claims]
    return [part for index, part in enumerate(parts) if index not in answered or unbound(part, texts)]


def on_topic(question, text):
    """Whether a passage shares a word pair with the question ("phụ cấp"), or half of its content words.
    One shared syllable is not enough: "công tác" is not "công cộng".
    Đoạn có chung một cặp từ liền nhau với câu hỏi ("phụ cấp") hoặc một nửa số từ nội dung không.
    Trùng một âm tiết là chưa đủ: "công tác" khác "công cộng"."""
    asked, words = document_words(question).split(), document_words(text).split()
    terms = content_terms(question)
    # A pair counts when it says something, not "là bao" or "theo quy". / Cặp chỉ tính khi có nghĩa.
    pairs = {(a, b) for a, b in zip(asked, asked[1:]) if a in terms or b in terms}
    return (not terms or bool(pairs & set(zip(words, words[1:])))
            or len(terms & content_terms(text)) >= max(1, len(terms) / 2))


ARTICLE = re.compile(r"\bdieu (\d+)\b")
# "Điều 6 và 9", "Điều 18, 19": numbers listed after one "Điều". / Các số liệt kê sau một chữ "Điều".
ARTICLES = re.compile(r"\bdieu (\d+(?:\s*(?:,|va|hoac)\s*\d+\b)*)")
COVERED = 0.4   # Right answers measured at 0.40 or more. / Câu trả lời đúng đo được từ 0,40 trở lên.
# Question phrasings on diacritic-free words that name no subject. / Cụm hỏi (đã bỏ dấu) không nêu chủ đề.
ASK_FRAME = re.compile(r"\b(?:bang cach nao|nhu the nao|the nao|ra sao|lam sao|vi sao|tai sao|khi nao|luc nao|"
                       r"bao gio|bao nhieu|o dau|la gi)\b")


def _articles(text):
    """Article numbers named in a text, also those listed after one "Điều". / Số điều khoản được nêu, kể cả số liệt kê sau một chữ "Điều"."""
    return {number for run in ARTICLES.findall(document_words(text)) for number in re.findall(r"\d+", run)}


def _cited(claims, scope, rows, carried=None):
    """Text of the passages the claims cite, with their document names. Only the passages the answer cites count: never
    another candidate, never the model's own sentence. `carried` ({id: head word}, subject_names.broken_names) gives a
    line back the head of a body's name the line before broke off.
    Chữ của các đoạn được dẫn kèm tên tài liệu. Chỉ tính đoạn câu trả lời dẫn: không lấy ứng viên khác, không lấy câu model.
    `carried` ({mã: chữ đầu}, subject_names.broken_names) trả lại cho dòng chữ đầu tên cơ quan bị dòng trước ngắt mất."""
    def place(cid, row):
        # A passage carries its article through its own words, its parent headings or its document name.
        # Đoạn mang điều khoản qua chính chữ của nó, các đề mục cha hoặc tên tài liệu.
        try:
            path = json.loads(row.get("evidence") or "{}").get("section_path") or []
        except (TypeError, ValueError, AttributeError):
            path = []
        # A table row also reads through its column labels and the merged cells it may borrow (row_cells).
        # Hàng bảng còn được đọc qua nhãn cột và ô gộp nó được mượn (row_cells).
        return " ".join([(carried or {}).get(cid, ""), row["raw"], *map(str, path if isinstance(path, list) else []),
                         *labels(row), *lent.get(cid, ()), scope.get(row["version"], {}).get("name", "")])
    ids = [cid for cid in dict.fromkeys(cid for claim in claims if claim for cid in claim[2]) if cid in rows]
    lent = lent_cells(ids, rows)
    return " ".join(place(cid, rows[cid]) for cid in ids)


def unnamed_articles(question, claims, scope, rows):
    """Articles the question names that no cited passage holds, in number order.
    Các điều khoản câu hỏi nêu mà không đoạn được dẫn nào chứa, theo thứ tự số."""
    return sorted(_articles(question) - _articles(_cited(claims, scope, rows)), key=int)


def article_grounded(claim, scope, rows):
    """Whether every article the sentence names is identified by its own cited passages: their words, parent headings or
    document name. Another sentence's source never vouches for it.
    Mọi điều khoản câu nêu có được chính các đoạn nó dẫn xác định không: qua chữ của đoạn, đề mục cha hoặc tên tài liệu.
    Nguồn của câu khác không bao giờ bảo chứng cho nó."""
    return _articles(claim[0]) <= _articles(_cited([claim], scope, rows))




def answers_about(question, claims, scope, rows, lists=None, carried=None):
    """Whether the whole answer is about what was asked: the article the question names is in the evidence, and the
    cited passages cover enough of its content words. Each sentence may be true and still belong to another subject.
    `lists` ({lead-in id: its points' ids}, list_items.lists) lets a cited point carry its lead-in's subject;
    `carried` gives a cited line back a body name's head word the line before broke off (_cited).
    Cả câu trả lời có nói về điều được hỏi không: điều khoản nêu tên phải có trong bằng chứng, và các đoạn được dẫn phủ
    đủ từ nội dung của câu hỏi. Từng câu có thể đúng mà vẫn thuộc chuyện khác.
    `lists` ({mã câu dẫn: mã các ý}, list_items.lists) cho ý được dẫn mang theo chủ đề của câu dẫn."""
    # A point ("Thứ hai, chuyển mạnh…") does not repeat the subject its lead-in ending with ':' states; only the
    # lead-in of a cited point counts, never another passage. / Ý trong danh sách không nhắc lại chủ đề mà câu dẫn
    # kết thúc bằng ':' đã nêu; chỉ tính câu dẫn của ý được dẫn, không tính đoạn nào khác.
    ids = {cid for claim in claims if claim for cid in claim[2]}
    leads = [lead for lead, points in (lists or {}).items() if ids & set(points)]
    cited = _cited([*claims, ("", {}, leads)] if leads else claims, scope, rows, carried)
    # A carried head word names a body; it is no content word ("Ban" must not meet "văn bản").
    # Chữ đầu được mang sang chỉ nêu cơ quan; nó không phải từ nội dung ("Ban" không được khớp "văn bản").
    plain = _cited([*claims, ("", {}, leads)] if leads else claims, scope, rows) if carried else cited
    named = _articles(question)
    # One named article answered is a partial answer, not a wrong one; unnamed_articles lists the rest.
    # Trả lời được một điều khoản được hỏi là trả lời một phần, không phải sai; unnamed_articles liệt kê phần còn lại.
    if named and not named & _articles(cited):
        return False
    # A document number or a proper name the question gives (99-NQ/TW, Bộ Giáo dục và Đào tạo) must appear in what
    # is cited; folded words alone collide ("giáo" in Tuyên giáo, "đạo" in chỉ đạo) and let another subject through.
    # Số hiệu văn bản hay tên riêng câu hỏi nêu (99-NQ/TW, Bộ Giáo dục và Đào tạo) phải có trong nguồn được dẫn; từ đã
    # bỏ dấu dễ trùng ("giáo" trong Tuyên giáo, "đạo" trong chỉ đạo) và để chuyện khác lọt qua.
    said = f" {document_words(cited)} "
    codes = _codes(question)
    if codes and not any(f" {code} " in said for code in codes):
        return False
    names = _proper_names(question)
    if names and not any(f" {name} " in said for name in names):
        return False
    # The asked body must be cited in its own place: Sở … tỉnh Bắc Giang does not answer for tỉnh Bắc Ninh.
    # Cơ quan được hỏi phải được dẫn đúng địa bàn của nó: Sở … tỉnh Bắc Giang không trả lời thay tỉnh Bắc Ninh.
    bodies = _body_places(question)
    if bodies and not any(same_body(asked, told) for asked in bodies for told in _body_places(cited)):
        return False
    # A place named outside any body (kinh tế tỉnh Bắc Giang) must not contradict the asked one either.
    # Địa danh nêu ngoài cơ quan (kinh tế tỉnh Bắc Giang) cũng không được mâu thuẫn với địa danh được hỏi.
    if places_conflict(question, cited):
        return False
    terms = content_terms(question)
    # Words that only shape the question ("bằng cách nào") are no subject words; they count only when too few
    # subject words would remain. / Từ chỉ tạo khung câu hỏi không phải từ chủ đề; chỉ tính chúng khi bỏ đi thì còn quá ít.
    subject = content_terms(ASK_FRAME.sub(" ", document_words(question)))
    terms = subject if len(subject) >= 4 else terms
    return len(terms) < 4 or len(terms & content_terms(plain)) >= COVERED * len(terms)


# A point in time set by an event (kể từ ngày ký ban hành, từ ngày cấp, trước ngày cuối cùng của quý, sau 30 ngày kể
# từ ngày thông báo): a preposition, "ngày"/"khi" and the event's first word; "ngày nào/nay/đó" names no event.
# Mốc thời gian xác định bằng sự kiện: giới từ, "ngày"/"khi" và chữ đầu của sự kiện; "ngày nào/nay/đó" không nêu sự kiện.
RELATIVE_TIME = re.compile(r'\b(?:ke tu|tu|sau|truoc|den) (?:ngay|khi) (?!(?:nao|nay|do|ay|kia|mai|hom|thang|nam)\b)[a-z]+\b')
TIME_WORDS = {'ngay', 'nao', 'nay', 'khi', 'vao', 'phai', 'thang', 'nam', 'tu', 'ke', 'sau', 'truoc', 'den'}


def relative_time(question, text, proof, rows):
    """Whether `text` answers a when-question with an event-set point its own cited source states, and no concrete date
    is there to give instead: not in the cited source, nor in another evidence row about the asked matter.
    `text` có trả lời câu hỏi thời điểm bằng mốc theo sự kiện mà chính nguồn được dẫn nêu không, khi không có ngày cụ
    thể nào để trả lời thay: không trong nguồn được dẫn, cũng không trong hàng bằng chứng khác nói về điều được hỏi."""
    from claim_support import DATE
    source = f" {document_words(proof)} "
    if not any(f" {m[0]} " in source for m in RELATIVE_TIME.finditer(document_words(text))) or DATE.search(proof):
        return False
    from named_target import KINDS

    # Words naming the document itself ("nghị định này") are not the asked matter: any row may cite another decree
    # with its own date. / Từ chỉ chính văn bản không phải điều được hỏi: hàng nào cũng có thể dẫn nghị định khác kèm ngày.
    asked = re.sub(rf'\b(?:{KINDS})(?: (?:nay|so))?\b', ' ', document_words(question))
    terms = content_terms(asked) - TIME_WORDS
    return not any(DATE.search(row['raw']) and terms and len(terms & content_terms(row['raw'])) >= COVERED * len(terms)
                   for row in rows.values())


def claim_relevant(question, claim, rows):
    """Check question intent before publishing a verified claim / Kiểm tra đúng trọng tâm trước khi phát."""
    from query_helpers import SOURCE_CODE
    from claim_support import CLOCK, DATE
    text=SOURCE_CODE.sub('',claim[0]); q=document_words(question)
    proof=' '.join(rows[cid]['raw'] for cid in claim[2] if cid in rows)
    words=document_words(text+' '+proof)
    # A sentence naming a sibling body (Bộ Y tế) but never the asked one (Bộ Giáo dục và Đào tạo) is about the other.
    # Câu nêu cơ quan cùng loại khác (Bộ Y tế) mà không nêu cơ quan được hỏi (Bộ Giáo dục và Đào tạo) là nói chuyện khác.
    # So is the same body in another place (Sở … tỉnh Bắc Giang for tỉnh Bắc Ninh).
    # Cùng cơ quan ở địa bàn khác (Sở … tỉnh Bắc Giang thay tỉnh Bắc Ninh) cũng vậy.
    asked=_body_places(question)
    told=_body_places(text)+_body_places(proof)
    if asked and not any(same_body(one,other) for one in asked for other in told):
        # A sibling (same head or same body elsewhere) or another body in the asked place (UBND for HĐND tỉnh Bắc Ninh).
        # Cơ quan cùng loại (cùng chữ đầu, cùng cơ quan nơi khác) hoặc cơ quan khác cùng địa bàn (UBND thay HĐND).
        heads={core[:1] for core,_ in asked}
        if any(core[:1] in heads or any(_same_core(core,one) or places and where and _places_agree(places,where)
                                        for one,where in asked) for core,places in told):return False
    if places_conflict(question,text+' '+proof):return False
    # "Tô Lâm chỉ đạo … B" is no answer to who presents B. / "Tô Lâm chỉ đạo … B" không trả lời ai trình bày B.
    if wrong_role(question,text):return False
    terms=content_terms(question)-{'chuong','trinh','chuyen','bao','cao','van','ban','ghi','noi','dung','con','cap','cong','bo'}
    if terms and not terms.intersection(content_terms(text+' '+proof)):
        # A year may be the requested value even without repeating the question noun.
        # Năm ghi nhận là giá trị cần tìm, không nhất thiết lặp từ khóa câu hỏi.
        if not (('year' in q.split() or 'nam nao' in q) and re.search(r'\b(?:19|20)\d{2}\b',text) and re.search(r'\b(?:recorded|ghi nhan)\b',words)):return False
    fields=field_types(question)
    # An event-set point (kể từ ngày ký) answers "ngày nào"/"khi nào" only when no concrete date stands instead.
    # Mốc theo sự kiện (kể từ ngày ký) chỉ trả lời "ngày nào"/"khi nào" khi không có ngày cụ thể để trả lời thay.
    dated=re.search(r'\b(?:ngay nao|ngay thang nam nao|ngay ban hanh)\b',q)
    relative=('temporal' in fields or dated) and not DATE.search(text) and relative_time(question,text,proof,rows)
    if not all(field_covered(field,text,question) or field=='temporal' and relative for field in fields):return False
    if 'khung gio' in q:
        if not CLOCK.search(text):return False
        if 'bat dau' in q and 'ket thuc' in q and len(CLOCK.findall(text))<2:return False
    if dated and not DATE.search(text) and not relative:return False
    if 'khoa nao' in q and not re.search(r'\bkhóa\s+(?:[IVXLCDM]+|\d+)\b',text,re.I):return False
    if 'thich ung' in q and 'hien tuong gi' in q and 'thich ung voi' not in words:return False
    if 'ky hieu' in q or 'so hieu' in q:
        if not re.search(r'\d+[-/][A-ZĐ]+(?:[-/][A-ZĐ]+)*',text,re.I):return False
    return True
