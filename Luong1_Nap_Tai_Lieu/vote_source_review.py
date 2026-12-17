"""Resolve source-review cards by agreement between readings, during ingestion.
Tự giải thẻ xác minh nguồn bằng sự đồng thuận giữa các bản đọc, ngay khi nạp.

Rules come from source_layout.vote (A1 majority, A2 per-character, A3 tone-mark lexicon, B7 minor
differences, B6 ink marks). Picks made by B6/B7 and by the deferred pass (C8) are kept in the index but
flagged `recheck`, so a person can look at them later without blocking the document.
Quy tắc lấy từ source_layout.vote. Lựa chọn theo B6/B7 và lượt hoãn (C8) vẫn được đưa vào chỉ mục nhưng
gắn cờ `recheck`, để người dùng rà lại sau mà không chặn tài liệu.
"""
import re

from .source_layout.selection import apply_reading
from .source_layout.vote import DEBRIS, full_readings, ink_mark, normal, vote_choice, word_counts

# Rules whose picks a person should still look at later. / Quy tắc mà lựa chọn vẫn nên được người rà lại.
RECHECK = {'minor_rank', 'ink_mark', 'deferred'}
_LEXICONS = {}


def library_lexicon(db, identifier):
    """Words and word pairs of the library's other READY documents (cached per library state), plus the
    settled text of this document so far, so documents added together still help each other.
    Từ và cặp từ của các tài liệu READY khác (nhớ đệm theo trạng thái thư viện), cộng phần chữ đã chốt
    của chính tài liệu này, để các tài liệu nạp cùng lúc vẫn giúp được nhau."""
    import json
    versions = tuple(v for (v,) in db.execute(
        "SELECT id FROM versions WHERE status='READY' AND doc<>"
        "(SELECT doc FROM versions WHERE id=?) ORDER BY id", (identifier,)))
    if versions not in _LEXICONS:
        marks = ",".join("?" * len(versions))
        rows = db.execute(f"SELECT raw FROM chunks WHERE version IN ({marks})", versions) if versions else []
        _LEXICONS.clear()
        _LEXICONS[versions] = word_counts(r[0] for r in rows)
    own = word_counts(r.get('text') for (raw,) in db.execute(
        "SELECT regions FROM extraction_pages WHERE version=?", (identifier,))
        for r in json.loads(raw or "[]") if not r.get('pending') and r.get('kind') != 'table')
    return _LEXICONS[versions] | own


def _single(regions, review):
    """Plain text regions own the card; a line split into pieces is fine, apply_reading checks that the
    reading covers every piece. / Thẻ thuộc vùng chữ (không phải bảng); dòng bị tách nhiều mảnh vẫn được,
    apply_reading kiểm tra bản đọc phủ đủ mọi mảnh."""
    members = [r for r in regions if r.get('owner_id') == review.get('owner_id')]
    return bool(members) and not any(r.get('kind') == 'table' for r in members)


def _cleanest(review):
    """Fewest odd characters, then the best score. / Ít ký tự lạ nhất, rồi điểm cao nhất."""
    readings = full_readings(review)
    return min(readings, key=lambda r: (len(DEBRIS.findall(normal(r['text']))), -r.get('score', 0)), default=None)


def _apply(regions, review, page, reading, rule):
    """Apply a reading and record the rule; flag picks to look at later. / Áp dụng bản đọc, ghi quy tắc; gắn cờ cần rà lại."""
    if reading is None or not apply_reading(regions, review, page, reading, policy=rule):
        return False
    review['confirmed_by'] = rule
    if rule in RECHECK:
        review['recheck'] = rule
        for region in regions:
            if region.get('owner_id') == review.get('owner_id'):
                region['recheck'] = rule
    return True


def review_page(regions, reviews, page, lexicon, *, minor=True, ink=True):
    """A1/A2/A3 (+B7, B6) on the page's pending cards; returns the count accepted.
    Chạy A1/A2/A3 (+B7, B6) cho các thẻ chờ của trang; trả về số thẻ đã giải."""
    accepted = {}
    for review in reviews:
        if review.get('status') != 'PENDING' or not _single(regions, review):
            continue
        if ink and ink_mark(review):
            reading, rule = _cleanest(review), 'ink_mark'
        else:
            reading, rule = vote_choice(review, lexicon, minor=minor)
        if _apply(regions, review, page, reading, rule):
            accepted[rule] = accepted.get(rule, 0) + 1
    if accepted:
        from ingestion_services.flow_metrics import report
        report('Vote source review', dict(page=page, **accepted))
    return sum(accepted.values())


def defer_page(regions, reviews, page):
    """C8: take the top-ranked whole reading for every card still pending, flagged for a later look.
    Lấy bản đọc trọn dòng xếp hạng cao nhất cho mọi thẻ còn chờ, gắn cờ rà lại sau."""
    count = 0
    for review in reviews:
        if review.get('status') != 'PENDING' or not _single(regions, review):
            continue
        readings = [r for r in full_readings(review) if re.search(r"\w", r.get('text', ''))]
        reading = max(readings, key=lambda r: r.get('score', 0), default=None)
        count += _apply(regions, review, page, reading, 'deferred')
    return count
