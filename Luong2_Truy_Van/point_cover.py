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

from claim_support import STATEMENTS
from query_helpers import document_words
from list_markers import heading_like, marker
from section_evidence import noise

POINT_LIMIT = 40   # Chunks read after a lead-in. / Số đoạn đọc sau câu dẫn.
# A count the question or lead-in announces, e.g. "5 nhóm". / Số lượng câu hỏi hoặc câu dẫn nêu, ví dụ "5 nhóm".
COUNT = re.compile(r"\b(\d{1,2}) (?:nhom|quan diem|nhiem vu|giai phap|noi dung|muc tieu|y|diem|van de)\b")


def _following(kho, lead, lead_raw):
    """Content lines after a lead-in: its own section, else the next one without its heading.
    Các dòng nội dung sau câu dẫn: trong mục của nó, nếu không thì mục kế tiếp bỏ dòng tiêu đề."""
    rows = kho.db.execute(
        "SELECT id, raw, json_extract(evidence, '$.section_path') FROM chunks WHERE version="
        "(SELECT version FROM chunks WHERE id=?) AND id>? ORDER BY id LIMIT ?", (lead, lead, POINT_LIMIT)).fetchall()
    path = kho.db.execute("SELECT json_extract(evidence, '$.section_path') FROM chunks WHERE id=?", (lead,)).fetchone()[0]
    own = [row for row in rows[:next((i for i, row in enumerate(rows) if row[2] != path), len(rows))] if not noise(row[1])]
    if own or not rows or not lead_raw.rstrip().endswith(":"):
        # A heading's points lie in its own section only. / Các ý của tiêu đề chỉ nằm trong mục của nó.
        return [(cid, raw) for cid, raw, _ in own]
    run = rows[:next((i for i, row in enumerate(rows) if row[2] != rows[0][2]), len(rows))]
    if heading_like(run[0][1]):
        run = run[1:]   # The new section's heading line. / Dòng tiêu đề của mục mới.
    return [(cid, raw) for cid, raw, _ in run if not noise(raw)]


def _points(kho, lead, lead_raw, prompt):
    """Top-level points after a lead-in, each a list of (id, raw); only those whose opening reached the prompt.
    Các ý cấp trên cùng sau câu dẫn, mỗi ý là danh sách (id, raw); chỉ giữ ý có dòng mở đầu trong prompt."""
    lines = _following(kho, lead, lead_raw)
    top = next((marker(raw) for _, raw in lines if marker(raw)), None)
    groups = []
    for cid, raw in lines:
        style = marker(raw)
        if style == top:
            groups.append([(cid, raw)])
        elif groups and style and raw.rstrip().endswith(":"):
            break   # Another list starts. / Một danh sách khác bắt đầu.
        elif groups:
            groups[-1].append((cid, raw))
    return [group for group in groups if group[0][0] in prompt]


def _quoted(cid, text):
    """A claim line whose text is its own verbatim quote. / Dòng ý có chữ chính là trích nguyên văn."""
    return json.dumps({"text": text, "sources": [{"id": cid, "quote": text}]}, ensure_ascii=False)


def _leads(kho, prompt):
    """Prompt lines that announce a list: ending with ':' or a section's heading line.
    Các dòng trong prompt báo trước một danh sách: kết thúc bằng ':' hoặc là dòng tiêu đề của mục."""
    rows = kho.db.execute(
        "SELECT c.id, c.raw, json_extract(c.evidence, '$.section_path'), (SELECT json_extract(p.evidence, '$.section_path') "
        "FROM chunks p WHERE p.version=c.version AND p.id<c.id ORDER BY p.id DESC LIMIT 1) FROM chunks c "
        f"WHERE c.id IN ({','.join('?' * len(prompt))}) ORDER BY c.id", list(prompt)).fetchall()
    return [(cid, raw) for cid, raw, path, before in rows
            if raw.rstrip().endswith(":") or (path not in (None, "[]") and path != before and heading_like(raw))]


def cover_points(kho, prompt_ids, lines, claims, make, question=""):
    """Lines and claims with every listed point answered once, in document order; make(line) verifies a claim line.
    Các dòng và ý sau khi mỗi ý liệt kê được trả lời đúng một lần theo thứ tự tài liệu; make(line) xác minh một dòng ý."""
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
                             if lead in claims[index][2] and set(claims[index][2]) - block), None))
        rebuilt = [own_lead or make(_quoted(lead, " ".join(raw.split())))]
        for group in points:
            ids = {cid for cid, _ in group}
            # The model's line for a point may cite its body, e.g. the detail asked about. / Dòng của model cho một ý có thể trích phần thân, ví dụ chi tiết được hỏi.
            own = next((claims[index] for index in inside
                        if set(claims[index][2]) & ids and set(claims[index][2]) <= ids), None)
            rebuilt.append(own or make(_quoted(group[0][0], STATEMENTS.split(" ".join(group[0][1].split()))[0])))
        rebuilt = [claim for claim in rebuilt if claim]
        if rebuilt == [claims[index] for index in inside]:
            continue   # Already one clean line per point. / Đã đủ mỗi ý một dòng gọn.
        # Claims replace the block where it began; a verified claim's text is its own line.
        # Các ý thay khối tại vị trí khối bắt đầu; dòng của ý đã xác minh là chính chữ của ý.
        pairs = [(line, claim) for index, (line, claim) in enumerate(zip(lines, claims)) if index not in inside]
        pairs[at:at] = [(claim[0], claim) for claim in rebuilt]
        lines, claims = [line for line, _ in pairs], [claim for _, claim in pairs]
    return lines, claims
