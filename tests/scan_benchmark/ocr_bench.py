"""OCR quality of an ingested version against a hand-checked reference / Chất lượng OCR của một phiên bản đã nạp so với bản chuẩn chép tay.

Reference format is the one in mini_bench/README.md: ocr[sha256 or file name][page] = {"text": ...}.
Định dạng bản chuẩn như mini_bench/README.md: ocr[sha256 hoặc tên tệp][trang] = {"text": ...}.
"""
import json
import sqlite3
from collections import Counter
from pathlib import Path

from metrics import FIELDS, field_recall, levenshtein, normalize, wer


def connect(config):
    """Open the ingestion store read-only. / Mở kho nạp ở chế độ chỉ đọc."""
    cfg = json.loads(Path(config).read_text(encoding="utf-8"))
    path = (Path(config).resolve().parent / cfg["data"]).resolve() / "index.sqlite3"
    db = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    return db


def versions(db):
    """All versions with their status; unlike Kho.scope this includes NEEDS_REVIEW. / Mọi phiên bản kèm trạng thái; khác Kho.scope, gồm cả NEEDS_REVIEW."""
    return {r["id"]: dict(r) for r in db.execute("SELECT id,doc,sha,name,status FROM versions ORDER BY id")}


def find_versions(db, key):
    """Every version matching a reference key (sha256, file name or doc key), oldest first.
    Mọi phiên bản khớp khóa bản chuẩn (sha256, tên tệp hoặc khóa tài liệu), cũ trước mới sau."""
    return [vid for vid, row in versions(db).items() if key in (row["sha"], row["name"], row["doc"])]


def find_version(db, key):
    """The newest matching version, or None. / Phiên bản khớp mới nhất, hoặc None."""
    found = find_versions(db, key)
    return found[-1] if found else None


def page_texts(db, version):
    """Text per page in reading order, the engines behind it, and which table it came from.
    Văn bản theo trang theo thứ tự đọc, engine tạo ra nó và bảng đã lấy.

    page_reads holds each page's final regions (reviewed text). A version still waiting for source review has none, or
    only the pages settled so far, so the raw OCR regions in extraction_pages fill in the pages that are missing. Chunks
    are only a last resort because a chunk that runs across a page break is stored under one page.
    page_reads giữ vùng cuối cùng của từng trang (văn bản đã duyệt). Phiên bản đang chờ duyệt nguồn chưa có, hoặc mới có
    những trang đã xong, nên vùng OCR thô ở extraction_pages bù cho các trang còn thiếu. Đoạn (chunks) chỉ là phương án cuối vì
    đoạn vắt qua hai trang chỉ được lưu ở một trang.
    """
    texts, engines, used = {}, {}, []
    for table in ("page_reads", "extraction_pages"):
        rows = db.execute(f"SELECT page,regions FROM {table} WHERE version=? ORDER BY page", (version,)).fetchall()
        rows = [row for row in rows if row["page"] not in texts]
        used += [table] if rows else []
        for row in rows:
            regions = [r for r in json.loads(row["regions"] or "[]") if r.get("text")]
            texts[row["page"]] = " ".join(r["text"] for r in regions)
            engines[row["page"]] = Counter(str(r.get("engine")) for r in regions)
    if texts:
        return texts, engines, "+".join(used)
    for row in db.execute("SELECT page,raw,evidence FROM chunks WHERE version=? ORDER BY id", (version,)):
        texts.setdefault(row["page"], []).append(row["raw"])
        refs = json.loads(row["evidence"] or "{}").get("source_refs", [])
        engines.setdefault(row["page"], Counter()).update(str(r.get("engine")) for r in refs)
    return {p: " ".join(parts) for p, parts in texts.items()}, engines, "chunks"


def review_cards(db, version):
    """Unresolved human-check cards per page: places the pipeline could not settle by itself.
    Thẻ chờ người xác minh chưa giải quyết theo trang: những chỗ chương trình không tự quyết được."""
    cards = {}
    for table in ("pages", "extraction_pages"):
        for row in db.execute(f"SELECT page,reviews FROM {table} WHERE version=?", (version,)):
            value = json.loads(row["reviews"] or "[]")
            # Only PENDING cards wait for a person: APPROVED ones were settled by the pipeline and info cards (layers_checked) need nobody.
            # Chỉ thẻ PENDING mới chờ người: thẻ APPROVED đã được chương trình tự quyết, thẻ thông tin (layers_checked) không cần ai.
            cards[row["page"]] = max(cards.get(row["page"], 0), sum(1 for card in value if card.get("status") == "PENDING"))
    return cards


def measure(db, version, reference_pages):
    """Per-page and total CER/WER/field recall for one version. / CER, WER và độ phủ trường theo trang và tổng cho một phiên bản."""
    texts, engines, source = page_texts(db, version)
    cards = review_cards(db, version)
    rows, edits, chars = [], 0, 0
    totals = {kind: [0, 0] for kind in FIELDS}
    for page, ref in sorted(reference_pages.items(), key=lambda item: int(item[0])):
        ref_text, hyp = normalize(ref["text"]), texts.get(int(page), "")
        distance = levenshtein(normalize(hyp), ref_text)
        edits, chars = edits + distance, chars + len(ref_text)
        fields = field_recall(ref_text, hyp)
        for kind, (found, total) in fields.items():
            totals[kind][0] += found
            totals[kind][1] += total
        rows.append(dict(page=int(page), cer=round(distance / max(1, len(ref_text)), 4),
                         wer=round(wer(ref_text, hyp), 4), review_cards=cards.get(int(page), 0),
                         engines=dict(engines.get(int(page), {})), fields={k: list(v) for k, v in fields.items()}))
    return dict(cer=round(edits / max(1, chars), 4), text_source=source, pages=rows,
                wer=round(sum(r["wer"] for r in rows) / max(1, len(rows)), 4),
                fields={k: dict(found=f, total=t, recall=round(f / t, 4) if t else None) for k, (f, t) in totals.items()},
                # A page without text scores as a total miss; say so, it may only be unread yet. / Trang không có chữ bị tính sai hoàn toàn; phải nêu rõ vì có thể chỉ là chưa đọc.
                missing_pages=[int(p) for p in sorted(reference_pages, key=int) if int(p) not in texts],
                review_cards=sum(r["review_cards"] for r in rows),
                review_cards_per_page=round(sum(r["review_cards"] for r in rows) / max(1, len(rows)), 2))


def run(config, reference_path):
    """Measure every stored version of each reference document, so raw OCR and reviewed text can be compared.
    Đo mọi phiên bản đã lưu của từng tài liệu trong bản chuẩn, để so OCR thô với văn bản sau duyệt."""
    reference = json.loads(Path(reference_path).read_text(encoding="utf-8"))
    db = connect(config)
    info = versions(db)
    out = {}
    for key, pages in reference["ocr"].items():
        ids = find_versions(db, key)
        out[key] = {f"v{vid}": dict(version=vid, status=info[vid]["status"], **measure(db, vid, pages)) for vid in ids} \
            or dict(error="NOT_INGESTED")
    return out
