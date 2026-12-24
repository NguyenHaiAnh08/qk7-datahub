"""Re-read a doubtful passage from the original PDF at answer time, never rewriting the store.
Đọc lại đoạn đáng ngờ từ PDF gốc lúc trả lời, không bao giờ sửa kho.

Each doubtful word is compared at its own place in the sentence, glyph by glyph, with two separate readings: a re-reading
that has the right number somewhere else proves nothing, and one agreeing reading does not outvote a conflicting one.
Readings are cached by file hash, page, box, engine and processing version in `evidence_checks`, a table of the session
database (not rag_cache, which evicts); an unfinished reading is never cached as a conclusion.
Mỗi từ đáng ngờ được so tại đúng vị trí trong câu, từng ký tự, với hai bản đọc riêng: bản đọc lại có số đúng ở chỗ khác
không chứng minh được gì, và một bản khớp không thắng được một bản mâu thuẫn. Bản đọc được lưu theo mã băm tệp, trang,
khung, engine và phiên bản xử lý trong bảng `evidence_checks` của CSDL phiên (không dùng rag_cache vì cache đó bị loại
dần); bản đọc dở không bao giờ được lưu như kết luận.
"""
import hashlib
import json
import tempfile
from collections import namedtuple
from pathlib import Path
from time import monotonic, time
from types import SimpleNamespace

from evidence_confidence import assess_chunk, has_foreign_letter, malformed_fields, ocr_refs
from language_core.word_compare import counterparts as _counterparts, glyphs as _glyphs, words as _words

MATCH, DIFFERENT, UNAVAILABLE = "KHỚP", "KHÁC", "CHƯA_KIỂM_CHỨNG"
PROCESSING = "recheck-v2-whole-line"
MAX_REGIONS = 3
BUDGET_SECONDS = 5.0
READINGS = 2        # Separate readings needed before a stored number counts as confirmed. / Số bản đọc riêng cần có để coi con số đã lưu là khớp.
STOP_EARLY = 0.3    # Kept back so that stopping OCR still fits the budget. / Chừa lại để việc dừng OCR vẫn nằm trong ngân sách.

# box, reason, readings and fields came later; older callers use the first five. / box, reason, readings, fields thêm sau; nơi gọi cũ dùng năm trường đầu.
Recheck = namedtuple("Recheck", "status chunk_id page reading stored box reason readings fields",
                     defaults=(None, "", (), ()))


def tokens(text):
    """Critical words of a text (those holding a digit), as compared. / Các từ quan trọng (có chữ số) theo dạng dùng để so."""
    return {_glyphs(w) for w in _words(text) if any(c.isdigit() for c in w)} - {""}


def compare_all(stored, readings, fields=(), need=1):
    """(status, reason) of the stored text against separate readings, at the place of each critical word.
    (trạng thái, lý do) của chữ đã lưu so với các bản đọc riêng, tại đúng vị trí từng từ quan trọng."""
    words = _words(stored)
    wanted = {_glyphs(f) for f in fields} - {""}
    asked = [i for i, w in enumerate(words) if _glyphs(w) in wanted or not wanted and any(c.isdigit() for c in w)]
    if wanted and not asked:
        asked = [i for i, w in enumerate(words) if any(c.isdigit() for c in w)]
    if not asked:
        return UNAVAILABLE, "no-critical-word"
    readings = [r for r in readings if r and r.strip()]
    if not readings:
        return UNAVAILABLE, "no-reading"
    found = [_counterparts(words, _words(r)) for r in readings]
    broken = set(malformed_fields(stored))
    outcome = MATCH
    for i in asked:
        mine, theirs = _glyphs(words[i]), [f[i] for f in found]
        if any(t is None for t in theirs):
            return UNAVAILABLE, "place-not-found"
        if any(has_foreign_letter(t) or malformed_fields(t) for t in theirs):
            return UNAVAILABLE, "re-reading-malformed"
        if len(set(theirs)) > 1:
            return UNAVAILABLE, "readings-conflict"
        if theirs[0] != mine:
            outcome = DIFFERENT
        elif words[i] in broken or has_foreign_letter(words[i]):
            # Agreeing on an impossible word is agreeing on a mistake. / Cùng ra một từ không thể có là cùng sai.
            return UNAVAILABLE, "stored-malformed"
    if outcome == MATCH and len(readings) < need:
        return UNAVAILABLE, "single-reading"
    return outcome, "re-reading-agrees" if outcome == MATCH else "re-reading-differs"


def compare(stored, reading):
    """MATCH when every critical word is read the same at its place; UNAVAILABLE when that cannot be told.
    KHỚP khi mọi từ quan trọng được đọc giống tại đúng vị trí; CHƯA_KIỂM_CHỨNG khi không xác định được."""
    return compare_all(stored, [reading])[0]


def _prepare(db):
    """Create the cache table beside the session history. / Tạo bảng cache cạnh lịch sử phiên."""
    db.execute("""CREATE TABLE IF NOT EXISTS evidence_checks(
        key TEXT PRIMARY KEY, status TEXT NOT NULL, reading TEXT, checked_at INTEGER)""")


def _key(sha, page, box, engines):
    """Cache key: file hash, page, box, engines and processing version. / Khóa cache: mã băm tệp, trang, khung, engine, phiên bản xử lý."""
    raw = json.dumps([sha, page, [round(v, 4) for v in box], sorted(engines), PROCESSING])
    return hashlib.sha256(raw.encode()).hexdigest()


def reread(original, page_no, box, cfg, models, deadline, cell=False):
    """Separate readings of one region of the original PDF at 300 dpi, with the ingestion engine; None when it cannot.
    Các bản đọc riêng của một vùng trên PDF gốc ở 300 dpi, bằng engine lúc nạp; None khi không đọc được."""
    if Path(original).suffix.lower() != ".pdf":
        return None
    try:
        import pymupdf
        from ingestion_services.ocr_settings import settings_for
        from Luong1_Nap_Tai_Lieu.source_layout.retry import reread_crop

        vision = SimpleNamespace(config=cfg, models=Path(models), selection=cfg.get("selection", {}))
        language = vision.selection.get("scan", "auto")
        language = language if language in ("vie", "eng", "vie+eng") else "vie"
        settings = settings_for(vision)
        # OCR needs an existing scratch folder; a fresh one also means "no saved page marks". / OCR cần thư mục tạm có thật; thư mục mới cũng nghĩa là "không có dấu trang đã lưu".
        with pymupdf.open(original) as document, tempfile.TemporaryDirectory() as scratch:
            if not 1 <= page_no <= len(document):
                return None
            variants = reread_crop(document[page_no - 1], box, Path(scratch), language, settings, deadline, exact=cell)
        return [v["text"] for v in variants] or None
    except Exception:  # OCR is best effort; any failure means "not verified". / OCR chỉ cố gắng; lỗi nào cũng là "chưa kiểm chứng".
        return None


def _targets(row, fields):
    """(ref, its stored text) for the regions that hold a doubtful word, most relevant first.
    (nguồn, chữ đã lưu) của các vùng chứa từ đáng ngờ, vùng liên quan nhất trước."""
    raw = row["raw"] or ""
    refs = [r for r in ocr_refs(json.loads(row["evidence"] or "{}")) if r.get("box")]
    # A region read in two pieces is one picture. / Một vùng bị chia hai mảnh vẫn là một ảnh.
    pieces = {}
    for ref in refs:
        text = raw[ref["start"]:ref["end"]] if "start" in ref and "end" in ref else raw
        key = (ref.get("page", row["page"]), tuple(ref["box"]))
        pieces[key] = (ref, (pieces[key][1] + " " + text) if key in pieces else text)
    wanted = {_glyphs(f) for f in fields} - {""}
    holding = [p for p in pieces.values() if wanted & {_glyphs(w) for w in _words(p[1])}]
    return holding or [p for p in pieces.values() if tokens(p[1])] or list(pieces.values())[:1]


def _readings(db, version, ref, page, cfg, models, deadline):
    """Cached or fresh separate readings of one region. / Các bản đọc riêng của một vùng, từ cache hoặc đọc mới."""
    key = _key(version.get("sha"), page, ref["box"], [ref.get("engine"), str(cfg.get("tessdata")), str(cfg.get("selection", {}).get("scan"))])
    cached = db.execute("SELECT reading FROM evidence_checks WHERE key=?", (key,)).fetchone()
    if cached:
        return json.loads(cached[0]), READINGS
    if monotonic() >= deadline:
        return None, READINGS
    extra = (True,) if "column" in ref else ()
    found = reread(version["original"], page, ref["box"], cfg, models, deadline, *extra)
    # One merged string is a complete answer of a simpler reader. / Một chuỗi gộp là câu trả lời đầy đủ của bộ đọc đơn giản hơn.
    need = 1 if isinstance(found, str) else READINGS
    found = [found] if isinstance(found, str) else list(found or [])
    # A timeout or a half-finished reading is not a result. / Hết giờ hoặc đọc dở không phải kết quả.
    if len(found) >= need and monotonic() < deadline:
        with db:
            db.execute("INSERT OR REPLACE INTO evidence_checks VALUES(?,?,?,?)",
                       (key, "ĐÃ_ĐỌC", json.dumps(found, ensure_ascii=False), int(time())))
    return found or None, need


def recheck(db, flagged, scope, cfg, models, *, seconds=BUDGET_SECONDS, limit=MAX_REGIONS):
    """Re-read at most `limit` regions of the flagged chunk rows within `seconds`; every chunk gets an answer, the unread
    ones UNAVAILABLE with the reason. Nothing in the document store is changed.
    Đọc lại tối đa `limit` vùng của các đoạn bị gắn cờ trong `seconds`; đoạn nào cũng có kết quả, đoạn chưa đọc là
    CHƯA_KIỂM_CHỨNG kèm lý do. Không sửa gì trong kho tài liệu."""
    _prepare(db)
    deadline = monotonic() + max(0., seconds - STOP_EARLY)
    out, used = [], 0
    for row in flagged:
        fields = assess_chunk(row).fields
        targets, version = _targets(row, fields), scope.get(row["version"])
        if not targets or not version:
            out.append(Recheck(UNAVAILABLE, row["id"], row["page"], None, row["raw"], reason="no-source", fields=fields))
            continue
        results = []
        for ref, stored in targets:
            page = ref.get("page", row["page"])
            if used >= limit or monotonic() >= deadline:
                why = "region-limit" if used >= limit else "time-limit"
                results.append(Recheck(UNAVAILABLE, row["id"], page, None, stored, ref["box"], why, (), fields))
                break
            used += 1
            readings, need = _readings(db, version, ref, page, cfg, models, deadline)
            status, why = compare_all(stored, readings or [], fields, need)
            if not readings and monotonic() >= deadline:
                why = "time-limit"
            results.append(Recheck(status, row["id"], page, readings[0] if readings else None, row["raw"], ref["box"], why,
                                   tuple(readings or ()), fields))
        # One bad region is enough to warn about the passage. / Một vùng có vấn đề là đủ để cảnh báo cả đoạn.
        order = (DIFFERENT, UNAVAILABLE, MATCH)
        out.append(min(results, key=lambda r: order.index(r.status)))
    return out
