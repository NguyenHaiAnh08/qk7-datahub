"""Lists under a labelled field ("- Thành phần tham dự:" then (1)…(10)), when the question names that field.
Danh sách dưới một trường có nhãn ("- Thành phần tham dự:" rồi (1)…(10)), khi câu hỏi nêu đúng nhãn đó.

The label, its list and the heading above it are copied from the source, so a long question about a long
event name still reaches the field it asks about. / Nhãn, danh sách và đề mục phía trên được chép từ nguồn,
nên câu hỏi kèm tên sự kiện dài vẫn tới đúng trường được hỏi.
"""
import json
import re

from agenda_rows import _fold

# The question asks for the members of a list. / Câu hỏi hỏi các thành phần của một danh sách.
ASK = re.compile(r"gom nhung|gom co|bao gom|nhung ai|nhung gi|nhung thanh phan|la ai|la nhung|liet ke|ke ten")
# "- Thành phần tham dự: …", "3. Địa điểm: …". / Dòng nhãn trường.
LABEL = re.compile(r"^\W*(?:\d+(?:\.\d+)*[.)]\s*)?([^:()]{3,60}?)\s*:\s*(.*)$")
# A line that starts a new field or section. / Dòng mở trường hoặc mục mới.
STOP = re.compile(r"^\s*(?:-\s|(?:[IVX]+|\d+(?:\.\d+)*)[.)]\s)")
# A numbered heading above the field ("1. Điểm cầu Trung ương", "4.1. Cấp tỉnh"). / Đề mục có số phía trên.
HEADING = re.compile(r"^\s*\d+(?:\.\d+)*[.)]?\s+\S")
NEW_ITEM = re.compile(r"^\s*(?:\(\d+\)|[+•-])\s*")
NOISE = re.compile(r"^\W*\d{0,3}\W*$")
STOPWORDS = set("la gi nao the cua ve va cac nhung trong co duoc khong gom ai bao".split())
SPAN = 30          # Chunk ids fetched around a label. / Số mã đoạn lấy quanh nhãn.
MAX_LINES = 24     # Lines kept under one label. / Số dòng tối đa dưới một nhãn.
MAX_FIELDS = 6     # Occurrences answered. / Số lần xuất hiện được trả lời.
MIN_WORDS = 2      # A label needs at least two words. / Nhãn có ít nhất hai từ.


def _words(text):
    """Folded words. / Các từ đã bỏ dấu."""
    return re.findall(r"\w+", _fold(text))


def _label(raw, question_words):
    """The field label of a line when the question names it. / Nhãn trường của dòng khi câu hỏi nêu nhãn đó."""
    match = LABEL.match(" ".join(raw.split()))
    if not match:
        return None
    words = _words(match[1])
    phrase = " ".join(words)
    if len(words) < MIN_WORDS or f" {phrase} " not in f" {' '.join(question_words)} ":
        return None
    return phrase, match[1].strip(), match[2].strip()


def _candidates(kho, scope):
    """Short lines with a colon in scope. / Các dòng ngắn có dấu hai chấm trong phạm vi."""
    return kho.db.execute("""SELECT id,version,page,raw FROM chunks WHERE version IN (SELECT value FROM json_each(?))
        AND raw LIKE '%:%' AND length(raw) < 1500""", (json.dumps(list(scope)),)).fetchall()


def _block(lines, at, label):
    """(text, ids) of the label line and its list. / Nội dung và mã đoạn của dòng nhãn cùng danh sách."""
    items, ids = ([label[2]] if label[2] else []), [lines[at]["id"]]
    for line in lines[at + 1: at + 1 + MAX_LINES]:
        raw = " ".join(line["raw"].split())
        if NOISE.match(raw):
            continue
        if STOP.match(raw) or LABEL.match(raw) and not NEW_ITEM.match(raw):
            break
        if NEW_ITEM.match(raw) or not items:
            items.append(raw)
        else:
            items[-1] += " " + raw
        ids.append(line["id"])
    return " ".join(items), ids


def _parent(lines, at):
    """The nearest numbered heading above the label. / Đề mục có số gần nhất phía trên nhãn."""
    for line in reversed(lines[max(0, at - SPAN): at]):
        raw = " ".join(line["raw"].split())
        if HEADING.match(raw) and not LABEL.match(raw):
            return raw.strip(" :"), line["id"]
    return None


def field_facts(kho, scope, question, rows=None):
    """One fact per occurrence of the asked field in the best-matching document; [] otherwise.
    Mỗi lần xuất hiện của trường được hỏi trong tài liệu khớp nhất là một dữ kiện; không có thì []."""
    folded = _fold(question)
    if not scope or not ASK.search(folded):
        return []
    question_words = _words(question)
    pool_rows = list(rows.values()) if rows is not None else [dict(r) for r in _candidates(kho, scope)]
    hits = [(row, label) for row in pool_rows if row["version"] in scope
            and (label := _label(row["raw"], question_words))]
    if not hits:
        return []
    longest = max(len(label[0]) for _, label in hits)
    hits = [(row, label) for row, label in hits if len(label[0]) == longest]
    # The document whose name and lines share most other question words. / Tài liệu trùng nhiều từ còn lại nhất.
    rest = {word for word in question_words if word not in STOPWORDS and word not in hits[0][1][0].split()}
    pool = rows if rows is not None else kho.chunks(
        sorted({row["id"] + k for row, _ in hits for k in range(-SPAN, SPAN)}), scope)
    by_version = {}
    for row in pool.values():
        by_version.setdefault(row["version"], []).append(row)
    def overlap(version):
        text = scope[version].get("name", "") + " " + " ".join(row["raw"] for row in by_version.get(version, []))
        return len(rest & set(_words(text)))
    best = max({row["version"] for row, _ in hits}, key=overlap)
    lines = sorted(by_version.get(best, []), key=lambda r: r["id"])
    position = {row["id"]: at for at, row in enumerate(lines)}
    facts = []
    for row, label in sorted(hits, key=lambda h: h[0]["id"]):
        if row["version"] != best or row["id"] not in position:
            continue
        at = position[row["id"]]
        text, ids = _block(lines, at, label)
        if not text:
            continue
        parent = _parent(lines, at)
        lead = f"{parent[0]} – " if parent else ""
        facts.append((f"{lead}{label[1]}: {text}", ([parent[1]] if parent else []) + ids, None))
        if len(facts) == MAX_FIELDS:
            break
    return facts
