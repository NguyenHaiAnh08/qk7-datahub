"""Find the table row that lists the thing asked about, when the question wants another cell of that row.
Tìm hàng bảng nêu đúng điều được hỏi, khi câu hỏi cần một ô khác của chính hàng đó.

"Who presents report X?" is often answered by a programme that lists X beside a name, not by report X itself.
"Ai trình bày chuyên đề X?" thường được trả lời bằng chương trình ghi X cạnh tên người, không phải bằng chính chuyên đề X.
"""
import json
import re
import unicodedata

from query_helpers import document_words
from table_relations import region, with_owners
from Luong2_Truy_Van.query_repair import fold

# The asked value sits in another column: a person or a time. / Giá trị được hỏi nằm ở cột khác: người hoặc giờ.
PERSON = re.compile(r"\b(?:ai|nguoi nao|dong chi nao|vi nao|don vi nao|co quan nao)\b")
TIME = re.compile(r"\b(?:may gio|gio nao|luc nao|khi nao|khung gio|thoi gian nao|bat dau|ket thuc)\b")
PERFORM = re.compile(r"\b(?:trinh bay|truyen dat|bao cao|gioi thieu|quan triet|phu trach|thuc hien|chu tri|phat bieu|dam nhiem)\b")
CLOCK = re.compile(r"\b\d{1,2}\s*[hg:]\s*\d{2}\b", re.I)
NAME = re.compile(r"\b(?:Đồng chí|đ/c|Ông|Bà)\s+[A-ZÀ-ỸĐ]", re.I)
# Words that shape the question instead of naming the subject. / Từ tạo câu hỏi, không nêu chủ đề.
FRAME = set("""ai la nguoi nao dong chi vi don co quan may gio luc khi khung thoi gian bat dau ket thuc den tu nao gi do duoc boi
trinh bay truyen dat bao cao gioi thieu quan triet phu trach thuc hien chu tri phat bieu dam nhiem chuyen de ve cua trong tai theo
noi dung phien bai chuong hoi nghi va cho biet xin hay hoi vao cac nhung""".split())
# A list needs every row. / Câu hỏi danh sách cần mọi hàng.
SEVERAL = re.compile(r"\b(?:nhung|cac|liet ke|gom|bao nhieu|may (?:chuyen de|noi dung|nguoi)|lan luot)\b")
COVER, MAX_ROWS, POOL = .8, 3, 64


def topic(question):
    """Folded words naming the subject. / Các chữ đã bỏ dấu nêu chủ đề."""
    return {word for word in document_words(question).split() if len(word) > 1 and word not in FRAME}


def wanted(question):
    """The kind of cell asked for: "person", "time" or None. / Loại ô được hỏi."""
    words = document_words(question)
    if TIME.search(words):
        return "time"
    return "person" if PERSON.search(words) and PERFORM.search(words) else None


def _holds(kind, row):
    """Whether the row, with its merged cells, carries such a value. / Hàng, kể cả ô gộp, có giá trị loại đó không."""
    evidence = region(row)
    cells = " | ".join(str(cell.get("text", "")) for cell in [*evidence.get("cells", ()), *evidence.get("inherited_cells", ())])
    return bool((CLOCK if kind == "time" else NAME).search(cells or row["raw"]))


def _pairs(question, text):
    """(with marks, without) — neighbouring subject words of the question standing together in the text.
    (có dấu, không dấu) — số cặp chữ kề thuộc chủ đề câu hỏi đi liền nhau trong đoạn."""
    subject, found = topic(question), []
    for form in (lambda value: unicodedata.normalize("NFC", value).casefold(), document_words):
        asked, line = re.findall(r"\w+", form(question)), f" {' '.join(re.findall(r'\w+', form(text)))} "
        found.append(sum(f" {a} {b} " in line for a, b in zip(asked, asked[1:]) if subject & {document_words(a), document_words(b)}))
    return tuple(found)


def _share(words, row):
    """Part of the words printed in the row. / Tỷ lệ chữ có in trên hàng."""
    return len(words & set(document_words(row["raw"]).split())) / len(words)


def _subjects(question):
    """Subjects joined by "và", with commas only inside such a list. / Các chủ đề nối bằng "và"; dấu phẩy chỉ tính trong danh sách đó."""
    joined = re.split(r"\s+(?:và|va)\s+", question)
    parts = [part for piece in joined for part in piece.split(",")] if len(joined) > 1 else joined
    return [part for part in parts if topic(part)]


def rows_about(kho, scope, question, kind):
    """Table rows naming nearly every topic word and holding the asked kind of value, best first.
    Các hàng bảng nêu gần đủ chữ của chủ đề và có loại giá trị được hỏi, tốt nhất đứng đầu."""
    words = topic(question)
    if len(words) < 2 or not scope or not getattr(kho, "field_search", False):
        return []
    # "đ" is a separate letter in the index. / Chỉ mục coi "đ" là chữ riêng.
    forms = [form for word in sorted(words) for form in ([word, "đ" + word[1:]] if word[0] == "d" else [word])]
    found = kho.db.execute("""SELECT c.id FROM search_fields JOIN chunks c ON c.id=search_fields.rowid
        WHERE search_fields MATCH ? AND c.version IN (SELECT value FROM json_each(?))
        AND instr(c.evidence,'"table_row"')>0 ORDER BY bm25(search_fields), c.id LIMIT ?""",
        ("body:(" + " OR ".join(f'"{form}"' for form in forms) + ")", json.dumps(list(scope)), POOL)).fetchall()
    ranked = []
    for cid, row in kho.chunks([cid for cid, in found], scope).items():
        # Only the row's own printed cells count, or a merged neighbour would claim the topic too. / Chỉ tính ô in trên chính hàng đó, nếu không hàng dùng chung ô cũng nhận chủ đề.
        share = _share(words, row)
        if share < COVER:
            continue
        pairs = _pairs(question, row["raw"])
        # Scattered words are not the subject: "công bố" is not "Bộ Công an". / Chữ rời rạc không phải chủ đề: "công bố" không phải "Bộ Công an".
        if pairs[1] and _holds(kind, row):
            # Unlike subjects can share letters once marks are gone; whole phrases tell them apart. / Chủ đề khác nhau có thể trùng chữ khi bỏ dấu; cụm từ phân biệt được.
            ranked.append(((-share, -pairs[0], -pairs[1]), cid, row))
    ranked.sort(key=lambda entry: entry[:2])
    return [row for share, _, row in ranked if share == ranked[0][0]][:MAX_ROWS]


def listed_rows(kho, scope, question):
    """Rows answering a who/when question about a listed subject; [] otherwise. / Hàng trả lời câu hỏi ai/khi nào về mục có trong bảng."""
    fixed = getattr(kho, "last_repair", None)
    if fixed and fixed.variants and fixed.tokens == [fold(word) for word in re.findall(r"\w+", question)]:
        question = fixed.text()    # The search of this very question proposed better spellings. / Lượt tìm của chính câu này đã đề xuất cách viết đúng hơn.
    kind = wanted(question)
    if not kind:
        return []
    rows = rows_about(kho, scope, question, kind)
    subjects = _subjects(question)
    if len(subjects) < 2:
        return rows
    # "Who presents A and B": a row that covers A alone must not pass for both. / "Ai trình bày A và B": hàng chỉ phủ A không được coi là đủ cả hai.
    whole = [row for row in rows if all(_share(topic(subject), row) >= COVER for subject in subjects)]
    if whole:
        return whole
    # Each subject then has its own row, and every one must be found. / Khi đó mỗi chủ đề có hàng riêng, và phải tìm được đủ mọi chủ đề.
    found = [rows_about(kho, scope, subject, kind) for subject in subjects]
    return list({row["id"]: row for group in found for row in group}.values()) if all(found) else []


def _table(row):
    """The table a row belongs to, the same across pages. / Bảng chứa hàng, giữ nguyên khi bảng nối trang."""
    evidence = region(row)
    return row["version"], evidence.get("table_id") or evidence.get("parent_id")


def only_listed(items, rows, question):
    """Without the other rows of a table whose row about the subject is known: their people and times belong to other subjects.
    Bỏ các hàng khác của bảng đã biết hàng nêu đúng chủ đề: người và giờ ở các hàng đó thuộc chủ đề khác."""
    by_id, tables = {item["id"]: item for item in items}, {_table(row) for row in rows}
    leading = [by_id[row["id"]] for row in rows if row["id"] in by_id]
    if not leading or SEVERAL.search(document_words(question)):
        return items
    kept = {member["id"] for item in leading for member in with_owners(item, by_id)}
    others = [item for item in items if item["id"] in kept or item.get("kind") != "table_row" or _table(item) not in tables]
    return [*leading, *(item for item in others if item not in leading)]


def companions(kho, scope, question, doc):
    """Other readable documents whose table lists the subject of the named one. / Tài liệu khác được đọc có bảng nêu đúng chủ đề của tài liệu được gọi tên."""
    others = {vid: row for vid, row in scope.items() if row["doc"] != doc}
    return {others[row["version"]]["doc"] for row in listed_rows(kho, others, question)}
