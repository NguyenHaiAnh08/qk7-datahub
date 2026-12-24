"""Cards that need no human and choices made while a run is busy.
Thẻ không cần người xác minh và lựa chọn ghi nhận khi lượt chạy đang bận."""
from contextlib import closing
import json
from Luong1_Nap_Tai_Lieu.source_fusion import candidate, stable_id
from Luong1_Nap_Tai_Lieu.source_layout.review_settle import settle_reviews, same_reading
from Luong1_Nap_Tai_Lieu.sentence_chunker import page_paragraphs
from Luong1_Nap_Tai_Lieu.review_queue import queue_choice, apply_queued, has_queued
from Luong1_Nap_Tai_Lieu.index import connect, enqueue
from test_streaming_v3 import make_pdf


def line(text, box, *, pending=False):
    r = candidate(dict(text=text, box=box, engine='pdf', score=1., pending=pending, block_id=1), 'native', 1)
    r['owner_id'] = stable_id(r['candidate_id'])
    return r


def card(r, *texts, scores=None):
    readings = [dict(text=t, engine=e, score=s, box=r['box']) for t, e, s in zip(texts, ('primary', 'native', 'retry:region:6'), scores or (.6, .35, .5))]
    return dict(status='PENDING', code='AMBIGUOUS_OVERLAP', owner_id=r['owner_id'], box=r['box'], readings=readings)


def test_margin_speck_and_ornament_need_no_card():
    stamp = line('<4 Cơ quan phát hành: VĂN PHÒNG', [.004, .01, .315, .031], pending=True)
    folio = line('JJ', [.528, .051, .548, .066], pending=True)
    accent = line(']', [.23, .133, .233, .135], pending=True)
    dash = line('—-', [.279, .118, .343, .136], pending=True)
    body = line('Căn cứ Luật Quốc phòng', [.2, .3, .9, .32], pending=True)
    regions = [stamp, folio, accent, dash, body]
    reviews = [card(stamp, stamp['text'], 'phát hành: VĂN PHÒNG'), card(folio, 'JJ', '11'), card(accent, ']', 'lÀ'),
               card(dash, '—-', '--------'), card(body, 'Căn cứ Luật Quốc phòng', 'Căn củ Luật Quốc phòng')]
    assert settle_reviews(regions, reviews) == 4
    assert [r['status'] for r in reviews] == ['IGNORED_MARGIN', 'IGNORED_MARGIN', 'IGNORED_NOISE', 'IGNORED_DECORATION', 'PENDING']
    # Margin and speck regions leave the source; the dash stays only as decoration. / Chữ lề và vết mực bị bỏ; gạch chỉ còn là trang trí.
    assert [r['text'] for r in regions] == ['—-', 'Căn cứ Luật Quốc phòng']


def test_two_column_closing_block_is_settled_and_not_indexed():
    body = line('Điều 19. Trách nhiệm thi hành', [.2, .09, .5, .11])
    recipient = line('Nơi nhận:', [.17, .22, .26, .233])
    sign = line('m— TU TƯỜNG', [.63, .238, .875, .27], pending=True)
    listed = line('- Các bộ, cơ quan ngang bộ;', [.17, .275, .6, .29], pending=True)
    regions = [body, recipient, sign, listed]
    reviews = [card(sign, sign['text'], 'THỦ TƯỚNG'), card(listed, listed['text'], '- Các bộ,')]
    assert settle_reviews(regions, reviews) == 2
    assert {r['status'] for r in reviews} == {'IGNORED_EXCLUDED'}
    kinds = {p['text']: p['kind'] for p in page_paragraphs(regions)}
    assert kinds['Điều 19. Trách nhiệm thi hành'] != 'excluded_block'
    assert kinds['- Các bộ, cơ quan ngang bộ;'] == 'excluded_block'


def test_identical_readings_are_not_a_choice():
    # Composed and decomposed "cứ" look the same. / "cứ" dựng sẵn và tổ hợp trông y hệt nhau.
    assert same_reading(['c\u1ee9', 'cu\u0301\u031b'.replace('u\u0301\u031b', 'u\u031b\u0301')])
    assert not same_reading(['cứ', 'củ'])


def _pending_version(tmp_path):
    root = tmp_path / 'data'
    source = tmp_path / 'q.pdf'
    make_pdf(source, 'q', pages=1)
    db = connect(root)
    row = enqueue(db, root, source, 'q', ['test'], {'embedding': 'test-v1'})
    body = line('Căn cứ Luật Quốc phòng', [.2, .3, .9, .32], pending=True)
    review = card(body, 'Căn cứ Luật Quốc phòng', 'Căn củ Luật Quốc phòng')
    with db:
        db.execute('INSERT INTO extraction_pages VALUES(?,?,?,?)', (row['id'], 1, json.dumps([body]), json.dumps([review])))
        db.execute("UPDATE versions SET status='RUNNING' WHERE id=?", (row['id'],))
    return db, row['id'], stable_id(review)


def test_choice_made_during_a_run_waits_then_applies(tmp_path):
    db, version, signature = _pending_version(tmp_path)
    with closing(db):
        assert queue_choice(db, version, dict(page=1, index=0, signature=signature, text='Căn cứ Luật Quốc phòng', confirmed=True))['queued']
        assert has_queued(db, version)
        # The run itself is still busy: nothing is applied yet. / Lượt chạy còn bận: chưa áp dụng.
        assert json.loads(db.execute('SELECT reviews FROM extraction_pages').fetchone()[0])[0]['status'] == 'PENDING'
        with db: db.execute("UPDATE versions SET status='NEEDS_REVIEW' WHERE id=?", (version,))
        assert apply_queued(db, version) == 1 and not has_queued(db, version)
        assert json.loads(db.execute('SELECT reviews FROM extraction_pages').fetchone()[0])[0]['status'] == 'APPROVED'


def test_a_corrected_choice_replaces_the_one_still_waiting(tmp_path):
    """The reviewer may fix a slip before the run ends: the last answer counts.
    Người duyệt sửa lại lựa chọn đang chờ thì phải lấy câu trả lời sau cùng."""
    db, version, signature = _pending_version(tmp_path)
    with closing(db):
        for text in ('Căn củ Luật Quốc phòng', 'Căn cứ Luật Quốc phòng'):
            assert queue_choice(db, version, dict(page=1, index=0, signature=signature, text=text, confirmed=True))['saved']
        with db: db.execute("UPDATE versions SET status='NEEDS_REVIEW' WHERE id=?", (version,))
        assert apply_queued(db, version) == 1
        assert json.loads(db.execute('SELECT regions FROM extraction_pages').fetchone()[0])[0]['text'] == 'Căn cứ Luật Quốc phòng'


def test_outdated_queued_choice_is_dropped(tmp_path):
    db, version, signature = _pending_version(tmp_path)
    with closing(db):
        queue_choice(db, version, dict(page=1, index=0, signature=signature, text='Căn cứ', confirmed=True))
        with db:
            db.execute("UPDATE review_choices SET signature='old'")
            db.execute("UPDATE versions SET status='NEEDS_REVIEW' WHERE id=?", (version,))
        assert apply_queued(db, version) == 0 and not has_queued(db, version)


def test_upgrade_resumes_no_content_and_cleans_vectors(tmp_path):
    """Reopen a pre-cache library with a saved choice. / Mở lại kho cũ có lựa chọn không có chữ."""
    from Luong1_Nap_Tai_Lieu.index import SCHEMA_KEY, _schema_ready

    db, version, signature = _pending_version(tmp_path)
    with closing(db):
        queue_choice(db, version, dict(page=1, index=0, signature=signature, no_content=True))
        with db:
            db.execute("UPDATE versions SET status='NEEDS_REVIEW' WHERE id=?", (version,))
            db.execute("INSERT INTO embedding_runs VALUES(?, 'model')", (version,))
            db.execute("INSERT INTO chunks(version,page,normalized,evidence,vec) VALUES(?,1,'body','{}',?)",
                       (version, b'vector'))
            db.execute('DROP TRIGGER clear_resume_deleted')
            db.execute('DROP TRIGGER clear_resume_status')
            db.execute('DROP TABLE resume_vectors')
            db.execute("UPDATE database_state SET key='schema_p4_v4' WHERE key=?", (SCHEMA_KEY,))
        assert not _schema_ready(db)
    with closing(connect(tmp_path/'data')) as db:
        assert _schema_ready(db) and has_queued(db, version)
        assert apply_queued(db, version) == 1 and not has_queued(db, version)
        assert apply_queued(db, version) == 0
        assert db.execute('SELECT vec FROM resume_vectors WHERE version=?', (version,)).fetchone()[0] == b'vector'
        with db:
            db.execute("UPDATE versions SET status='READY' WHERE id=?", (version,))
        assert not db.execute('SELECT 1 FROM resume_vectors').fetchone()


def test_repair_partial_resume_schema(tmp_path):
    from Luong1_Nap_Tai_Lieu.index import _schema_ready

    for missing in ('TRIGGER clear_resume_status', 'TRIGGER clear_resume_deleted', 'TABLE resume_vectors'):
        with closing(connect(tmp_path)) as db:
            assert _schema_ready(db)
            db.execute('DROP ' + missing)
            assert not _schema_ready(db)
    with closing(connect(tmp_path)) as db:
        assert _schema_ready(db)


def test_schema_error_is_not_reported_as_queued(tmp_path, monkeypatch):
    """A broken schema must not look like a busy worker. / Không coi lỗi schema là worker đang bận."""
    import sqlite3
    import pytest
    from app_server import app_documents, app_state
    from Luong1_Nap_Tai_Lieu import batch_approval

    db, version, signature = _pending_version(tmp_path)
    with closing(db), db:
        db.execute("UPDATE versions SET status='NEEDS_REVIEW',acl=? WHERE id=?", (json.dumps(['noi-bo']), version))
    monkeypatch.setattr(app_state, 'data_root', tmp_path/'data', raising=False)

    def fail(*args, **kwargs):
        raise sqlite3.OperationalError("no such table: resume_vectors")

    monkeypatch.setattr(batch_approval, 'save_choice', fail)
    with pytest.raises(sqlite3.OperationalError, match='resume_vectors'):
        app_documents.approve_source(version, dict(action='choose', page=1, index=0, signature=signature,
                                                   confirmed=True, no_content=True))
    with closing(connect(tmp_path/'data')) as db:
        assert not has_queued(db, version)


def test_two_choices_finishing_pages_start_one_worker(tmp_path, monkeypatch):
    """A second finished page while a run is queued asks for a rerun, not a second worker.
    Trang thứ hai được duyệt xong khi lượt chạy đang chờ chỉ xin chạy lại, không mở worker thứ hai."""
    from app_server import app_documents, app_state
    from Luong1_Nap_Tai_Lieu import batch_approval

    db, version, signature = _pending_version(tmp_path)
    with closing(db), db:
        db.execute("UPDATE versions SET status='NEEDS_REVIEW',acl=? WHERE id=?", (json.dumps(['noi-bo']), version))
    monkeypatch.setattr(app_state, 'data_root', tmp_path/'data', raising=False)
    monkeypatch.setattr(app_state, 'cfg', {'auto_source_review': False}, raising=False)
    monkeypatch.setattr(app_state, 'jobs', {}, raising=False)
    monkeypatch.setattr(batch_approval, 'save_choice', lambda *a, **k: dict(page_ready=True))
    started = []
    monkeypatch.setattr(app_state, 'writers', type('W', (), {'submit': lambda self, *a: started.append(a)})())
    monkeypatch.setattr(app_state, 'settings', lambda: {})
    monkeypatch.setattr(app_state, 'config', tmp_path/'config.json', raising=False)
    request = dict(action='choose', page=1, index=0, signature=signature, confirmed=True, text='Căn cứ')
    app_documents.approve_source(version, request)
    app_documents.approve_source(version, request)
    job = app_state.jobs[f'doc-{version}']
    assert len(started) == 1 and job['_rerun'] is True
    # Queuing the next run clears the request: that run applies the finished page. / Xếp lượt kế tiếp xóa yêu cầu: lượt đó áp dụng trang đã xong.
    job['status'] = 'needs_review'
    app_documents.approve_source(version, request)
    assert len(started) == 2 and job['_rerun'] is False
