"""Gather evidence by section: rank the sections the hits fall in, load the best ones whole and in order.
Thu gom bằng chứng theo mục: xếp hạng các mục chứa kết quả tìm kiếm, nạp trọn các mục tốt nhất theo thứ tự.

A section is a contiguous run of chunks sharing one section_path (the same path may recur elsewhere in a document).
Mục là một dãy đoạn liền nhau cùng section_path (cùng đường dẫn có thể lặp lại ở chỗ khác trong tài liệu).
"""
import re

from evidence import check_evidence
from query_helpers import document_words
from question_types import LISTING

HITS = 8             # Ranked hits that vote for sections. / Số kết quả xếp hạng được bỏ phiếu cho mục.
SPAN = 60            # Chunks scanned each way for a run. / Số đoạn quét mỗi phía để tìm dãy mục.
SECTION_LIMIT = 40   # A longer run keeps only the hits and their neighbours. / Dãy dài hơn chỉ giữ kết quả và lân cận.
NEIGHBOURS = 3       # Neighbours kept around a hit in a long run. / Số đoạn lân cận giữ quanh kết quả trong dãy dài.
MAX_SECTIONS = 3     # Sections loaded whole. / Số mục được nạp trọn.
KEEP_RATIO = 0.5     # A section scoring below half the best is dropped. / Mục dưới nửa điểm mục tốt nhất bị bỏ.
HIT_BONUS = 0.1      # Per extra hit in a section, up to three. / Mỗi kết quả thêm trong mục, tối đa ba.
TITLE_WEIGHT = 3.0   # A title naming the asked items outweighs many small hits. / Tiêu đề nêu đúng nội dung hỏi nặng hơn nhiều kết quả nhỏ.
NAME_WINDOW = 8      # Lines before a name searched for a signature cue. / Số dòng trước tên được tìm dấu hiệu chữ ký.
SIGNER = re.compile(r"\b(?:ai ky|nguoi ky|ky boi|ky ten)\b")
RANK = re.compile(r"^(?:(?:Đại|Thượng|Trung|Thiếu)\s+(?:tướng|tá|úy)|Đồng chí)\s+")
FOCUS_HITS = 4       # Hits that form the answer material when no section is loaded. / Số kết quả làm chất liệu trả lời khi không nạp mục.
NOISE = re.compile(r"^\W*\d{0,3}\W*$")   # Page numbers and stray marks. / Số trang và ký hiệu lẻ.
STOP = set("la gi nao the cua ve va cac nhung trong co duoc khong bao nhieu nhu sao ra hay cho toi biet gom".split())


def noise(raw):
    """A chunk that carries no content (page number, stray mark). / Đoạn không có nội dung (số trang, ký hiệu lẻ)."""
    return not raw or bool(NOISE.fullmatch(raw.strip()))


def _run(kho, version, cid):
    """The contiguous same-section run around a chunk, noise removed. / Dãy cùng mục liền quanh một đoạn, đã bỏ nhiễu."""
    rows = kho.db.execute(
        "SELECT id, page, raw, json_extract(evidence, '$.section_path') FROM chunks "
        "WHERE version=? AND id BETWEEN ? AND ? ORDER BY id", (version, cid - SPAN, cid + SPAN)).fetchall()
    at = next((index for index, row in enumerate(rows) if row[0] == cid), None)
    if at is None or rows[at][3] in (None, "[]"):
        return []
    start = end = at
    while start > 0 and rows[start - 1][3] == rows[at][3]:
        start -= 1
    while end + 1 < len(rows) and rows[end + 1][3] == rows[at][3]:
        end += 1
    return [dict(id=row[0], version=version, page=row[1], text=row[2]) for row in rows[start:end + 1]
            if not noise(row[2])]


def _next_run(kho, version, run):
    """The run right after a section whose last statement is a lead-in ending with ':'.
    Dãy ngay sau một mục có câu cuối là câu dẫn kết thúc bằng ':'."""
    row = kho.db.execute("SELECT id FROM chunks WHERE version=? AND id>? ORDER BY id LIMIT 1",
                         (version, run[-1]["id"])).fetchone()
    return _run(kho, version, row[0]) if row else []


def _pairs(text):
    """Two-word phrases that are not both stop words. / Cụm hai từ không gồm toàn từ dừng."""
    words = document_words(text).split()
    return {f"{a} {b}" for a, b in zip(words, words[1:]) if not (a in STOP and b in STOP)}


def _heading_share(question, run):
    """Share of the question's two-word phrases found in the section's opening line (e.g. "quan điểm chỉ đạo").
    Tỷ lệ cụm hai từ của câu hỏi có trong dòng mở đầu của mục (ví dụ "quan điểm chỉ đạo")."""
    asked = _pairs(question)
    return len(asked & _pairs(run[0]["text"])) / len(asked) if asked else 0.0


def _trim(run, hits):
    """A long run keeps its opening, its hits and their neighbours. / Dãy dài giữ câu mở đầu, kết quả và lân cận."""
    if len(run) <= SECTION_LIMIT:
        return run
    marks = {index for index, row in enumerate(run) if row["id"] in hits}
    keep = {0} | {near for index in marks for near in range(index - NEIGHBOURS, index + NEIGHBOURS + 1)}
    return [row for index, row in enumerate(run) if index in keep]


def gather_sections(kho, checked, question, kinds):
    """Items ordered for packing; the answer material carries focus=True, loaded sections also section=True.
    Các mục bằng chứng theo thứ tự đóng gói; chất liệu trả lời mang focus=True, mục được nạp thêm section=True."""
    hits = [item for item in checked if not noise(item["text"])]
    lead_hit = any(item["text"].rstrip().endswith(":") for item in hits[:3])
    if not hits or not (set(kinds) & LISTING or lead_hit):
        # A single fact: the top hits are the material. / Một dữ kiện: các kết quả đầu là chất liệu.
        return [dict(item, focus=index < FOCUS_HITS) for index, item in enumerate(hits)]
    runs, votes, leads = {}, {}, {}
    for rank, item in enumerate(hits[:HITS]):
        run = _run(kho, item["version"], item["id"])
        if not run:
            continue
        found = [(run, 1 / (rank + 1))]
        if item["id"] == run[-1]["id"] and item["text"].rstrip().endswith(":"):
            # The list a closing lead-in announces sits in the next section. / Danh sách câu dẫn cuối mục báo trước nằm ở mục sau.
            follow = _next_run(kho, item["version"], run)
            found += [(follow, 1 / (rank + 1))] if follow else []
            if follow:
                leads[item["version"], follow[0]["id"]] = dict(id=item["id"], version=item["version"],
                                                                 page=item["page"], text=item["text"])
        for section, vote in found:
            key = item["version"], section[0]["id"]
            runs[key] = section
            votes.setdefault(key, []).append(vote)
    if not runs:
        return [dict(item, focus=index < FOCUS_HITS) for index, item in enumerate(hits)]
    # Best hit, a small bonus for more hits, and the title match. / Kết quả tốt nhất, thưởng nhỏ cho thêm kết quả, và độ khớp tiêu đề.
    score = {key: max(votes[key]) + HIT_BONUS * min(3, len(votes[key]) - 1) + TITLE_WEIGHT * _heading_share(question, run)
             for key, run in runs.items()}
    best = max(score.values())
    chosen = sorted((key for key in runs if score[key] >= KEEP_RATIO * best), key=lambda key: -score[key])[:MAX_SECTIONS]
    hit_ids = {item["id"] for item in hits}
    # A section announced by a lead-in keeps that lead-in (it may hold the count). / Mục có câu dẫn báo trước giữ câu dẫn đó (có thể chứa số lượng).
    rows = [row for key in chosen for row in ([leads[key]] if key in leads else []) + _trim(runs[key], hit_ids)]
    rows = list({row["id"]: row for row in rows}.values())
    loaded = check_evidence(kho, rows)[0] if rows else []
    material = [dict(item, focus=True, section=True) for item in loaded]
    seen = {item["id"] for item in material}
    return material + [item for item in hits if item["id"] not in seen]


def _person(raw):
    """A line holding only a person's name, maybe after a rank (e.g. "Trung tướng Trần Minh Đức").
    Dòng chỉ chứa họ tên người, có thể sau cấp bậc (ví dụ "Trung tướng Trần Minh Đức")."""
    words = RANK.sub("", raw.strip()).split()
    return 2 <= len(words) <= 5 and all(w.isalpha() and w[0].isupper() and w[1:].islower() for w in words)


def _title(raw, role):
    """A signature cue: its block role or an upper-case title such as "TRƯỞNG BAN".
    Dấu hiệu chữ ký: vai trò khối hoặc chức danh viết hoa như "TRƯỞNG BAN"."""
    text = raw.strip()
    return role == "signature" or (text.isupper() and len(text.split()) <= 5 and any(c.isalpha() for c in text))


def signer_items(kho, hits, question):
    """For "ai ký" asks: the signature title and name lines of the documents the hits come from.
    Với câu hỏi "ai ký": dòng chức danh và họ tên người ký trong các tài liệu chứa kết quả tìm kiếm."""
    if not SIGNER.search(document_words(question)):
        return []
    rows = []
    for version in list(dict.fromkeys(item["version"] for item in hits[:HITS]))[:2]:
        lines = kho.db.execute("SELECT id, page, raw, json_extract(evidence, '$.block_role') FROM chunks "
                               "WHERE version=? ORDER BY id", (version,)).fetchall()
        for index, (cid, page, raw, _) in enumerate(lines):
            before = lines[max(0, index - NAME_WINDOW):index]
            cues = [line for line in before if line[3] in ("signature", "recipients") or _title(line[2], line[3])]
            if not _person(raw) or not (cues or RANK.match(raw.strip())):
                continue
            titles = [line for line in cues if _title(line[2], line[3]) and not _person(line[2])][-1:]
            rows += [dict(id=line[0], version=version, page=line[1], text=line[2]) for line in titles]
            rows.append(dict(id=cid, version=version, page=page, text=raw))
    rows = sorted({row["id"]: row for row in rows}.values(), key=lambda row: row["id"])
    return [dict(item, focus=True, signer=True) for item in check_evidence(kho, rows)[0]] if rows else []


def attach_signers(evidence_by_part, planned):
    """Signature lines answer the "ai ký" ask, so they count as that ask's evidence (the part name drops the borrowed subject).
    Dòng chữ ký trả lời vế "ai ký" nên được tính là bằng chứng của vế đó (bỏ phần chủ đề mượn trong ngoặc)."""
    signed = {item["id"]: item for item in planned if item.get("signer")}
    for part, items in evidence_by_part.items():
        if signed and SIGNER.search(document_words(re.sub(r"\([^()]*\)\?$", "", part))):
            items.update(signed)
