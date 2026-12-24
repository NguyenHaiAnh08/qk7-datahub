"""Resolve source-review cards by agreement between readings, during ingestion.
Tự giải thẻ xác minh nguồn bằng sự đồng thuận giữa các bản đọc, ngay khi nạp.

Rules come from source_layout.vote (A1 majority, A2 per-character, A3 tone-mark lexicon). A pick is a machine selection,
never a human verification; anything the rules cannot decide stays a card.
Quy tắc lấy từ source_layout.vote. Lựa chọn ở đây là của máy, không phải xác minh của người; chỗ quy tắc không quyết được
vẫn là thẻ chờ.
"""
from .source_layout.selection import apply_reading
from .source_layout.vote import vote_choice, word_counts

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
    return _LEXICONS[versions] + own


def _single(regions, review):
    """Plain text regions own the card; a line split into pieces is fine, apply_reading checks that the
    reading covers every piece. / Thẻ thuộc vùng chữ (không phải bảng); dòng bị tách nhiều mảnh vẫn được,
    apply_reading kiểm tra bản đọc phủ đủ mọi mảnh."""
    members = [r for r in regions if r.get('owner_id') == review.get('owner_id')]
    return bool(members) and not any(r.get('kind') == 'table' for r in members)


def review_page(regions, reviews, page, lexicon):
    """A1/A2/A3 on the page's pending cards; returns the count accepted.
    Chạy A1/A2/A3 cho các thẻ chờ của trang; trả về số thẻ đã giải."""
    accepted = {}
    for review in reviews:
        # Votes of one engine cannot clear a word it is suspected of misreading. / Phiếu của một engine không xóa được nghi ngờ chính nó đọc sai.
        if review.get('status') != 'PENDING' or review.get('doubts') or not _single(regions, review):
            continue
        reading, rule = vote_choice(review, lexicon)
        if reading is not None and apply_reading(regions, review, page, reading, policy=rule):
            review['confirmed_by'] = rule
            accepted[rule] = accepted.get(rule, 0) + 1
    # Tables: the same rules, one cell at a time. / Bảng: cùng các quy tắc, từng ô một.
    from .table_layout.cell_vote import vote_tables
    for rule, cells in vote_tables(regions, reviews, lexicon).items():
        accepted['table_' + rule] = accepted.get('table_' + rule, 0) + cells
    if accepted:
        from ingestion_services.flow_metrics import report
        report('Vote source review', dict(page=page, **accepted))
    return sum(accepted.values())
