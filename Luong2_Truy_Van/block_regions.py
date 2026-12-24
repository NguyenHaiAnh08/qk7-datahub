"""Answer "who signed" / "sent to whom" by pointing at the original page region.
Trả lời "ai ký" / "gửi cho ai" bằng cách chỉ tới vùng trên trang văn bản gốc.

Signature and recipient blocks are not indexed as text; only their page and box are kept.
Khối chữ ký và nơi nhận không được lập chỉ mục văn bản; chỉ giữ trang và vùng của khối.
"""
import json
import re

from query_helpers import document_words

SIGNER = re.compile(r"\b(?:ai ky|nguoi ky|ky boi|ky ten|chu ky cua ai|chuc vu nguoi ky|do ai ky)\b")
RECIPIENT = re.compile(r"\b(?:noi nhan|gui (?:cho|toi|den) (?:nhung )?(?:ai|dau|don vi nao|co quan nao))\b")
# Roles of the blocks per question. / Vai trò khối theo loại câu hỏi.
ROLES = {"signer": ("signature", "signature_name"), "recipient": ("recipients",)}
TITLES = {"signer": "khối chữ ký", "recipient": "khối nơi nhận"}
MAX_DOCUMENTS = 5
MARGIN = .01  # Padding around the drawn region. / Lề quanh vùng được tô.


def block_question(question):
    """Which block the question asks about, or None. / Câu hỏi hỏi khối nào, hoặc None."""
    words = document_words(question or "")
    if SIGNER.search(words):
        return "signer"
    if RECIPIENT.search(words):
        return "recipient"
    return None


def _union(boxes):
    boxes = list(boxes)
    return [max(0., min(b[0] for b in boxes) - MARGIN), max(0., min(b[1] for b in boxes) - MARGIN),
            min(1., max(b[2] for b in boxes) + MARGIN), min(1., max(b[3] for b in boxes) + MARGIN)]


def _seals(db, version, page):
    # Red seals and signature ink recorded by the image-layer step. / Dấu đỏ và nét ký do bước tách lớp ảnh ghi lại.
    row = db.execute("SELECT reviews FROM pages WHERE version=? AND page=?", (version, page)).fetchone()
    return [e["box"] for e in json.loads(row[0] or "[]") if row
            and e.get("status") == "IMAGE_MARK" and e.get("kind") in ("seal", "signature") and e.get("box")] if row else []


def regions(db, version, kind):
    """(page, box) of the last block of this kind in the document. / (trang, vùng) của khối cuối cùng loại này."""
    roles = ROLES[kind]
    found = {}
    for page, record in db.execute("SELECT page, record FROM paragraph_records WHERE version=? ORDER BY page", (version,)):
        data = json.loads(record)
        if data.get("block_role") in roles:
            found.setdefault(page, []).extend(ref["box"] for ref in data.get("source_refs", []) if ref.get("box"))
    if not found:
        return None
    # Signature and recipient blocks close the document: use the last page that has one. / Khối ký, nơi nhận nằm cuối văn bản.
    page = max(found)
    box = _union(found[page])
    if kind == "signer":
        # The seal and ink over the signature belong to the same region, same side of the page.
        # Dấu mộc và nét ký đè lên khối ký thuộc cùng vùng, cùng nửa trang.
        # Ink must start inside the block's height; stray marks higher up stay out. / Nét ký phải nằm trong chiều cao khối; nét lạc phía trên bị loại.
        near = [s for s in _seals(db, version, page) if s[1] < box[3] + .1 and s[1] > box[1] - .03
                and s[2] > box[0] - .05 and s[0] < box[2] + .05]
        box = _union([box, *near])
    return page, box


def _named(rows, question):
    # Narrow to documents whose name or number holds a number from the question. / Thu hẹp theo số trong câu hỏi.
    numbers = re.findall(r"\d{2,}", question or "")
    def label(row):
        meta = json.loads(row.get("metadata") or "{}")
        return " ".join(str(v) for v in (row.get("name"), row["doc"], meta.get("document_number")) if v)
    hit = [r for r in rows if any(re.search(rf"(?<!\d){n}(?!\d)", label(r)) for n in numbers)]
    return hit or rows


def block_answer(db, scope, question):
    """Answer with page regions, or None when no block was recorded. / Trả lời bằng vùng trang; None khi chưa có khối."""
    kind = block_question(question)
    if not kind or not scope:
        return None
    rows = _named(sorted(scope.values(), key=lambda r: (r.get("name") or r["doc"])), question)[:MAX_DOCUMENTS]
    lines, sources = [], []
    for row in rows:
        place = regions(db, row["id"], kind)
        if not place:
            continue
        page, box = place
        name = row.get("name") or row["doc"]
        sources.append(f"[{len(sources) + 1}] {name} · phiên bản {row['id']} · trang {page} · vùng "
                       + ",".join(f"{v:.4f}" for v in box))
        lines.append(f"- {name}: {TITLES[kind]} ở trang {page} [{len(sources)}].")
    if not sources:
        return None
    head = (f"{TITLES[kind].capitalize()} không được lưu thành nội dung; "
            "đồng chí xem vùng được đánh dấu trên trang văn bản gốc:")
    return "\n".join([head, *lines, "", "Tài liệu đã dùng", *sources])
