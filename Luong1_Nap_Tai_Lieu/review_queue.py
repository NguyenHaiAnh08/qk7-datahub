"""Accept source choices while the document is being processed; apply them on the next run.
Nhận lựa chọn xác minh khi tài liệu đang xử lý; áp dụng ở lượt chạy kế tiếp, người dùng không phải chờ.
"""
import json
from .source_fusion import stable_id

QUEUED = "SELECT page,review_index,signature,decision FROM review_choices WHERE version=? AND json_extract(decision,'$.queued')"
# Statuses where no run holds the version. / Trạng thái không có lượt chạy nào giữ phiên bản.
IDLE = ('NEEDS_REVIEW', 'FAILED', 'QUEUED')
# A queued choice that no longer fits its card is dropped, not retried. / Lựa chọn không còn khớp thẻ thì bỏ, không thử lại.
OUTDATED = {'STALE_REVIEW', 'STALE_REVIEW_SIGNATURE', 'MISSING_REVIEW_PAGE', 'EMPTY_REVIEW_DECISION', 'STALE_SOURCE_APPROVAL: review the newly extracted source'}


def queue_choice(db, version, request):
    """Check the card, then store the choice for later. / Kiểm tra thẻ rồi lưu lựa chọn để áp dụng sau."""
    with db:
        db.execute('BEGIN IMMEDIATE')
        page, index = int(request['page']), int(request['index'])
        raw = db.execute('SELECT reviews FROM extraction_pages WHERE version=? AND page=?', (version, page)).fetchone()
        if not raw: raise ValueError('MISSING_REVIEW_PAGE')
        reviews = json.loads(raw[0])
        if not 0 <= index < len(reviews) or reviews[index].get('status') != 'PENDING': raise ValueError('STALE_REVIEW')
        if request.get('signature') != stable_id(reviews[index]): raise ValueError('STALE_REVIEW_SIGNATURE')
        decision = {k: request[k] for k in ('text', 'cells', 'image_only', 'no_content', 'words') if k in request}
        if not (decision.get('image_only') or decision.get('no_content') or decision.get('cells') is not None or str(decision.get('text', '')).strip()):
            raise ValueError('EMPTY_REVIEW_DECISION')
        decision['queued'] = True
        # The reviewer's last answer wins, even on the same card. / Lấy câu trả lời sau cùng của người duyệt, kể cả trên cùng một thẻ.
        db.execute('INSERT INTO review_choices VALUES(?,?,?,?,?) ON CONFLICT(version,page,review_index) DO UPDATE SET signature=excluded.signature,decision=excluded.decision',
                   (version, page, index, request['signature'], json.dumps(decision, ensure_ascii=False)))
    return {'saved': True, 'queued': True}


def has_queued(db, version):
    """Any choice still waiting? / Còn lựa chọn đang chờ áp dụng không?"""
    return db.execute(QUEUED + ' LIMIT 1', (version,)).fetchone() is not None


def apply_queued(db, version, statuses=IDLE):
    """Apply waiting choices before a run reads the pages. / Áp dụng lựa chọn đang chờ trước khi lượt chạy đọc trang."""
    from .batch_approval import save_choice
    applied = 0
    for page, index, signature, raw in db.execute(QUEUED, (version,)).fetchall():
        decision = json.loads(raw)
        decision.pop('queued', None)
        try:
            save_choice(db, version, dict(decision, page=page, index=index, signature=signature, confirmed=True),
                        incremental=True, statuses=statuses)
            applied += 1
        except ValueError as exc:
            if str(exc) not in OUTDATED: raise
            with db:
                db.execute('DELETE FROM review_choices WHERE version=? AND page=? AND review_index=?', (version, page, index))
    return applied


def take_queued(db, version, config, statuses=IDLE):
    """Apply waiting choices and the cards they settle by memory. / Áp dụng lựa chọn đang chờ và các thẻ mà chúng giải được theo kho từ."""
    from .batch_approval import remember_matching
    if apply_queued(db, version, statuses) and config.get('auto_source_review', True):
        remember_matching(db, version, statuses=statuses)
