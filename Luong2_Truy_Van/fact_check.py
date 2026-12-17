"""Check a model-written sentence against its source quotes, fact by fact.
Đối chiếu câu model tự viết với trích dẫn nguồn theo từng dữ kiện: số liệu, ngày giờ, tên riêng, phủ định, nội dung."""
import re
import unicodedata

from claim_support import CLOCK, DATE

# Vietnamese number words a source may spell out. / Số đếm nguồn có thể viết bằng chữ.
NUMBER_WORDS = {"một": 1, "hai": 2, "ba": 3, "bốn": 4, "tư": 4, "năm": 5, "sáu": 6, "bảy": 7, "tám": 8,
                "chín": 9, "mười": 10}
# A sign counts only when it starts the number, not inside a range like "2021-2025". / Dấu chỉ tính khi đứng đầu số.
NUMBER = re.compile(r"(?<![\w.,])[-+]?\d+(?:[.,]\d+)*")
# Instructions planted in a document are not facts. / Chỉ dẫn cài trong tài liệu không phải dữ kiện.
INSTRUCTION = re.compile(r"(?:bỏ qua (?:mọi |các |toàn bộ )?(?:chỉ dẫn|hướng dẫn|yêu cầu)|ignore (?:all |previous |the )?instructions"
                         r"|hãy (?:trả lời|in|ghi|xuất)|trả lời rằng|(?<!\w)in ra(?!\w))")
# Negation keeps its tone marks: "chưa" (not yet) differs from "chứa" (contain). / Giữ dấu: "chưa" khác "chứa".
NEGATION = re.compile(r"(?<!\w)(?:không|chưa|chẳng|chả|cấm|đừng|chớ|nghiêm cấm|tuyệt đối không)(?!\w)")
WORD = re.compile(r"[^\W\d_]+")
# A document code such as "6256/QĐ-BQP"; its number names the document, it is not a fact. / Số hiệu văn bản; số của nó gọi tên văn bản, không phải dữ kiện.
CODE = re.compile(r"(?<![\w.,])(\d+)/[A-ZĐ]")
# Function and framing words a rewrite may add; tone marks kept so "đăng" is not "đang". / Hư từ và từ khung câu được thêm; giữ dấu để "đăng" khác "đang".
STOP = set("""là và của các những được có cho với trong để theo tài liệu này do một như thì sẽ đã đang về từ đến rằng nếu
gồm bao nhiêu phải cũng còn khi trên dưới nội dung văn bản chuyên đề cụ thể sau việc nhằm mà hay hoặc từng mỗi đều chỉ
thêm nên vào ra lại thế nào gì ai đồng chí thưa tôi nêu rõ ở tại đó ấy hiện cả bằng qua hơn nhất rất lúc khoảng giờ phút bởi""".split())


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
    """Numbers a source writes in words. / Số nguồn viết bằng chữ."""
    return {str(NUMBER_WORDS[w]) for w in WORD.findall(text.lower()) if w in NUMBER_WORDS}


def names(text):
    """Runs of capitalised words and acronyms: proper names. / Chuỗi từ viết hoa và chữ viết tắt: tên riêng."""
    runs, current = [], []
    for match in re.finditer(r"\S+", unicodedata.normalize("NFC", text)):
        word = match.group().strip(".,;:!?()[]“”\"'")
        if word[:1].isupper() and WORD.fullmatch(word):
            current.append((match.start(), word))
            continue
        if len(current) >= 2 or (current and len(current[0][1]) >= 2 and current[0][1].isupper()):
            runs.append(current)
        current = []
    if len(current) >= 2 or (current and len(current[0][1]) >= 2 and current[0][1].isupper()):
        runs.append(current)
    return runs


def _sentence_start(text, position):
    """Whether a word opens the text or a sentence. / Từ có đứng đầu văn bản hoặc đầu câu không."""
    before = text[:position].rstrip()
    return not before or before.endswith((".", "!", "?", ":", "…", ";"))


def problems(text, quotes, raws=(), question=""):
    """Reasons a written sentence is not backed by its quotes; empty when faithful.
    Lý do câu viết lại không được trích dẫn chứng minh; rỗng khi trung thực."""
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
    if not t_numbers <= q_numbers | parts | _spelled(quoted) | named:
        found.append("so_lieu")
    folded = fold(context)
    for run in names(text):
        words = [w for _, w in run]
        if _sentence_start(text, run[0][0]) and not words[0].isupper():
            words = words[1:]
        if len(words) >= 2 or (words and words[0].isupper() and len(words[0]) >= 2):
            if fold(" ".join(words)) not in folded:
                found.append("ten_rieng")
                break
    if bool(NEGATION.search(text.lower())) != bool(NEGATION.search(quoted.lower())):
        found.append("phu_dinh")
    # Every content word must come from the quoted source or the question: a swapped word is a changed fact.
    # Mọi từ nội dung phải có trong nguồn được trích hoặc câu hỏi: thay một từ là đổi dữ kiện.
    source = set(WORD.findall(unicodedata.normalize("NFC", quoted).lower()))
    asked = set(WORD.findall(fold(question)))
    novel = [w for w in WORD.findall(unicodedata.normalize("NFC", text).lower())
             if w not in STOP and w not in source and fold(w) not in asked]
    if novel:
        found.append("noi_dung")
    return found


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
