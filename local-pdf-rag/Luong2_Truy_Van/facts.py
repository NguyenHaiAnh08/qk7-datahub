"""Resolve facts from authorized sources / Lấy dữ kiện từ nguồn còn quyền đọc."""
import re
from table_facts import table_fact
from effective_fact import effective_fact
from administrative_facts import administrative_facts
from focused_facts import focused_facts
from presenter_fact import presenter_fact
from numeric_answer import numeric_answer


def direct_facts(kho, scope, items, question, *, allow_focused=True):
    """Resolve explicit facts with source IDs / Trả dữ kiện rõ ràng kèm ID nguồn."""
    venue = re.search(r"hình thức.*điểm cầu chính", question, re.I)
    broadcast = re.search(r"(?:kênh|phát trực tiếp).*đơn vị.*(?:chỉ đạo|phụ trách).*phát", question, re.I)
    additional = re.search(r"\b(?:khi nào|mấy giờ|ngày nào|vì sao|tại sao|bao nhiêu|mục đích|so sánh)\b", question, re.I)
    if question.count("?") > 1:
        return []
    presenter=presenter_fact(kho,scope,items,question) or numeric_answer(kho,scope,items,question)
    if presenter:return presenter
    if not (venue or broadcast):
        from query_helpers import document_words
        query=document_words(question)
        focused=focused_facts(kho,scope,items,question) if allow_focused else []
        if focused:return focused
        # A referenced document's number/date is not the enclosing document header.
        # Số/ngày của văn bản được nhắc tới không phải số/ngày văn bản chứa nó.
        reference_question=bool(re.search(r"\b(?:nghi quyet|ket luan|van ban so)\b",query) and re.search(r"\b(?:ky hieu|so hieu|ngay nao|ngay thang nam nao)\b",query))
        return (effective_fact(kho, scope, question) or (not reference_question and administrative_facts(kho, scope, question))
                or table_fact(kho, scope, items, question))
    if (venue and broadcast) or additional:
        return []
    facts = {}
    by_version = {}

    def record(values, key, fact):
        """Reject conflicting matches / Không tự chọn dữ kiện đầu khi có mâu thuẫn."""
        if key not in values:
            values[key]=fact
        elif values[key] is not None and values[key][2]!=fact[2]:
            values[key]=None
    for version, page in dict.fromkeys((item["version"], item["page"]) for item in items):
        rows = kho.db.execute(
            "SELECT id, raw FROM chunks WHERE version=? AND page=? ORDER BY id", (version, page)
        ).fetchall()
        title = None
        for i, (cid, raw) in enumerate(rows):
            if re.match(r"^\s*\d+[.)]\s", raw):
                title = cid, re.sub(r"^\s*\d+[.)]\s+", "", raw).strip()
            elif re.match(r"^\s*[IVXLCDM]+[.)]\s", raw):
                title = None
            if not re.match(r"^\s*(?:-\s*Hội nghị trực tiếp|-\s*Chỉ đạo)", raw, re.I):
                continue
            block = [(cid, raw)]
            for next_id, continuation in rows[i+1:i+7]:
                if re.match(r"^\s*(?:[-+*]\s|\d+[.)]\s|[IVXLCDM]+[.)]\s)", continuation):
                    break
                block.append((next_id, continuation))

            def capture(pattern):
                match = re.search(pattern, " ".join(value.strip() for _, value in block), re.I)
                if not match:
                    return None, []
                used, offset = [], 0
                for source, value in block:
                    end = offset + len(value.strip())
                    if offset < match.end() and end > match.start():
                        used.append(source)
                    offset = end + 1
                return match, used

            facts = by_version.setdefault(version, {})
            if venue:
                match, ids = capture(r"Hội nghị\s+(trực tiếp\s+kết hợp\s+trực tuyến[^();]*)\s*\(\s*điểm cầu chính\s+tại\s+([^()]+)\)")
                if match:
                    form = match[1].strip()
                    # Keep source address unchanged / Không tự sửa địa chỉ OCR.
                    location = match[2].strip()
                    record(facts,"venue", (f"Hội nghị tổ chức {form}. Điểm cầu chính đặt tại {location}.",
                                               ids, (form, location)))
            if broadcast:
                match, ids = capture(r"Phát trực tiếp\s+trên\s+([^.;]+)")
                if match and re.match(r"^\s*-\s*Hội nghị", raw, re.I):
                    channels = match[1].strip()
                    record(facts,"channels", (f"Hội nghị được phát trực tiếp trên {channels}.", ids, (channels,)))
                match, ids = capture(r"Chỉ đạo\s+(Đài\s+[^.;]+?)\s+phát trực tiếp\b")
                if match and title and re.match(r"^(?:Ban|Bộ|Cục|Đài|Văn phòng|Ủy ban|Sở)\s", title[1]):
                    unit = title[1]
                    record(facts,"lead", (f"{unit} được giao chỉ đạo phát trực tiếp.", [title[0], *ids], (unit,)))
    keys = ("venue",) if venue else ("channels", "lead")
    versions = [facts for facts in by_version.values() if all(facts.get(key) is not None for key in keys)]
    if len(versions) != 1:
        return []
    selected = [versions[0][key] for key in keys]
    ids = {cid for _, sources, _ in selected for cid in sources}
    return selected if set(kho.chunks(ids, scope)) == ids else []
