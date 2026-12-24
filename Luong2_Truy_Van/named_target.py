"""Check that the document a question names is really among the readable ones before its neighbours are used as evidence.
Kiểm tra văn bản mà câu hỏi gọi tên có thật trong phần được đọc, trước khi dùng văn bản gần chủ đề làm bằng chứng.

A number is compared character by character: 6258 is absent even when 6256 is stored. Look-alike spellings (625G) only help
to find a candidate and are reported as unconfirmed.
Số hiệu được so từng ký tự: 6258 vắng mặt dù kho có 6256. Cách viết giống nhau (625G) chỉ giúp tìm ứng viên và được báo là
chưa xác nhận.
"""
import json
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass, field

from Luong2_Truy_Van.query_repair import edits, fold, unmarked
from query_helpers import document_words, name_numbers

KINDS = r"nghi quyet|ket luan|quyet dinh|quy dinh|thong tu|nghi dinh|ke hoach|chi thi|huong dan|thong bao|cong van|to trinh|van ban"
SIGNS = r"(?:nq|q[dđ]|kl|tt|n[dđ]|kh|ct|tb|h[dđ]|cv|qc|ttr|bc|vbhn|l)"
# "24-NQ/TW", "6256/QĐ-BQP", "103/2022/NĐ-CP". / Số hiệu có ký hiệu loại văn bản.
CODE = re.compile(rf"(?<![\w/.,-])(\w*\d\w*)\s*(?:/\s*(\d{{4}})\s*)?[-/]\s*({SIGNS})\b(?:\s*[-/]\s*\w+)*", re.I)
# "Quyết định số 6256", "Quyết định 6256": a kind followed by a number. / Loại văn bản đi kèm số.
NUMBERED = re.compile(rf"\b(?:{KINDS}) (?:so (\d+)|(\d{{3,}}))\b")
# The subject runs from the kind to the first word that starts the question itself. / Chủ đề kéo từ loại văn bản tới từ mở đầu phần hỏi.
SUBJECT = re.compile(rf"\b(?:{KINDS}|chuyen de|de an)(?: so \S+)? (?:ve )?(?!moi\b)((?:(?!\b(?:den|la|co|neu|de ra|dat ra|xac dinh|do|gom|bao|nao|gi|ai|yeu cau|"
                     rf"cho biet|cho|noi|nhan|chi ra|dua ra|khang dinh|tu|duoc|bi|phai|se|trong|theo|tai|thi|nay|do|tren|hay|{KINDS}|chuyen de|di vao|thay the|dien ra|phan cong|danh gia|ban hanh|thuoc|giu|coi|tung|ban ve|the nao|the hien|khac|nham|muon|huong toi|toi|vao|lam co so|voi)\b)\w+ ?){{3,14}})")
# The one-word stops above, as really spelled: "tải", "đô thị", "đầu tư" must not end a subject. / Các từ dừng đơn ở trên viết đủ dấu: "tải", "đô thị", "đầu tư" không được cắt chủ đề.
SPELLED = set("""đến là có nếu do gồm bao nào gì ai cho nói nhận nhấn tự từ được bị phải sẽ trong theo tại thì thi này đó trên hay thuộc giữ coi
từng khác nhằm muốn tới tôi vào với""".split())
FILLER = set("ve va cac nhung cua viec tiep tuc mot so noi dung".split())
TITLED, MENTIONED = .5, .75
OPENING = 12   # Lines read from page one. / Số dòng đọc ở trang một.
# Labelled documents returned to their subject in 10–25% of passages, other documents in at most 8%. / Tài liệu đúng nhắc chủ đề ở 10–25% số đoạn, tài liệu khác tối đa 8%.
DEVOTED, DEVOTED_ROWS = .09, 4


@dataclass
class Target:
    """What the question names and which readable versions carry it. / Điều câu hỏi gọi tên và các phiên bản được đọc có nó."""
    label: str = ""
    status: str = "none"      # none | present | lookalike | mentioned | absent
    versions: set = field(default_factory=set)
    subject: tuple = ()

    @property
    def absent(self):
        return self.status == "absent"


def codes(question):
    """[(number, year, sign)] named in the question. / Các số hiệu có trong câu hỏi."""
    return [(fold(m[1]), m[2], fold(m[3])) for m in CODE.finditer(question)]


def _versions_with(kho, scope, phrases):
    """Versions whose text holds one of the phrases exactly. / Phiên bản có đúng một trong các cụm."""
    table = "search_fields" if getattr(kho, "field_search", False) else "search"
    match = " OR ".join(f'"{phrase}"' for phrase in dict.fromkeys(phrases))
    return {row[0] for row in kho.db.execute(
        f"""SELECT DISTINCT c.version FROM {table} JOIN chunks c ON c.id={table}.rowid WHERE {table} MATCH ?
            AND c.version IN (SELECT value FROM json_each(?))""", (match, json.dumps(list(scope))))}


def _by_number(kho, scope, number, year, sign):
    """Versions carrying a number in their text, metadata or file name. / Phiên bản có số hiệu trong nội dung, metadata hoặc tên tệp."""
    signs = {sign, sign.replace("d", "đ"), sign.replace("đ", "d")} if sign else {""}
    found = _versions_with(kho, scope, [" ".join(filter(None, (number, year, s))) for s in signs])
    for vid, row in scope.items():
        if number.isdigit() and number.lstrip("0") in name_numbers(row.get("name", "")):
            found.add(vid)
    return found


def _titles(kho, scope):
    """Words naming each version: file name, aliases and the subject block of its first page. / Chữ gọi tên từng phiên bản."""
    names = {}
    for vid, row in scope.items():
        aliases = json.loads(row.get("metadata") or "{}").get("aliases") or ()
        names[vid] = " ".join([str(row.get("name") or ""), *map(str, aliases if isinstance(aliases, list) else ())])
    for vid, raw in kho.db.execute(
            """SELECT version,raw FROM chunks WHERE version IN (SELECT value FROM json_each(?)) AND page=1
               AND json_extract(evidence,'$.block_role')='subject'""", (json.dumps(list(scope)),)):
        names[vid] += " " + raw
    return {vid: set(document_words(text).split()) for vid, text in names.items()}


def _opened(kho, scope, words):
    """Versions whose first lines, tables aside, name the subject: scans often lack a marked subject block.
    Phiên bản có những dòng đầu (không tính bảng) nêu chủ đề: bản scan thường không có khối trích yếu được đánh dấu."""
    rows = kho.db.execute(
        """SELECT version,raw FROM (SELECT version,raw,evidence,row_number() OVER (PARTITION BY version ORDER BY id) AS place FROM chunks
           WHERE version IN (SELECT value FROM json_each(?)) AND page=1) WHERE place<=? AND instr(evidence,'"table_row"')=0""",
        (json.dumps(list(scope)), OPENING))
    return {vid for vid, raw in rows if share(words, set(document_words(raw).split())) >= MENTIONED}


def _devoted(kho, scope, words):
    """Versions that keep returning to the subject, though their title does not say it. / Phiên bản nhắc chủ đề xuyên suốt dù tên không nêu."""
    if not getattr(kho, "field_search", False):
        return set()
    allowed, matched = json.dumps(list(scope)), Counter()
    for word in set(words):
        # The index narrows the candidates; "đ" is a separate letter there. / Chỉ mục thu hẹp ứng viên; ở đó "đ" là chữ riêng.
        forms = f'body:("{word}" OR "đ{word[1:]}")' if word[0] == "d" and len(word) > 1 else f'body:"{word}"'
        matched.update(cid for cid, in kho.db.execute("SELECT rowid FROM search_fields WHERE search_fields MATCH ?", (forms,)))
    likely = [cid for cid, count in matched.items() if count >= MENTIONED * len(set(words))]
    held = Counter(vid for vid, raw in kho.db.execute(
        """SELECT version,raw FROM chunks WHERE id IN (SELECT value FROM json_each(?))
           AND version IN (SELECT value FROM json_each(?))""", (json.dumps(likely), allowed))
        if share(words, set(document_words(raw).split())) >= MENTIONED)
    total = dict(kho.db.execute("SELECT version,count(*) FROM chunks WHERE version IN (SELECT value FROM json_each(?)) GROUP BY version", (allowed,)))
    return {vid for vid, count in held.items() if count >= DEVOTED_ROWS and count >= DEVOTED * total[vid]}


def share(words, text_words):
    """Part of the subject found in a text. / Phần chủ đề có trong một đoạn chữ."""
    return len(set(words) & text_words) / len(set(words)) if words else 0.0


def _readable(question):
    """The folded question, with "_" after a word that only looks like a stop word once its marks are gone.
    Câu hỏi đã bỏ dấu, thêm "_" sau chữ chỉ giống từ dừng khi mất dấu."""
    if unmarked(question):
        return document_words(question)
    stops = {document_words(word) for word in SPELLED}
    words = re.findall(r"\w+", unicodedata.normalize("NFC", question).casefold())
    return " ".join(folded + "_" * (folded in stops and word not in SPELLED and not word.isascii()) for word in words for folded in [document_words(word)])


def resolve(kho, scope, question):
    """Locate the named document; a question naming none is left alone. / Định vị văn bản được gọi tên; câu không gọi tên thì giữ nguyên."""
    if not scope:
        return Target()
    named = codes(question)
    folded = document_words(question)
    if not named:
        named = [(m[1] or m[2], None, "") for m in NUMBERED.finditer(folded)]
    if named:
        found, near = set(), set()
        for number, year, sign in named:
            exact = _by_number(kho, scope, number, year, sign)
            found |= exact
            if not exact:
                for other in edits(number):
                    near |= _by_number(kho, scope, other, year, sign)
        label = " / ".join("-".join(filter(None, code)) for code in named)
        return Target(label, "present" if found else "lookalike" if near else "absent", found or near)
    match = SUBJECT.search(_readable(question))
    words = tuple(word for word in (match[1].replace("_", "").split() if match else ()) if word not in FILLER)
    if len(set(words)) < 4:
        return Target()
    held = {vid for vid, name in _titles(kho, scope).items() if share(words, name) >= TITLED}
    held = held or _opened(kho, scope, words) or _devoted(kho, scope, words)
    # Without the document itself, only passages naming the subject may speak for it. / Khi không có chính văn bản đó, chỉ đoạn nêu đúng chủ đề mới được dùng.
    return Target(" ".join(words), "present" if held else "mentioned", held, words)


def admissible(target, rows):
    """Evidence rows allowed for this target, in order. / Các đoạn được dùng làm bằng chứng cho đích này, giữ thứ tự."""
    if target.absent:
        return []
    if target.status != "mentioned":
        return rows
    return [row for row in rows if share(target.subject, set(document_words(
        " ".join([str(row.get("text") or row.get("raw") or ""), *(link["text"] for link in row.get("row_links", ()))])).split())) >= MENTIONED]
