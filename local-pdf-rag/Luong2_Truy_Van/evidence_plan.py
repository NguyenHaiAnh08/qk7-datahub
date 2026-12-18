"""Shape checked evidence for the question kind before the prompt is packed.
Sắp xếp và bổ sung bằng chứng đã kiểm tra theo dạng câu hỏi trước khi đóng gói prompt."""
import json
import re

from evidence import check_evidence
from query_helpers import name_numbers
from reference_evidence import reference_items
from section_evidence import FOCUS_HITS, gather_sections, signer_items

SUMMARY_HEADINGS = 10   # Major headings covered by a summary. / Số đề mục lớn một bản tóm tắt bao phủ.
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


def plan_evidence(kho, checked, kinds, question=""):
    """Evidence order and coverage per kind; the packer trims it to the token budget.
    Thứ tự và độ phủ bằng chứng theo dạng; bộ đóng gói cắt theo ngân sách token."""
    if not checked or not kinds:
        return checked
    from query_helpers import document_words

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
