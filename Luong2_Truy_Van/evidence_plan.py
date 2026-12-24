"""Shape checked evidence for the question kind before the prompt is packed.
Sắp xếp và bổ sung bằng chứng đã kiểm tra theo dạng câu hỏi trước khi đóng gói prompt."""
import json
import re

from evidence import check_evidence
from query_helpers import document_words, name_numbers
from reference_evidence import reference_items
from section_evidence import FOCUS_HITS, gather_sections, signer_items
from table_lookup import SEVERAL, listed_rows, only_listed
from table_relations import keep_together

SUMMARY_HEADINGS = 10   # Major headings covered by a summary. / Số đề mục lớn một bản tóm tắt bao phủ.
NUMBERED, MAX_NUMBERED = re.compile(r"\s*\((\d{1,2})\)"), 8   # "(2)" and how many missing points may join. / "(2)" và số mục thiếu được bổ sung tối đa.
LEAD_WINDOW = 20        # Chunks searched back for a section lead-in. / Số đoạn tìm ngược để lấy câu dẫn của mục.
BARE = re.compile(r"[\dIVXLC.,)\s-]*")
# A summary of a whole document names the document type. / Tóm tắt cả văn bản nêu loại văn bản.
WHOLE = re.compile(r"\b(?:chuyen de|nghi quyet|ket luan|quyet dinh|ke hoach|quy dinh|van ban|tai lieu|chuong trinh|bao cao)\b")


def _rows(kho, sql, values):
    """Chunk rows as evidence candidates. / Hàng đoạn dưới dạng ứng viên bằng chứng."""
    return [dict(id=r[0], version=r[1], page=r[2], text=r[3]) for r in kho.db.execute(sql, values)]


def _heading(item):
    """A meaningful heading, or ''. / Đề mục có nghĩa, hoặc ''."""
    value = (item.get("heading") or "").strip()
    return "" if BARE.fullmatch(value) else value


def summary_items(kho, checked):
    """Opening statements of each major heading in the best-matching document.
    Câu mở đầu của từng đề mục lớn trong tài liệu khớp nhất."""
    version = checked[0]["version"]
    rows = _rows(kho, "SELECT id, version, page, raw FROM chunks WHERE version=? ORDER BY id", (version,))
    verified, _ = check_evidence(kho, rows) if rows else ([], None)
    chosen, seen = [], set()
    for item in verified:
        heading = _heading(item)
        if heading and heading not in seen and len(item["text"]) > 40:
            seen.add(heading)
            chosen.append(item)
        if len(chosen) >= SUMMARY_HEADINGS:
            break
    return chosen


def _numbered(kho, items):
    """A numbered point brings the points right after it: "(1)" alone would answer a list question with one group of three.
    Một mục đánh số kéo theo các mục ngay sau nó: chỉ có "(1)" thì câu hỏi liệt kê chỉ được trả lời một trong ba nhóm."""
    held, placed, added = {item["id"]: item for item in items}, {}, 0
    for item in items:
        if item["id"] in placed:
            continue
        placed[item["id"]] = last = item
        number = NUMBERED.match(item.get("text", ""))
        while number:
            following = check_evidence(kho, _rows(kho, "SELECT id, version, page, raw FROM chunks WHERE id=? AND version=?",
                                                  (last["id"] + 1, item["version"])))[0]
            then = NUMBERED.match(following[0]["text"]) if following else None
            if not then or int(then[1]) != int(number[1]) + 1:
                break
            last, number = held.get(following[0]["id"], following[0]), then
            # Only points nobody found count against the cap. / Chỉ mục chưa từng tìm thấy mới tính vào giới hạn.
            fresh = last["id"] not in held
            if last["id"] in placed or (fresh and added >= MAX_NUMBERED):
                break
            added += fresh
            placed[last["id"]] = last
    return list(placed.values())


def plan_evidence(kho, checked, kinds, question=""):
    """Shape the evidence, then keep every table row beside the rows that hold its merged cells.
    Sắp xếp bằng chứng rồi giữ mỗi hàng bảng cạnh các hàng giữ ô gộp của nó."""
    # A section reload must not undo the excerpt of a long row, or the packer drops the row. / Nạp lại mục không được bỏ phần trích của hàng dài, nếu không bước đóng gói sẽ loại cả hàng.
    cut = {item["id"]: {key: item[key] for key in ("text", "excerpt", "row_key")} for item in checked if item.get("excerpt")}
    items = [dict(item, **cut.get(item["id"], {})) for item in _shaped(kho, checked, kinds, question)]
    held = {item["id"] for item in items}
    while absent := list({link["id"] for item in items for link in item.get("row_links", ())} - held):
        # Sections loaded whole may bring rows whose owner sits outside them. / Mục nạp trọn có thể mang theo hàng mà hàng chủ nằm ngoài mục.
        marks = ",".join("?" * len(absent))
        held.update(absent)
        items = items + check_evidence(kho, _rows(kho, f"SELECT id, version, page, raw FROM chunks WHERE id IN ({marks})", absent))[0]
    if question and any(item.get("kind") == "table_row" for item in items):
        items = only_listed(items, listed_rows(kho, kho.scope(), question), question)
    if SEVERAL.search(document_words(question)):
        items = _numbered(kho, items)
    return keep_together(items)


def _shaped(kho, checked, kinds, question):
    """Evidence order and coverage per kind; the packer trims it to the token budget.
    Thứ tự và độ phủ bằng chứng theo dạng; bộ đóng gói cắt theo ngân sách token."""
    if not checked or not kinds:
        return checked
    primary = kinds[0]
    if primary == "summary" and WHOLE.search(document_words(question)):
        # Whole document: opening statements of each major heading lead. / Cả văn bản: câu mở đầu mỗi đề mục lớn đứng đầu.
        try:
            lead = summary_items(kho, checked)
        except (json.JSONDecodeError, KeyError, TypeError):
            lead = []
        merged = list({item["id"]: dict(item, focus=True) for item in lead + checked[:FOCUS_HITS]}.values())
        return merged + [item for item in checked if item["id"] not in {entry["id"] for entry in merged}]
    # A passage the question names ("Điều 13") ranks first, so its section wins the vote.
    # Đoạn câu hỏi gọi đích danh ("Điều 13") xếp đầu, để mục chứa nó thắng khi bỏ phiếu.
    named = reference_items(kho, checked, question)
    named_ids = {item["id"] for item in named}
    checked = named + [item for item in checked if item["id"] not in named_ids]
    # Lists, summaries and lead-ins: whole ranked sections; single facts: the top hits.
    # Liệt kê, tóm tắt và câu dẫn: trọn các mục xếp hạng cao; một dữ kiện: các kết quả đầu.
    merged = gather_sections(kho, checked, question, kinds)
    if primary in ("numeric", "temporal") and not any(item.get("section") for item in merged):
        # Statements holding a figure or date come first and form the material. / Câu chứa số hoặc ngày đứng đầu và làm chất liệu.
        merged.sort(key=lambda item: not re.search(r"\d", item["text"]))
        merged = [dict(item, focus=index < FOCUS_HITS) for index, item in enumerate(merged)]
    # "Ai ký": the signature block leads. / "Ai ký": khối chữ ký đứng đầu.
    signer = signer_items(kho, checked, question)
    # Named passages and signature lines are packed first, never cut by the budget. / Đoạn gọi tên và dòng chữ ký được đóng gói trước, không bị cắt do ngân sách.
    lead = signer + [item for item in merged if item["id"] in named_ids]
    ids = {item["id"] for item in lead}
    return lead + [item for item in merged if item["id"] not in ids]


def section_lead(kho, ids):
    """Text of the earlier chunks in the same section as each cited chunk (its lead-in and period).
    Nội dung các đoạn phía trước cùng mục với mỗi đoạn được trích (câu dẫn và giai đoạn của mục)."""
    texts = []
    for cid in ids:
        row = kho.db.execute("SELECT version, json_extract(evidence, '$.section_path') FROM chunks WHERE id=?",
                             (cid,)).fetchone()
        if not row or not row[1]:
            continue
        texts += [raw for (raw,) in kho.db.execute(
            "SELECT raw FROM chunks WHERE version=? AND id<? AND id>=? "
            "AND json_extract(evidence, '$.section_path')=? ORDER BY id", (row[0], cid, cid - LEAD_WINDOW, row[1]))]
    return " ".join(texts)


def document_named(kho, ids, number):
    """True when a cited chunk's document carries the number anywhere, e.g. "Số: 6256/QĐ-BQP" in its header.
    Đúng khi văn bản chứa đoạn được dẫn có con số đó ở bất kỳ đâu, ví dụ "Số: 6256/QĐ-BQP" ở phần đầu."""
    exact = re.compile(rf"(?<![\d.,]){re.escape(number)}(?![\d])")
    marks = ",".join("?" * len(ids))
    if not ids:
        return False
    # The file name counts too when OCR misread a handwritten number. / Tên tệp cũng tính khi OCR đọc sai số viết tay.
    names = kho.db.execute(f"SELECT name FROM versions WHERE id IN (SELECT version FROM chunks WHERE id IN ({marks}))",
                           ids).fetchall()
    if any(number.lstrip("0") in name_numbers(name) for (name,) in names):
        return True
    return any(exact.search(raw) for (raw,) in kho.db.execute(
        f"SELECT raw FROM chunks WHERE version IN (SELECT version FROM chunks WHERE id IN ({marks})) "
        "AND instr(raw, ?) > 0", (*ids, number)))
