"""Join verified source statements into prose grouped by document and heading.
Ghép các câu nguồn đã xác minh thành văn xuôi, nhóm theo tài liệu và đề mục.

Only connective words and source labels are added; statement wording stays as verified.
Chỉ thêm từ nối và nhãn nguồn; chữ của câu nguồn giữ nguyên như đã xác minh.
"""
import json
import re
from pathlib import Path

from list_markers import marker
from question_types import LISTING

MARKS = re.compile(r"((?:\s*\[\d+\])+)\s*$")
BULLET = re.compile(r"^\s*(?:[-–+•*]|[a-zđ][.)]|\d{1,2}[.)])\s+", re.I)
INNER_BULLET = re.compile(r"([:;])\s+[-–+•*]\s+")
ADDRESS = re.compile(r"^(?:thưa\s+)?đồng chí\s*,\s*", re.I)   # Salutation the model repeats. / Lời thưa model lặp lại.
VAGUE_NOTE = ("Câu hỏi còn khá chung; đồng chí có thể nêu rõ tài liệu hoặc nội dung cần hỏi "
              "để nhận câu trả lời sát hơn.")


def short_name(name):
    """File name without extension and leading numbering. / Tên tệp bỏ phần mở rộng và số thứ tự đầu."""
    stem = Path(str(name or "")).stem
    return re.sub(r"^\s*\d+(?:[.,]\d+)*[.,]\s+", "", stem).strip() or stem


def sentence(text, close="."):
    """One clean sentence with its citation marks at the end. / Một câu gọn, dấu trích dẫn ở cuối."""
    match = MARKS.search(text)
    marks = match[1].strip() if match else ""
    body = text[:match.start()] if match else text
    body = INNER_BULLET.sub(r"\1 ", BULLET.sub("", " ".join(body.split())))
    body = ADDRESS.sub("", body).rstrip(" ;:,")
    body = body[:1].upper() + body[1:]
    if body and not body.endswith((".", "?", "!", "…")):
        body += close
    return (body + (" " + marks if marks else "")) if body else ""


def _label(item, documents, headings):
    """Source label for a group, only as specific as needed. / Nhãn nguồn của nhóm, chỉ cụ thể vừa đủ."""
    heading = (item.get("heading") or "").strip().rstrip(":")
    # A bare number such as "5." or "II." says nothing to the reader. / Đề mục chỉ là số như "5.", "II." không có nghĩa với người đọc.
    heading = "" if re.fullmatch(r"[\dIVXLC.,)\s-]*", heading) else heading
    part = f"phần “{heading}”" if heading and headings > 1 else ""
    if documents > 1:
        return f"Theo {short_name(item.get('doc'))}" + (f", {part}" if part else "") + ": "
    return f"Ở {part}: " if part else ""


def claim_item(claim, text, rows):
    """Composer input from a verified claim and its publication rows. / Đầu vào bộ ghép từ ý đã xác minh và các hàng công bố."""
    row = rows.get(claim[2][0], {}) if claim[2] else {}
    evidence = json.loads(row.get("evidence") or "{}") if row else {}
    # A table row keeps its column titles so it can read as "Title: value". / Dòng bảng giữ tiêu đề cột để đọc thành "Tiêu đề: giá trị".
    header = [c.get("text", "") for c in sorted(evidence.get("table_header", []), key=lambda c: c.get("column", 0))
              ] if evidence.get("kind") == "table_row" else []
    return dict(text=text, version=row.get("version") if row else None,
                doc=next(iter(claim[1].values()))[1], heading=evidence.get("heading"), header=header)


def table_sentence(text, header):
    """'a | b' under titles 'A', 'B' becomes 'A: a; B: b.' / Dòng 'a | b' dưới tiêu đề 'A', 'B' thành 'A: a; B: b.'"""
    marks = MARKS.search(text)
    body = text[:marks.start()] if marks else text
    cells = [cell.strip() for cell in body.rstrip(" .").split(" | ")]
    if not header or len(cells) != len(header) or len(cells) < 2:
        return text
    # The row-number column adds nothing to a sentence. / Cột số thứ tự không có ý nghĩa trong câu.
    pairs = [f"{title}: {cell}" for title, cell in zip(header, cells)
             if title.strip() and cell and title.strip().upper() not in ("TT", "STT")]
    return "; ".join(pairs) + "." + (" " + marks.group().strip() if marks else "")


def soften(text):
    """Lowercase the first letter unless it starts a proper name or an upper-case title.
    Viết thường chữ đầu trừ khi là tên riêng hoặc chức danh viết hoa."""
    words = text.split(maxsplit=2)
    if (len(words) > 1 and words[1][:1].isupper()) or (words and len(words[0]) > 1 and words[0].isupper()):
        return text
    return text[:1].lower() + text[1:]


def _listed(group):
    """Statements joined as prose; those after a lead-in become one line each.
    Các câu ghép thành văn xuôi; các câu sau câu dẫn thành từng dòng riêng."""
    out, listing = [], False
    for item in group:
        if item.get("lead") and not listing:
            out.append(("\n" if out else "") + item["text"])
            listing = True
        elif item.get("lead"):
            # A point titled with ':' inside the list closes as a sentence. / Ý có tiêu đề kết thúc ':' trong danh sách đóng thành câu.
            out.append("\n- " + re.sub(r":(\s*(?:\[\d+\])*)$", r".\1", item["text"]))
        elif item.get("point"):
            # A marked point starts its own line even without a lead-in. / Ý có dấu đánh số xuống dòng riêng dù không có câu dẫn.
            out.append(("\n- " if out else "- ") + item["text"])
            listing = True
        else:
            out.append(("\n- " if listing else " " if out else "") + item["text"])
    return "".join(out)


def compose(items, kinds=()):
    """Paragraphs of prose; one per source group when sources differ. / Các đoạn văn; mỗi nhóm nguồn một đoạn khi nguồn khác nhau.

    items: dicts with text (citation-numbered statement), version, doc and heading.
    items: dict gồm text (câu đã đánh số trích dẫn), version, doc và heading.
    """
    if any("\n" in item["text"] for item in items):
        # Statements under presentation headings keep their layout. / Ý dưới tiêu đề trình bày giữ nguyên bố cục.
        return [item["text"] for item in items]
    primary = kinds[0] if kinds else "detail"
    listing = bool(set(kinds) & LISTING)
    # A lead-in ending with ':' keeps its colon in a list answer. / Câu dẫn kết thúc bằng ':' giữ dấu hai chấm khi trả lời liệt kê.
    leads = [listing and MARKS.sub("", item["text"]).rstrip().endswith(":") for item in items]
    items = [dict(item, lead=lead, point=listing and bool(marker(ADDRESS.sub("", item["text"]))), text=sentence(table_sentence(item["text"], item.get("header")), ":" if lead else "."))
             for item, lead in zip(items, leads)]
    items = [item for item in items if item["text"]]
    if not items:
        return []
    groups = {}
    # A list announced in one section may continue in the next: group it by document only.
    # Danh sách báo ở mục này có thể tiếp ở mục sau: chỉ nhóm theo tài liệu.
    by_document = any(item["lead"] for item in items)
    for item in items:
        heading = "" if by_document else (item.get("heading") or "").strip()
        groups.setdefault((item.get("version"), heading), []).append(item)
    ordered = list(groups.values())
    if primary in ("numeric", "temporal"):
        # The group holding the asked figure or date comes first. / Nhóm chứa số hoặc mốc được hỏi đứng đầu.
        ordered.sort(key=lambda group: not any(re.search(r"\d", re.sub(r"\[\d+\]", "", i["text"])) for i in group))
    documents = len({group[0].get("version") for group in ordered})
    headings = len(ordered)
    paragraphs = []
    for group in ordered:
        label = _label(group[0], documents, headings) if headings > 1 else ""
        text = _listed(group)
        paragraphs.append(label + (soften(text) if label.startswith("Ở") else text))
    if primary == "vague" and headings > 1:
        paragraphs.append(VAGUE_NOTE)
    return paragraphs
