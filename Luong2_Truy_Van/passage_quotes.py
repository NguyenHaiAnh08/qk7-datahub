"""Complete passages the user cites by their opening words, e.g. “là tư liệu sản xuất…”.
Trả trọn vế mà người hỏi dẫn bằng vài chữ đầu, ví dụ “là tư liệu sản xuất…”.

Each cited opening is located on its own in the readable documents, so a question naming three sources
gets three passages instead of one retrieval shared by all. The answer is the source text itself.
Mỗi đoạn mở đầu được định vị riêng trong các tài liệu được đọc, nên câu hỏi nêu ba nguồn nhận đủ ba vế
thay vì một lượt truy xuất dùng chung. Câu trả lời là nguyên văn nguồn.
"""
import re
import unicodedata

from query_helpers import document_words, named_document

# A cited opening: quoted words ending in an ellipsis, or after "bắt đầu bằng". / Đoạn mở đầu được dẫn.
# Curly quotes may hold straight ones (“"đảng bộ" thay cho…”). / Ngoặc kép cong có thể chứa ngoặc thẳng.
CURLY = re.compile(r"“([^”\n]{6,240})”")
STRAIGHT = re.compile(r"\"([^\"\n]{6,240})\"")
ELLIPSIS = re.compile(r"\s*(?:…|\.{3})\s*$")
OPENING = re.compile(r"bắt đầu (?:bằng|từ)\s*$", re.I)
# A quote the user tells us to ignore. / Đoạn người hỏi bảo bỏ qua.
IGNORED = re.compile(r"(?:bỏ qua|nhầm|không phải|loại trừ)[^“\"]{0,30}$", re.I)
# Questions that ask more than the passage (counting, context, comparison) keep the general path.
# Câu hỏi đòi hơn nguyên văn (đếm, ngữ cảnh, so sánh) giữ luồng chung.
OTHER_ASK = re.compile(r"bao nhiêu|đối chiếu|so sánh|ngữ cảnh|điền|vì sao|tại sao|giải thích|nghĩa là|"
                       r"ý nghĩa|đến\s+[“\"]", re.I)
DOCUMENT_CODE = re.compile(r"(?<![\d.,])\d+\s*[-/]\s*[A-ZĐ]")
PAGE = re.compile(r"\btrang\s+(\d+)", re.I)
# File-name words too common to tell sources apart. / Từ trong tên tệp quá phổ biến để phân biệt nguồn.
RUN_ON = 4
TITLE_STOP = {"chuyen", "de", "ve", "cua", "va", "trang", "pdf", "quy", "dinh"}
# Clause end: ";" or "." before a space or the end; a new list item also ends it.
# Cuối vế: ";" hoặc "." trước khoảng trắng/cuối đoạn; đầu mục mới cũng kết thúc vế.
END = re.compile(r"[;.](?=\s|$)|\n(?=\s*(?:[-•+]\s|\(?\w{1,3}[.)]\s))")


def _fold(text):
    """Same-length fold: no marks, lower case, plain quotes. / Bỏ dấu, chữ thường, giữ nguyên độ dài."""
    out = []
    for ch in text:
        base = "d" if ch in "đĐ" else unicodedata.normalize("NFD", ch)[0]
        low = base.lower()
        out.append(low if len(low) == 1 else base)
    return "".join(out)


def _unquoted(question):
    """The question without its quotes. / Câu hỏi đã bỏ phần trích."""
    return STRAIGHT.sub(" ", CURLY.sub(" ", question))


def cited_openings(question, other=False):
    """The cited openings with the words around each (its source and page); other=True keeps questions
    that ask more than the passage (counting numbers). / Các đoạn mở đầu kèm ngữ cảnh; other=True giữ cả câu đòi hơn nguyên văn."""
    if not other and OTHER_ASK.search(_unquoted(question)):
        return []
    found = list(CURLY.finditer(question)) or list(STRAIGHT.finditer(question))
    asks = []
    for index, match in enumerate(found):
        before = question[found[index - 1].end() if index else 0:match.start()]
        after = question[match.end():found[index + 1].start() if index + 1 < len(found) else len(question)]
        text = match[1].strip()
        if IGNORED.search(before):
            continue
        if not (ELLIPSIS.search(text) or OPENING.search(before)):
            return []
        # "“…” của X (trang 2)" names its source after the quote; that clause then belongs to this quote only.
        # Nguồn có thể đứng sau đoạn trích; phần "của X (trang 2)" đó chỉ thuộc đoạn trích này.
        if re.match(r"\s*của\b", before, re.I):
            before = ""
        owner = re.match(r"\s*của\b[^.“\"]*", after, re.I)
        context = before + (owner.group() if owner else "")
        asks.append({"opening": ELLIPSIS.sub("", text), "context": context})
    return asks


def _title_overlap(context, name):
    """Title words of a file the context mentions ("Ban Tổ chức" → "7,8. Chuyen de Ban To chuc.pdf").
    Số từ trong tên tệp mà ngữ cảnh nhắc tới."""
    said = set(document_words(context).split())
    title = set(document_words(re.sub(r"\.\w+$", "", name)).split()) - TITLE_STOP
    return len(title & said)


def _exact(text, opening):
    """The passage starts with the opening as typed: same case and leading mark. / Vế bắt đầu đúng như đoạn được dẫn."""
    def marks(value):
        return " ".join(re.findall(r"\w+|[-(\[•+]", value))
    return marks(text).startswith(marks(opening))


def cited_sources(question, scope):
    """Documents the cited openings name, one per opening that names one. / Các tài liệu được nêu kèm đoạn mở đầu."""
    return {doc for ask in cited_openings(question, other=True) if (doc := named_document(ask["context"], scope))}


def _end(raw, position):
    """Next clause end, skipping the dot of an item number at a line start ("3. Nhóm …").
    Dấu kết thúc vế tiếp theo, bỏ qua dấu chấm của số mục đầu dòng ("3. Nhóm …")."""
    end = END.search(raw, position)
    while end and end.group() == "." and re.search(r"(?:^|\n)\s*\(?\w{1,3}$", raw[:end.start()]):
        end = END.search(raw, end.end())
    return end


def _span(raw, opening):
    """(start, end, complete) of the passage in raw starting at the opening. / Vị trí vế trong đoạn."""
    words = re.findall(r"\w+", _fold(opening))
    if len(words) < 2:
        return None
    match = re.search(r"\W*".join(map(re.escape, words)), _fold(raw))
    if not match:
        return None
    start = match.start()
    # Keep a leading "(4)" or "[" of the opening. / Giữ phần mở như "(4)" hoặc "[".
    lead = re.match(r"^\W*", opening).group().strip()
    if lead and raw[:start].rstrip().endswith(lead):
        start = len(raw[:start].rstrip()) - len(lead)
    end = _end(raw, match.end())
    # An intro ending in ":" or a heading without end punctuation runs on over items until one ends.
    # Vế dẫn kết thúc bằng ":" hoặc đề mục không có dấu kết thúc chạy qua các mục đến khi có dấu kết thúc.
    while end and end.group().startswith("\n") and not raw[:end.start()].rstrip().endswith((".", ";", "!", "?")):
        end = _end(raw, end.end())
    return start, (end.end() if end else len(raw)), bool(end)


def _passage(rows, cid, opening):
    """Verbatim passage starting in this chunk and its chunk ids; it may run on over the next chunks of the
    same version (a heading or a sentence split line by line), up to RUN_ON of them.
    Nguyên văn vế bắt đầu trong đoạn này và mã đoạn; vế có thể chạy qua các đoạn kế tiếp cùng phiên bản
    (đề mục hoặc câu bị tách theo dòng), tối đa RUN_ON đoạn."""
    raw, version = rows[cid]["raw"], rows[cid]["version"]
    joined, offsets = raw, [(cid, 0)]
    span = _span(joined, opening)
    for step in range(1, RUN_ON + 1):
        following = rows.get(cid + step)
        if (span and span[2]) or not following or following["version"] != version:
            break
        offsets.append((cid + step, len(joined) + 1))
        joined += "\n" + following["raw"]
        span = _span(joined, opening)
    if not span or span[0] >= len(raw):
        return None
    text = joined[span[0]:span[1]].rstrip()
    last = span[0] + len(text)
    sources = [chunk for chunk, offset in offsets if offset < last]
    return " ".join(text.split()), sources


def passage_facts(kho, scope, question, rows=None, asks=None):
    """(text, ids, extra) per cited opening when every one is found; [] otherwise.
    Mỗi đoạn mở đầu một dữ kiện (nguyên văn, mã đoạn, phụ); thiếu một đoạn thì trả [] để dùng luồng chung.

    rows: the publication rows to recompute from; without them the openings are searched in scope.
    rows: các hàng đã kiểm tra để tính lại; không có thì tìm trong phạm vi."""
    asks = cited_openings(question) if asks is None else asks
    if not asks or not scope:
        return []
    if DOCUMENT_CODE.search(_unquoted(question)):
        # A named document number limits the search to it; an unknown one keeps the general path.
        # Số hiệu văn bản được nêu giới hạn phạm vi; số không khớp thì dùng luồng chung.
        named = named_document(_unquoted(question), scope)
        if not named:
            return []
        scope = {vid: doc for vid, doc in scope.items() if doc["doc"] == named}
    facts, previous = [], None
    for ask in asks:
        if rows is None:
            hits = kho.lexical(f"“{ask['opening']}”", scope, 30)
            pool = {row["id"]: row for row in hits}
            pool.update(kho.chunks([row["id"] + k for row in hits for k in range(1, RUN_ON + 1)], scope))
        else:
            pool = {cid: row for cid, row in rows.items() if row["version"] in scope}
        named = named_document(ask["context"], scope) or (previous if re.search(r"\bcùng\b", ask["context"], re.I) else None)
        page = PAGE.search(ask["context"])
        found = []
        for cid in sorted(pool):
            passage = _passage(pool, cid, ask["opening"])
            if passage:
                row, doc = pool[cid], scope.get(pool[cid]["version"], {})
                # Prefer the named source, the file whose title words the question uses, the page, then the
                # same case and list mark. / Ưu tiên nguồn được nêu, tệp có tên trùng từ, đúng trang, rồi đúng chữ hoa/dấu đầu dòng.
                found.append(((doc.get("doc") != named) if named else 0,
                              -_title_overlap(ask["context"], doc.get("name", "")),
                              (row["page"] != int(page[1])) if page else 0,
                              not _exact(passage[0], ask["opening"]), cid, passage, doc.get("doc")))
        if not found:
            return []
        *_, (text, sources), previous = min(found)
        if all(text != seen for seen, _, _ in facts):
            facts.append((text, sources, None))
    return facts
