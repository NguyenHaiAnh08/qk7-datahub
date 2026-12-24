"""Close the gaps left in the planned evidence, before the prompt is packed.
Bù phần còn thiếu trong bằng chứng đã sắp xếp, trước khi đóng gói prompt.

Three gaps are recognised, each from the evidence itself:
- a lead-in about the question announces a list and some of its points were not found;
- the question asks for the n-th point of a counted group, and only the group's title carries that name;
- a part of the question has no passage at all, or none holding the number, time or person it asks for.
Nhận ra ba kiểu thiếu, đều dựa trên chính bằng chứng:
- câu dẫn đúng nội dung hỏi báo trước một danh sách nhưng còn ý chưa tìm thấy;
- câu hỏi cần ý thứ n của một nhóm có đếm, và chỉ tiêu đề của nhóm mang tên đó;
- một vế chưa có đoạn nào, hoặc chưa đoạn nào có con số, thời gian hay người được hỏi.
The rows come from `supplement`, so rights, versions and merged cells are checked there.
Các đoạn đều lấy qua `supplement`, nên quyền, phiên bản và ô gộp được kiểm tại đó.
"""
import re

from claim_support import continues
from evidence_supplement import asked_values, supplement
from list_markers import heading_like, marker
from query_helpers import content_terms, document_words
from reference_evidence import HITS, NUMBER, ORDINAL, SKIP, VERSIONS, WORDS, references
from section_evidence import noise
from table_lookup import COVER, SEVERAL
from table_relations import keep_together

SPAN = 40           # Chunks read after a lead-in. / Số đoạn đọc sau câu dẫn.
GROUP_SPAN = 160    # Chunks read after the title of a counted group. / Số đoạn đọc sau tiêu đề của nhóm có đếm.
BODY = 10           # Lines kept of the n-th point. / Số dòng giữ của ý thứ n.
ABOUT = .5          # A lead-in must hold half of the question's words. / Câu dẫn phải có ít nhất nửa số từ của câu hỏi.
# Asking for the parts themselves. / Hỏi chính các phần của văn bản.
PARTS = re.compile(r"\b(?:noi dung|phan|muc|van de)(?: \w+){0,2} (?:nao|gi)\b")
SHARE = 2           # New passages take at most this fraction (1/n) of the evidence budget. / Phần mới dùng tối đa 1/n ngân sách bằng chứng.


def _lines(item):
    """The rows an item puts in the prompt: itself, or every row joined with it. / Các đoạn một mục đưa vào prompt: chính nó, hoặc mọi đoạn ghép cùng."""
    return item.get("same_row") or [item]


def _order(raw, style):
    """Position a marker states: 2 for "2.", "(2)", "Hai là", "Thứ hai", "b)"; None for a dash.
    Vị trí mà dấu mở đầu nêu: 2 cho "2.", "(2)", "Hai là", "Thứ hai", "b)"; None cho gạch đầu dòng."""
    if style in ("number", "paren"):
        return int(re.search(r"\d+", raw)[0])
    words = document_words(raw[:60]).split()
    if style == "spoken":
        return WORDS.get(words[0])
    if style == "ordinal":
        return WORDS.get(words[words.index("thu") + 1])
    return ord(words[0]) - ord("a") + 1 if style == "alpha" else None


def _after(kho, version, cid, span):
    """(id, text) of the lines after a chunk, noise removed. / (id, chữ) của các dòng sau một đoạn, đã bỏ nhiễu."""
    return [(row[0], row[1]) for row in kho.db.execute(
        "SELECT id, raw FROM chunks WHERE version=? AND id>? ORDER BY id LIMIT ?", (version, cid, span)) if not noise(row[1])]


def _announced(kho, version, lead, question):
    """(IDs of the points right after a lead-in, whether they are the whole list): their opening lines and the lines those run on to.
    (ID các ý ngay sau câu dẫn, đó có phải trọn danh sách): dòng mở đầu mỗi ý và phần câu bị ngắt dòng của nó."""
    lines = _after(kho, version, lead, SPAN)
    style = marker(lines[0][1]) if lines else None
    if not style:
        return [], False
    found, last, before, titles, bodies = [], 0, "", [], set()
    for cid, raw in lines:
        if marker(raw) == style:
            place = _order(raw, style)
            # "Một là" again, or a jump, belongs to another list. / Gặp lại "Một là" hoặc nhảy số là danh sách khác.
            if place is not None and place != last + 1:
                break
            last, opening = place, True
            titles.append((cid, raw))
        elif not (opening := opening and continues(before, raw)) and style == "dash":
            break    # Nothing tells where a dashed list resumes. / Không có gì cho biết danh sách gạch đầu dòng nối tiếp ở đâu.
        if opening:
            found.append(cid)
        else:
            bodies.add(len(titles))
        before = raw
    named = _named_sections(titles, question) if bodies >= set(range(1, len(titles))) else []
    return (named, False) if named else (found, True)


def _named_sections(titles, question):
    """Sections of an outline that the question names; [] when these titles are the answer themselves.
    An outline's other sections answer another question, so they must not enter as points of this list.
    Các mục của một mục lục mà câu hỏi gọi tên; [] khi chính các tiêu đề này là câu trả lời. Các mục còn lại trả lời câu hỏi
    khác, nên không được đưa vào như các ý của danh sách này."""
    if len(titles) < 2 or not all(heading_like(raw) for _, raw in titles) or PARTS.search(document_words(question)):
        return []
    asked, words = content_terms(question), {cid: content_terms(raw) for cid, raw in titles}
    own = {cid: held.difference(*(other for key, other in words.items() if key != cid)) for cid, held in words.items()}
    return [cid for cid, held in own.items() if held and len(held & asked) >= min(2, len(held))]


def _nth(kho, checked, question):
    """IDs of the n-th point of the counted group the question names ("nhóm nhiệm vụ thứ 7" of "Chín nhóm nhiệm vụ"); []
    when a passage already carries that label, or no list counts up to the number its title states.
    ID các dòng của ý thứ n trong nhóm có đếm mà câu hỏi gọi tên ("nhóm nhiệm vụ thứ 7" của "Chín nhóm nhiệm vụ"); [] khi đã
    có đoạn mang đúng nhãn đó, hoặc không danh sách nào đếm đủ số mà tiêu đề của nó nêu."""
    asked = ORDINAL.findall(document_words(question))
    labels = references(question) if asked else ()
    if not asked or any(label.search(document_words(line["text"])) for item in checked for line in _lines(item) for label in labels):
        return []
    noun, number = asked[0]
    noun = re.split(rf"\b(?:{'|'.join(SKIP)})\b", noun)[-1].strip()
    counted, wanted = re.compile(rf"\b({NUMBER})\s+{noun}\b"), _value(number)
    names = {item["version"]: item["doc"] for item in checked[:HITS]}
    best, terms = (0, []), content_terms(question)
    for version in list(names)[:VERSIONS] if noun else ():
        for cid, raw in _after(kho, version, 0, -1):
            title = document_words(raw)
            count = counted.search(title)
            if not count or _value(count[1]) < wanted or not (heading_like(raw) or raw.rstrip().endswith(":")):
                continue
            # The name of the document tells two groups of the same title apart. / Tên tài liệu phân biệt hai nhóm trùng tiêu đề.
            score = len(terms & set(f"{title} {document_words(names[version])}".split()))
            if score > best[0] and (body := _point(_after(kho, version, cid, GROUP_SPAN), wanted, _value(count[1]))):
                best = score, body
    return best[1]


def _value(word):
    return int(word) if word.isdigit() else WORDS[word]


def _point(lines, wanted, count):
    """IDs of the `wanted`-th of the `count` points opening at the first line; [] when the list is shorter.
    ID các dòng của ý thứ `wanted` trong `count` ý mở ở dòng đầu; [] khi danh sách ngắn hơn."""
    style = marker(lines[0][1]) if lines else None
    if style in (None, "dash"):
        return []
    titled, last, body = heading_like(lines[0][1]), 0, []
    for cid, raw in lines:
        # Points inside a point are numbered too; a list of titles goes on only with a title. / Trong mỗi ý cũng có đánh số; danh sách tiêu đề chỉ tiếp tục bằng một tiêu đề.
        if marker(raw) == style and _order(raw, style) == last + 1 and heading_like(raw) == titled:
            last += 1
        if last == wanted:
            body.append(cid)
    return body[:BODY] if last >= count else []


def _open_parts(kho, checked, evidence_by_part):
    """Parts without a passage, or whose passages lack the typed value asked for. / Các vế chưa có đoạn nào, hoặc các đoạn thiếu giá trị được hỏi."""
    held = {item["id"]: " ".join(line["text"] for line in _lines(item)) for item in checked}
    found = []
    for part, items in evidence_by_part.items():
        if getattr(kho, "part_status", {}).get(part, {}).get("status") == "absent":
            continue
        texts = [held[cid] for cid in items if cid in held]
        if not texts or not all(any(re.search(value, text) for text in texts) for value in asked_values(part)):
            found.append(part)
    return found


def fill_gaps(kho, models, checked, evidence_by_part, question, budget):
    """`checked` with the missing passages in place, and `evidence_by_part` told about them.
    `checked` đã thêm các đoạn còn thiếu đúng chỗ; `evidence_by_part` được cập nhật theo."""
    # Without the field index the second search has nothing better to read. / Không có chỉ mục trường thì lượt tìm thêm không đọc được gì hơn.
    if not checked or not evidence_by_part or not getattr(kho, "field_search", False):
        return checked
    held, terms = {line["id"] for item in checked for line in _lines(item)}, content_terms(question)
    lists, exact = {}, []
    if SEVERAL.search(document_words(question)):
        for item in checked:
            shares = {line["id"]: len(terms & content_terms(line["text"])) / max(1, len(terms))
                      for line in _lines(item) if line["text"].rstrip().endswith(":")}
            told = {lead: _announced(kho, item["version"], lead, question) for lead, share in shares.items() if share >= ABOUT}
            if points := [cid for ids, _ in told.values() for cid in ids]:
                lists[item["id"]] = points
                # The question repeated as a lead-in: this list is the answer. / Câu dẫn nhắc lại gần đủ câu hỏi: danh sách này là câu trả lời.
                exact += [item["id"]] if any(whole and shares[lead] >= COVER for lead, (_, whole) in told.items()) else []
    named = _nth(kho, checked, question)
    points = list(dict.fromkeys(cid for ids in (named, *lists.values()) for cid in ids if cid not in held))
    first = next(iter(evidence_by_part))
    asks = {part: [] for part in _open_parts(kho, checked, evidence_by_part)}
    if points:
        # A list belongs to the part that found its lead-in. / Danh sách thuộc về vế đã tìm ra câu dẫn của nó.
        asks[next((part for part, items in evidence_by_part.items() if items.keys() & lists.keys()), first)] = points
    fresh = {}
    if asks:
        more = supplement(kho, models, list(asks), list(held), budget=budget // SHARE, wanted=asks)
        fresh = {item["id"]: item for item in more.items}
        for part, state in more.parts.items():
            evidence_by_part.setdefault(part, {}).update({cid: fresh[cid] for cid in state["ids"]})
    if not fresh and not exact:
        return checked
    every, placed = {**{item["id"]: item for item in checked}, **fresh}, {}

    def place(cid, focus):
        if cid in every:    # Rows joined to another item come with it. / Đoạn ghép vào mục khác thì đi cùng mục đó.
            placed.setdefault(cid, dict(every[cid], focus=focus) if cid in fresh else every[cid])

    # The packer cuts from the end: the named point and the list asked for lead; in other lists only the new points move in
    # behind the lead-in, and the rest follows the answer material. / Bộ đóng gói cắt từ cuối: ý được gọi tên và danh sách
    # được hỏi đứng đầu; ở danh sách khác chỉ các ý mới chen vào sau câu dẫn, phần còn lại đi sau chất liệu trả lời.
    for cid in [*named, *(cid for lead in exact for cid in (lead, *lists[lead]))]:
        place(cid, True)
    last = max((index for index, item in enumerate(checked) if item.get("focus")), default=0)
    for index, item in enumerate(checked):
        place(item["id"], item.get("focus"))
        for cid in lists.get(item["id"], ()):
            if cid in fresh:
                place(cid, item.get("focus"))
        if index == last:
            for cid in fresh:
                if cid not in points:
                    place(cid, False)
    for cid in fresh:
        place(cid, False)
    return keep_together(list(placed.values()))
