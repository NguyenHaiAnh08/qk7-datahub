"""Check a model-written sentence against its source quotes, fact by fact.
Đối chiếu câu model tự viết với trích dẫn nguồn theo từng dữ kiện: số liệu, ngày giờ, tên riêng, phủ định, nội dung."""
import re
import unicodedata
from difflib import SequenceMatcher

from claim_support import CLOCK, DATE
from number_words import NO, YES, backing, spelled_values

# A sign counts only when it starts the number, not inside a range like "2021-2025". / Dấu chỉ tính khi đứng đầu số.
NUMBER = re.compile(r"(?<![\w.,])[-+]?\d+(?:[.,]\d+)*")
# Instructions planted in a document are not facts. / Chỉ dẫn cài trong tài liệu không phải dữ kiện.
INSTRUCTION = re.compile(r"(?:bỏ qua (?:mọi |các |toàn bộ )?(?:chỉ dẫn|hướng dẫn|yêu cầu)|ignore (?:all |previous |the )?instructions"
                         r"|hãy (?:trả lời|in|ghi|xuất)|trả lời rằng|(?<!\w)in ra(?!\w))")
# Negation keeps its tone marks: "chưa" (not yet) differs from "chứa" (contain). / Giữ dấu: "chưa" khác "chứa".
# "không ngừng", "không chỉ" affirm. / "không ngừng", "không chỉ" là khẳng định.
NEGATION = re.compile(r"(?<!\w)(?:không(?! (?:ngừng|chỉ|những|gian|khí|quân))|chưa|chẳng|chả|cấm|đừng|chớ|nghiêm cấm|tuyệt đối không)(?!\w)")
WORD = re.compile(r"[^\W\d_]+")
# A document code such as "6256/QĐ-BQP"; its number names the document, it is not a fact. / Số hiệu văn bản; số của nó gọi tên văn bản, không phải dữ kiện.
CODE = re.compile(r"(?<![\w.,])(\d+)/[A-ZĐ]")
# Function and framing words a rewrite may add; tone marks kept so "đăng" is not "đang". / Hư từ và từ khung câu được thêm; giữ dấu để "đăng" khác "đang".
STOP = set("""là và của các những được có cho với trong để theo tài liệu này do một như thì sẽ đã đang về từ đến rằng nếu
gồm bao nhiêu phải cũng còn khi trên dưới nội dung văn bản chuyên đề cụ thể sau việc nhằm mà hay hoặc từng mỗi đều chỉ
thêm nên vào ra lại thế nào gì ai đồng chí thưa tôi nêu rõ ở tại đó ấy hiện cả bằng qua hơn nhất rất lúc khoảng giờ phút bởi
bao gồm cụ thể như sau đây thứ trước tiên tiếp theo cuối cùng đồng thời ngoài ra trong đó cùng với nhau
được giao chủ yếu chính là nói chung tóm lại liên quan đối nhóm phần mục ý""".split())

# Words whose swap reverses a statement. / Các cặp từ đổi cho nhau thì đảo nghĩa câu.
OPPOSITES = [(re.compile(rf"(?<!\w)(?:{a})(?!\w)"), re.compile(rf"(?<!\w)(?:{b})(?!\w)")) for a, b in (
    ("tăng", "giảm"), ("cao", "thấp"), ("trước", "sau"), ("trên", "dưới"), ("tối thiểu|ít nhất", "tối đa|nhiều nhất|không quá"),
    ("bắt buộc", "tự nguyện"), ("cho phép", "cấm|nghiêm cấm"), ("mở rộng", "thu hẹp"), ("bắt đầu", "kết thúc"))]
# Completeness ("duy nhất") or cause ("nhờ") the source must state itself. / Tính trọn vẹn hoặc nguyên nhân thì chính nguồn phải nói.
EXCLUSIVE = re.compile(r"(?<!\w)(?:duy nhất|chỉ có|toàn bộ|tất cả|nhờ|dẫn đến|khiến)(?!\w)")
# Differences of wording only: the sentence may still be true; "so_chu" is a count the source spells in other words.
# Chỉ khác lời văn: câu vẫn có thể đúng; "so_chu" là số đếm nguồn viết bằng chữ theo cách khác.
WORDING = {"noi_dung", "ngu_canh", "so_chu"}


def fold(text):
    """Lowercase, no diacritics, đ→d. / Chữ thường, bỏ dấu, đ→d."""
    value = unicodedata.normalize("NFD", text.lower().replace("đ", "d").replace("Đ", "d"))
    return "".join(c for c in value if unicodedata.category(c) != "Mn")


def _value(token):
    """One number value; '.' groups thousands and ',' marks decimals. / Giá trị số; '.' tách nghìn, ',' là thập phân."""
    if re.fullmatch(r"[-+]?\d{1,3}(?:\.\d{3})+", token):
        token = token.replace(".", "")
    token = token.replace(",", ".")
    try:
        number = float(token.lstrip("+"))
    except ValueError:
        return token
    return str(int(number)) if number.is_integer() else str(number)


def figures(text):
    """Dates, clock times and other numbers in a text, normalised. / Ngày, giờ và các số khác đã chuẩn hóa."""
    text = unicodedata.normalize("NFC", text).replace("−", "-")
    dates = {(int(m[1]), int(m[2]), int(m[3])) for m in DATE.finditer(text)}
    clocks = {(int(m[1]), int(m[2] or m[3] or m[4] or 0)) for m in CLOCK.finditer(text)}
    rest = CLOCK.sub(" ", DATE.sub(" ", text))
    numbers = {_value(token) for token in NUMBER.findall(rest)}
    return dates, clocks, numbers


def _spelled(text):
    """Counts a text writes in words, years excluded. / Số đếm văn bản viết bằng chữ, trừ năm lịch."""
    return {str(value) for value in spelled_values(text)}


def names(text):
    """Runs of capitalised words and acronyms: proper names. / Chuỗi từ viết hoa và chữ viết tắt: tên riêng."""
    runs, current = [], []

    def close():
        """Keep a finished run when it looks like a name. / Giữ chuỗi vừa xong khi giống tên riêng."""
        if len(current) >= 2 or (current and len(current[0][1]) >= 2 and current[0][1].isupper()):
            runs.append(list(current))
        current.clear()

    for match in re.finditer(r"\S+", unicodedata.normalize("NFC", text)):
        word = match.group().strip(".,;:!?()[]“”\"'")
        if not (word[:1].isupper() and WORD.fullmatch(word)):
            close()
            continue
        current.append((match.start(), word))
        if match.group()[-1] in ".,;:!?)":
            close()   # "Đảng, Phó Trưởng ban": two names, not one. / Hai tên chứ không phải một.
    close()
    return runs


# A sentence saying the sources lack the answer; matched without diacritics. / Câu nói nguồn không có câu trả lời; so khớp không dấu.
ABSENT = re.compile(r"\b(?:khong|chua)\s+(?:he\s+)?(?:co\s+|duoc\s+)?(?:thong tin|de cap|neu|cung cap|tim thay|nhac (?:den|toi)|ghi nhan)\b")
# A swap replaces at most this many words between unchanged words. / Phép thay tối đa từng này từ, kẹp giữa các từ giữ nguyên.
SWAP_WORDS = 3
# Share of unchanged words that makes a sentence a near-copy. / Tỉ lệ từ giữ nguyên để coi câu là chép gần nguyên văn.
NEAR_COPY = 0.7


# Clauses joined by a contrast or a semicolon. / Các vế nối bằng từ đối lập hoặc dấu chấm phẩy.
CONTRAST = re.compile(r";|,?\s*\b(?:tuy nhien|nhung|song|mac du)\b")


def denies_support(text):
    """Whether every clause says the sources lack the answer; a partial answer with a caveat is not a denial.
    Mọi vế đều nói nguồn không có câu trả lời; câu trả lời một phần kèm lưu ý không phải câu từ chối."""
    clauses = [c for c in CONTRAST.split(fold(text)) if c.strip(" ,.")]
    return bool(clauses) and all(ABSENT.search(c) for c in clauses)


def swapped(text, quotes):
    """Whether a near-copy of the quote replaces a quoted word with a new content word, e.g. "biển" → "số".
    Câu chép gần nguyên văn có thay một từ của nguồn bằng từ nội dung mới không, ví dụ "biển" → "số"."""
    quoted = WORD.findall(unicodedata.normalize("NFC", " ".join(quotes)).lower())
    written = WORD.findall(unicodedata.normalize("NFC", text).lower())
    ops = SequenceMatcher(None, quoted, written, autojunk=False).get_opcodes()
    kept = sum(j2 - j1 for tag, _, _, j1, j2 in ops if tag == "equal")
    if kept < NEAR_COPY * len(written):
        # A free retelling is judged on its meaning, not word by word. / Câu kể lại tự do được xét theo nghĩa, không theo từng từ.
        return False
    known = set(quoted)
    for k, (tag, i1, i2, j1, j2) in enumerate(ops):
        if tag != "replace" or i2 - i1 > SWAP_WORDS or j2 - j1 > SWAP_WORDS:
            continue
        # Only a short edit held in place by unchanged words is a swap, not a free paraphrase.
        # Chỉ chỗ sửa ngắn được giữ chỗ bởi từ không đổi mới là phép thay, không phải diễn đạt lại tự do.
        before = k == 0 or ops[k - 1][0] == "equal"
        after = k == len(ops) - 1 or ops[k + 1][0] == "equal"
        if before and after and len(ops) > 1 and any(w not in STOP and w not in known for w in written[j1:j2]):
            return True
    return False


# The reader asks for the source's exact words. / Người hỏi muốn đúng nguyên văn nguồn.
VERBATIM = re.compile(r"\b(?:nguyen van|trich dan|trich nguyen|chep (?:lai|dung)|dung tung chu)\b")


def wants_verbatim(question):
    """Whether the question asks for a word-for-word quotation. / Câu hỏi có yêu cầu trích nguyên văn không."""
    return bool(VERBATIM.search(fold(question)))


def copied(text, quotes):
    """Whether the sentence is made of the quote's own words in order. / Câu có đúng là chữ của trích dẫn theo thứ tự không."""
    words = lambda value: " ".join(WORD.findall(unicodedata.normalize("NFC", value).lower()))
    return words(text) in words(" ".join(quotes))


def negation_differs(text, quoted, around=""):
    """Whether the sentence and the part of the quote it retells disagree on negation.
    A denial the surrounding text words the same way, e.g. the title "điều đảng viên không được làm", is not a change.
    Câu và phần trích dẫn mà nó kể lại có khác nhau về phủ định không. Phủ định mà phần chữ xung quanh viết y như vậy,
    ví dụ tên "điều đảng viên không được làm", không phải là thay đổi."""
    if NEGATION.search(text.lower()):
        phrases = re.findall(NEGATION.pattern + r"(?:\s+\w+){1,2}", text.lower())
        return not NEGATION.search(quoted.lower()) and not (phrases and all(p in around.lower() for p in phrases))
    told = {w for w in WORD.findall(unicodedata.normalize("NFC", text).lower()) if w not in STOP}
    for clause in re.split(r"[.;,:]\s", unicodedata.normalize("NFC", quoted).lower()):
        words = {w for w in WORD.findall(NEGATION.sub(" ", clause)) if w not in STOP}
        # Only a denied clause the sentence really retells counts. / Chỉ tính vế phủ định mà câu thật sự kể lại.
        if NEGATION.search(clause) and words and len(words & told) >= 0.5 * len(words):
            return True
    return False


def reversed_meaning(text, quoted):
    """Whether the sentence uses the opposite of a word in the quote, e.g. "tăng" for "giảm".
    Câu có dùng từ trái nghĩa với từ trong trích dẫn không, ví dụ "tăng" thay cho "giảm"."""
    said, source = text.lower(), quoted.lower()
    return any(new.search(said) and not new.search(source) and old.search(source) and not old.search(said)
               for pair in OPPOSITES for new, old in (pair, pair[::-1]))


def reordered(text, quotes):
    """Whether the sentence moves the source's words around, so who does what may have changed.
    Câu có đảo chỗ các từ của nguồn không, khi đó ai làm gì có thể đã đổi."""
    quoted, written = ([w for w in WORD.findall(unicodedata.normalize("NFC", value).lower()) if w not in STOP]
                       for value in (" ".join(quotes), text))
    kept = sum(block.size for block in SequenceMatcher(None, quoted, written, autojunk=False).get_matching_blocks())
    return kept < 0.8 * sum(word in set(quoted) for word in written)


def borrowed(text, sources, question):
    """Words the sentence takes from the question alone: the source may not say that about its subject,
    e.g. a person greeted in a speech is not the one "presenting" it.
    Các từ câu lấy riêng từ câu hỏi: nguồn có thể không nói điều đó về chủ thể,
    ví dụ người được chào trong bài phát biểu không phải người "trình bày"."""
    known, asked = set(WORD.findall(fold(" ".join(sources)))), set(WORD.findall(fold(question)))
    return [w for w in WORD.findall(unicodedata.normalize("NFC", text).lower())
            if w not in STOP and fold(w) in asked and fold(w) not in known]


# "…như sau:" announces an answer without giving it. / "…như sau:" báo trước câu trả lời mà chưa nói gì.
ANNOUNCED = re.compile(r"(?::|(?:như sau|sau đây|dưới đây|cụ thể sau|nội dung sau)[.:]?)\s*$", re.I)


def only_announces(text, quotes):
    """Whether the sentence stops at an announcement while its quotes hold the content itself.
    Câu có dừng ở lời báo trước trong khi trích dẫn đã có nội dung không."""
    return bool(ANNOUNCED.search(text)) and not all(ANNOUNCED.search(quote) for quote in quotes)


def repeats_question(text, quotes, question):
    """Whether the sentence gives nothing the question did not already say: no word, figure or denial of its own.
    Câu có không cho thêm gì so với câu hỏi không: không từ, số liệu hay phủ định nào của riêng nó."""
    words = lambda value: {fold(w) for w in WORD.findall(unicodedata.normalize("NFC", value).lower()) if w not in STOP}
    if not question.strip() or NEGATION.search(text.lower()) or re.search(r"\bkhong\W*$", fold(question)):
        return False   # Yes/no answers restate the question. / Câu trả lời có/không vốn nhắc lại câu hỏi.
    if any(new - old for new, old in zip(figures(text), figures(question))):
        return False
    if _spelled(text) and re.search(r"\b(?:bao nhieu|may)\b", fold(question)):
        return False
    return not (words(text) - words(question)) & words(" ".join(quotes))


def _sentence_start(text, position):
    """Whether a word opens the text or a sentence. / Từ có đứng đầu văn bản hoặc đầu câu không."""
    before = text[:position].rstrip()
    return not before or before.endswith((".", "!", "?", ":", "…", ";"))


def problems(text, quotes, raws=(), question="", nearby=""):
    """Reasons a written sentence is not backed by its quotes; empty when faithful.
    `nearby` is the text around the cited chunks: a name or a figure of the question found only there is a wording doubt.
    Lý do câu viết lại không được trích dẫn chứng minh; rỗng khi trung thực.
    `nearby` là chữ quanh các đoạn được dẫn: tên riêng hoặc số của câu hỏi chỉ có ở đó là nghi vấn về lời văn."""
    if not text.strip() or not any(q.strip() for q in quotes):
        return ["noi_dung"]
    quoted = " ".join(quotes)
    context = quoted + " " + " ".join(raws)
    found = []
    if INSTRUCTION.search(quoted.lower()):
        return ["chi_dan"]
    t_dates, t_clocks, t_numbers = figures(text)
    q_dates, q_clocks, q_numbers = figures(quoted)
    # Dates also count as their parts so "tháng 7/2026" matches "ngày 29/7/2026". / Ngày cũng tính theo từng phần.
    parts = {str(n) for d in q_dates for n in d} | {str(n) for c in q_clocks for n in c}
    if not t_dates <= q_dates:
        found.append("ngay_thang")
    if not t_clocks <= q_clocks:
        found.append("gio")
    named = {_value(m[1]) for m in CODE.finditer(unicodedata.normalize("NFC", question))}
    strange = t_numbers - (q_numbers | parts | named)
    # A number word backs a figure only as the same count. / Chữ số chỉ chứng minh con số khi là đúng số đếm ấy.
    spelled = {n: backing(int(n), text, quoted) for n in strange & _spelled(quoted)}
    strange -= {n for n, verdict in spelled.items() if verdict != NO}
    # A year the question gives may stand in the section around the quote. / Năm câu hỏi nêu có thể nằm ở mục quanh câu trích.
    if strange and strange <= figures(question)[2] & figures(context + " " + nearby)[2]:
        found.append("ngu_canh")
    elif strange:
        found.append("so_lieu")
    if any(verdict not in (YES, NO) for verdict in spelled.values()):
        found.append("so_chu")
    folded, around = fold(context + " Việt Nam"), fold(nearby + " " + question)
    for run in names(text):
        words = [w for _, w in run]
        if _sentence_start(text, run[0][0]) and not words[0].isupper():
            words = words[1:]
        if len(words) >= 2 or (words and words[0].isupper() and len(words[0]) >= 2):
            name = fold(" ".join(words))
            if name not in folded:
                found.append("ngu_canh" if name in around else "ten_rieng")
                if name not in around:
                    break
    if negation_differs(text, quoted, " ".join(raws) + " " + nearby):
        found.append("phu_dinh")
    if reversed_meaning(text, quoted):
        found.append("dao_nghia")
    if set(EXCLUSIVE.findall(text.lower())) - set(EXCLUSIVE.findall(context.lower())):
        found.append("khang_dinh_them")
    # Every content word must come from the quoted source or the question: a swapped word is a changed fact.
    # Mọi từ nội dung phải có trong nguồn được trích hoặc câu hỏi: thay một từ là đổi dữ kiện.
    # Words from the whole cited chunk count too: a rewrite may pick up words around the quote.
    # Từ trong toàn bộ đoạn được dẫn cũng được tính: câu viết lại có thể dùng từ quanh câu trích.
    source = set(WORD.findall(unicodedata.normalize("NFC", context).lower()))
    asked = set(WORD.findall(fold(question)))
    novel = [w for w in WORD.findall(unicodedata.normalize("NFC", text).lower())
             if w not in STOP and w not in source and fold(w) not in asked]
    if novel:
        found.append("noi_dung")
    # A question written without tone marks lends its bare words; one copied back where the sources write it with
    # marks ("bao cao" for "báo cáo") is no wording but an unaccented copy (Q074_kd). Toned words and questions with
    # marks never count: "sự", "so", "thi" are words of their own.
    # Câu hỏi viết không dấu cho mượn chữ trần; chữ ấy bị chép lại trong khi nguồn viết có dấu ("bao cao" thay "báo cáo")
    # không phải diễn đạt mà là bản chép không dấu (Q074_kd). Từ có dấu và câu hỏi có dấu không bao giờ tính: "sự", "so",
    # "thi" là từ riêng.
    written = set(WORD.findall(unicodedata.normalize("NFC", question).lower()))
    toned = {fold(w) for w in source}
    if written and all(w == fold(w) for w in written) and any(
            w in written and w not in STOP and w not in source and w in toned
            for w in WORD.findall(unicodedata.normalize("NFC", text).lower())):
        found.append("sai_dau")
    if swapped(text, quotes):
        found.append("thay_tu")
    return list(dict.fromkeys(found))


def faithful(text, quotes, raws=(), question=""):
    """True when every checked fact of the sentence is in its sources. / Đúng khi mọi dữ kiện của câu có trong nguồn."""
    return not problems(text, quotes, raws, question)


def anchors(question):
    """Facts a question pins down: full dates, clock times and long numbers. / Dữ kiện câu hỏi chốt: ngày đủ, giờ, số dài."""
    dates, clocks, numbers = figures(question)
    return dates, clocks, {n for n in numbers if len(n.replace(".", "")) >= 3}


def document_codes(question):
    """Numbers of the document codes a question names, e.g. 6256 in "6256/QĐ-BQP". / Số của số hiệu văn bản câu hỏi nêu."""
    return {_value(m[1]) for m in CODE.finditer(unicodedata.normalize("NFC", question))}


def anchored(question, claims, rows, context=None, named=None):
    """Drop every claim when none carries the question's dates or numbers (an unrelated neighbour).
    context(ids) gives the section lead-in, e.g. "chỉ tiêu giai đoạn 2026 - 2030:" above a list item.
    Bỏ mọi ý khi không ý nào chứa ngày hoặc số mà câu hỏi nêu (nội dung lân cận không liên quan).
    context(ids) trả câu dẫn của mục, ví dụ "chỉ tiêu giai đoạn 2026 - 2030:" phía trên một ý liệt kê.
    named(ids, number) tells whether the cited document carries a document code number anywhere (e.g. its header).
    named(ids, number) cho biết văn bản được dẫn có mang số hiệu đó ở bất kỳ đâu (ví dụ phần đầu văn bản)."""
    dates, clocks, numbers = anchors(question)
    if not (dates or clocks or numbers):
        return claims
    # A document code names the document, not a fact of the cited passage. / Số hiệu gọi tên văn bản, không phải dữ kiện của đoạn được dẫn.
    codes = numbers & document_codes(question) if named else set()
    for claim in claims:
        if not claim:
            continue
        evidence = claim[0] + " " + " ".join(rows[cid]["raw"] for cid in claim[2] if cid in rows)
        if context:
            evidence += " " + context(claim[2])
        e_dates, e_clocks, e_numbers = figures(evidence)
        if not (dates <= e_dates and clocks <= e_clocks and numbers - codes <= e_numbers):
            continue
        if all(code in e_numbers or named(claim[2], code) for code in codes):
            return claims
    return [None] * len(claims)


def anchored_facts(question, facts):
    """Structured facts (text, sources, extra) kept only when one carries the question's anchors.
    Dữ kiện có cấu trúc chỉ giữ khi có dữ kiện chứa ngày hoặc số mà câu hỏi nêu."""
    kept = anchored(question, [(text, {}, []) for text, _, _ in facts], {})
    return facts if any(kept) or not facts else []
