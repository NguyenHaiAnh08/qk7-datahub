"""Answer every point that follows a lead-in ending with ':' ("Thứ nhất…", "Quan điểm thứ hai…", "(1)…", "a)…", "-…").
Trả lời đủ mọi ý theo sau câu dẫn kết thúc bằng ':' ("Thứ nhất…", "Quan điểm thứ hai…", "(1)…", "a)…", "-…").

Points are read from the lead-in's own section, or from the next section when the lead-in closes its own.
The first marker style met is the top level; lines with other markers or none belong to the point above them.
When the answer leaves out a point's opening line, the block is rebuilt in document order: the lead-in, then
per point the model's own sentence about it, or else the point's verbatim opening statement.
Các ý được đọc trong mục của câu dẫn, hoặc ở mục sau khi câu dẫn là câu cuối của mục.
Kiểu đánh dấu gặp đầu tiên là cấp trên cùng; dòng có kiểu khác hoặc không dấu thuộc về ý phía trên.
Khi câu trả lời bỏ sót dòng mở đầu của ý nào, khối được dựng lại theo thứ tự tài liệu: câu dẫn, rồi mỗi ý
dùng câu model viết riêng cho ý đó, nếu không có thì dùng nguyên văn câu mở đầu của ý.
"""
import json
import re

from claim_support import STATEMENTS, canonical, continues
from query_helpers import SOURCE_CODE, content_terms, document_words
from list_items import joins, leads as _leads, points as _points
from list_markers import split_marker

# A count the question or lead-in announces, e.g. "5 nhóm". / Số lượng câu hỏi hoặc câu dẫn nêu, ví dụ "5 nhóm".
SHARED = 0.6   # Share of a point's words a sentence must hold to tell it. / Tỷ lệ từ của ý mà câu phải chứa để coi là đã nêu ý.
COUNT = re.compile(r"\b(\d{1,2}) (?:nhom|quan diem|nhiem vu|giai phap|noi dung|muc tieu|y|diem|van de)\b")


def _quoted(cid, text):
    """A claim line whose text is its own verbatim quote. / Dòng ý có chữ chính là trích nguyên văn."""
    return _quoted_all([cid], [text])


def _quoted_all(ids, quotes):
    """A claim line whose text is its quotes, one per cited line. / Dòng ý có chữ là các trích dẫn, mỗi dòng được dẫn một câu."""
    return json.dumps({"text": " ".join(quotes), "sources": [{"id": cid, "quote": quote} for cid, quote in zip(ids, quotes)]},
                      ensure_ascii=False)


def _opening(group):
    """(ids, quotes) of a point's opening statement; a sentence a line break cut ("…đạt" | "10%; …") runs on into the
    next line, so a figure is never shown cut from its sentence.
    (mã, trích dẫn) câu mở đầu của ý; câu bị ngắt dòng ("…đạt" | "10%; …") được nối với dòng sau, để số liệu không bao
    giờ bị tách khỏi câu của nó."""
    first = " ".join(group[0][1].split())
    head = STATEMENTS.split(first)[0]
    if head != first or len(group) < 2 or not joins(group[0][1], group[1][1]):
        return [group[0][0]], [head]
    return [group[0][0], group[1][0]], [first, STATEMENTS.split(" ".join(group[1][1].split()))[0]]


def _tells(text, opening):
    """Whether a sentence holds the content of a point's opening, citation or not; its list marker does not count.
    Câu có chứa nội dung câu mở đầu của ý không, bất kể đã dẫn hay chưa; dấu thứ tự của ý không được tính."""
    terms = content_terms(split_marker(opening)[1])
    return len(terms) >= 2 and len(terms & content_terms(text)) >= max(2, SHARED * len(terms))


def _widened(lines, claims, inside, current, cid, opening, make, own_words):
    """(old, new) claim when a model-written sentence already tells the point opening at `cid` and still verifies with
    that opening cited too; None otherwise. The sentence keeps its own words.
    Trả (ý cũ, ý mới) khi câu model tự viết đã nêu ý mở đầu tại `cid` và vẫn qua kiểm chứng khi dẫn thêm câu đó; ngược
    lại trả None. Câu giữ nguyên lời văn của model."""
    for index in inside:
        line, claim = current.get(index, (lines[index], claims[index]))
        # Citing a point is not telling it: the words must be there too. / Dẫn một ý chưa phải là nêu ý: phải có nội dung.
        if not own_words(lines[index], claims[index]) or not _tells(claim[0], opening):
            continue
        if cid in claim[2]:
            return claim, claim   # Told and cited there. / Đã nêu và đã dẫn ở đó.
        try:
            parsed = json.loads(line)
        except ValueError:
            continue
        if not isinstance(parsed, dict) or not isinstance(parsed.get("sources"), list):
            continue
        wider = json.dumps(dict(parsed, sources=[*parsed["sources"], {"id": cid, "quote": opening}]), ensure_ascii=False)
        made = make(wider)
        # Kept only when the model's words survive verification unchanged. / Chỉ giữ khi lời model qua kiểm chứng không đổi.
        if made and cid in made[2] and canonical(SOURCE_CODE.sub("", made[0])) == canonical(SOURCE_CODE.sub("", claim[0])):
            current[index] = (wider, made)
            return claim, made
    return None


def cover_points(kho, prompt_ids, lines, claims, make, question="", own_words=lambda line, claim: False,
                 usable=lambda cid: True):
    """Lines and claims with every listed point answered once, in document order; make(line) verifies a claim line.
    A sentence the model wrote itself (own_words) may answer several points and is kept as one. Only lines `usable`
    allows open a list or are brought in as points.
    Các dòng và ý sau khi mỗi ý liệt kê được trả lời đúng một lần theo thứ tự tài liệu; make(line) xác minh một dòng ý.
    Câu model tự viết (own_words) có thể trả lời nhiều ý và được giữ nguyên một câu. Chỉ dòng `usable` cho phép mới mở
    danh sách hoặc được đưa vào làm ý."""
    prompt, done = set(prompt_ids), set()
    for lead, raw in _leads(kho, prompt) if prompt else []:
        cited = {cid for claim in claims if claim for cid in claim[2]}
        if lead in done:
            continue   # A nested lead-in already answered within an outer list. / Câu dẫn lồng đã trả lời trong danh sách ngoài.
        points = _points(kho, lead, raw, prompt)
        # Only a list the answer is about, and never more points than announced.
        # Chỉ danh sách câu trả lời đang nói đến, và không nhiều ý hơn số đã nêu.
        count = COUNT.search(document_words(question)) or COUNT.search(document_words(raw))
        points = points[:int(count[1])] if count else points
        # A list from a source the answer may not use is not opened, and a point the checks dropped is not brought back.
        # Danh sách từ nguồn câu trả lời không được dùng thì không mở, và ý đã bị các cổng loại thì không đưa trở lại.
        if not usable(lead):
            continue
        points = [group for group in points if all(usable(cid) for cid in _opening(group)[0])]
        block = {lead} | {cid for group in points for cid, _ in group}
        openings = {group[0][0] for group in points}
        # The answer is about the list when it cites the lead-in or two points' openings, not one detail inside a point.
        # Câu trả lời nói về danh sách khi trích câu dẫn hoặc câu mở của hai ý, không phải một chi tiết trong một ý.
        if len(points) < 2 or not (lead in cited or len(cited & openings) >= 2):
            continue
        # Nested lead-ins and the crossed heading belong to this list. / Câu dẫn lồng và tiêu đề vừa vượt qua thuộc danh sách này.
        done |= {cid for cid in prompt if lead <= cid <= max(block)}
        # The block is rebuilt even when complete, so repeated or merged lines give way to one line per point.
        # Khối luôn được dựng lại để các dòng lặp hoặc gộp nhường chỗ cho mỗi ý một dòng.
        inside = [index for index, claim in enumerate(claims) if claim and (lead in claim[2] or set(claim[2]) <= block)]
        at = inside[0] if inside else len(claims)
        # The model's lead line: one citing only the lead-in, else one also carrying facts from outside the list.
        # Dòng dẫn của model: dòng chỉ trích câu dẫn, nếu không thì dòng còn mang dữ kiện ngoài danh sách.
        own_lead = (next((claims[index] for index in inside if claims[index][2] == [lead]), None)
                    or next((claims[index] for index in inside
                             if lead in claims[index][2] and set(claims[index][2]) - block), None)
                    # A model-written sentence citing the lead-in opens the list itself. / Câu model viết có dẫn câu dẫn tự mở danh sách.
                    or next((claims[index] for index in inside
                             if lead in claims[index][2] and own_words(lines[index], claims[index])), None))
        rebuilt = [own_lead or make(_quoted(lead, " ".join(raw.split())))]
        current = {}   # Model sentences whose citations were widened. / Câu model đã được bổ sung nguồn.
        for group in points:
            ids = {cid for cid, _ in group}
            # The model's line for a point may cite its body, e.g. the detail asked about. / Dòng của model cho một ý có thể trích phần thân, ví dụ chi tiết được hỏi.
            own = next((claims[index] for index in inside
                        if set(claims[index][2]) & ids and set(claims[index][2]) <= ids), None)
            told = next((claims[index] for index in inside if group[0][0] in claims[index][2]
                         and len(set(claims[index][2]) & openings) >= 2 and own_words(lines[index], claims[index])
                         and _tells(claims[index][0], group[0][1])), None)
            if not own and told:
                if told not in rebuilt:
                    rebuilt.append(told)
                continue
            opening = STATEMENTS.split(" ".join(group[0][1].split()))[0]
            if not own:
                # The model's own sentence may already tell this point without citing it: cite it there, do not repeat it.
                # Câu model tự viết có thể đã nêu ý này mà chưa dẫn: bổ sung nguồn cho câu đó thay vì lặp lại ý.
                widened = _widened(lines, claims, inside, current, group[0][0], opening, make, own_words)
                if widened:
                    rebuilt = [widened[1] if claim is widened[0] else claim for claim in rebuilt]
                    if widened[1] not in rebuilt:
                        rebuilt.append(widened[1])
                    continue
            rebuilt.append(own or make(_quoted_all(*_opening(group))))
        rebuilt = [claim for claim in rebuilt if claim]
        if len(rebuilt) == 2 and rebuilt[0] is not own_lead and own_words("", rebuilt[1]):
            rebuilt.pop(0)   # One sentence tells the whole list; no lead-in needed. / Một câu đã kể hết danh sách, không cần câu dẫn.
        if rebuilt == [claims[index] for index in inside]:
            continue   # Already one clean line per point. / Đã đủ mỗi ý một dòng gọn.
        # Claims replace the block where it began; a verified claim's text is its own line.
        # Các ý thay khối tại vị trí khối bắt đầu; dòng của ý đã xác minh là chính chữ của ý.
        pairs = [(line, claim) for index, (line, claim) in enumerate(zip(lines, claims)) if index not in inside]
        pairs[at:at] = [(claim[0], claim) for claim in rebuilt]
        lines, claims = [line for line, _ in pairs], [claim for _, claim in pairs]
    return lines, claims
