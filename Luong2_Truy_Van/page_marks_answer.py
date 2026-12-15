"""Answer seal / digital-signature / watermark questions from recorded page marks.
Trả lời câu hỏi về dấu mộc, chữ ký số, watermark từ dữ liệu tách lớp ảnh đã lưu.

The answer states facts recorded at ingestion; it never claims a certificate is valid.
Câu trả lời chỉ nêu dữ liệu ghi nhận khi nạp, không khẳng định chứng thư hợp lệ.
"""
import json
import re

MARK_QUERY = re.compile(r"dấu\s*(?:mộc|đỏ)|đóng\s*dấu|con\s*dấu|ký\s*số|chữ\s*ký\s*(?:số|điện\s*tử|tay)"
                        r"|watermark|hình\s*mờ|chữ\s*mờ", re.IGNORECASE)
# "Ai ký" stays with the signer-line search / "Ai ký" vẫn đi theo tìm dòng người ký.
MAX_DOCUMENTS = 10


def marks_question(question):
    """Does the question ask about seals, signatures or watermarks? / Câu hỏi có hỏi về dấu, chữ ký, watermark không?"""
    return bool(MARK_QUERY.search(question or ""))


def _page_entries(db, version):
    # Committed pages first, then extraction checkpoints / Ưu tiên trang đã ghi, sau đó mốc trích.
    rows = db.execute("SELECT page, reviews FROM pages WHERE version=? ORDER BY page", (version,)).fetchall()
    if not rows:
        rows = db.execute("SELECT page, reviews FROM extraction_pages WHERE version=? ORDER BY page", (version,)).fetchall()
    for page, raw in rows:
        for entry in json.loads(raw or "[]"):
            if entry.get("status") == "IMAGE_MARK":
                yield page, entry


def _pages(numbers):
    return ", ".join(str(n) for n in sorted(set(numbers)))


def document_marks(db, version):
    """Summary lines for one version, or None if it was indexed before layer separation.
    Các dòng tóm tắt của một phiên bản; None nếu được nạp trước khi có tách lớp ảnh.
    """
    found = {"seal": [], "signature": [], "watermark": [], "digital_signature": [], "code": []}
    checked = False
    for page, entry in _page_entries(db, version):
        kind = entry.get("kind")
        if kind == "layers_checked": checked = True
        elif kind in found: found[kind].append((page, entry))
    if not checked: return None
    lines = []
    if found["seal"]: lines.append(f"dấu mộc đỏ: trang {_pages(p for p, _ in found['seal'])}")
    for page, entry in found["digital_signature"]:
        if entry.get("unsigned"):
            lines.append(f"trường chữ ký số còn trống (trang {page})")
            continue
        detail = ", ".join(v for v in (entry.get("signer"), entry.get("signed_at") and "lúc " + entry["signed_at"],
                                       entry.get("reason"), entry.get("location")) if v)
        lines.append(f"chữ ký số (trang {page}): {detail or 'không đọc được thông tin người ký'}")
    if found["signature"]: lines.append(f"chữ ký tay mực màu: trang {_pages(p for p, _ in found['signature'])}")
    if found["watermark"]: lines.append(f"watermark: trang {_pages(p for p, _ in found['watermark'])}")
    if found["code"]: lines.append(f"mã QR: trang {_pages(p for p, _ in found['code'])}")
    return lines


def _named(rows, question):
    # Narrow to documents whose name or number holds a number from the question.
    # Thu hẹp về tài liệu có tên hoặc số hiệu chứa con số trong câu hỏi.
    numbers = re.findall(r"\d{2,}", question or "")
    def label(row):
        meta = json.loads(row.get("metadata") or "{}")
        return " ".join(str(v) for v in (row.get("name"), row["doc"], meta.get("document_number"), meta.get("number")) if v)
    hit = [r for r in rows if any(re.search(rf"(?<!\d){n}(?!\d)", label(r)) for n in numbers)]
    return hit or rows


def marks_answer(db, scope, question=""):
    """Deterministic answer for the documents in scope / Câu trả lời xác định cho các tài liệu trong phạm vi."""
    if not scope:
        return "Chưa tìm thấy tài liệu READY phù hợp với quyền và bộ lọc."
    rows = _named(sorted(scope.values(), key=lambda r: (r.get("name") or r["doc"])), question)
    out = []
    for row in rows[:MAX_DOCUMENTS]:
        lines = document_marks(db, row["id"])
        name = row.get("name") or row["doc"]
        if lines is None:
            out.append(f"- {name}: chưa có dữ liệu tách lớp ảnh (nạp trước khi có tính năng này; cần lập chỉ mục lại).")
        elif not lines:
            out.append(f"- {name}: không phát hiện dấu mộc đỏ, chữ ký số, chữ ký mực màu hay watermark.")
        else:
            out.append(f"- {name}: " + "; ".join(lines) + ".")
    if len(rows) > MAX_DOCUMENTS:
        out.append(f"- … và {len(rows) - MAX_DOCUMENTS} tài liệu khác; hãy nêu tên tài liệu cụ thể.")
    note = ("Ghi chú: dữ liệu do bước tách lớp ảnh ghi nhận khi nạp; chữ ký số chỉ được đọc từ trường ký "
            "trong PDF, chưa kiểm tra hiệu lực chứng thư.")
    return "Theo dữ liệu tách lớp ảnh:\n" + "\n".join(out) + "\n\n" + note
