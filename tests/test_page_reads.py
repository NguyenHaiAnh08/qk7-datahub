"""Per-page read view and durable review counts on a store shaped like 4.0.9.
Xem nội dung theo trang và số cần xác minh bền trên kho có dạng như 4.0.9."""
from contextlib import closing
import json
import sqlite3

import pymupdf
import pytest

from app_server import app_state as app
from app_server.page_reads import page_content, page_list
from app_server.review_visibility import document_items
from Luong1_Nap_Tai_Lieu.quality_gate import pending_count

# The 4.0.9 schema, written by hand so no newer migration runs first.
# Schema 4.0.9 viết tay để không có bước nâng cấp mới nào chạy trước.
SCHEMA = """
CREATE TABLE versions(id INTEGER PRIMARY KEY, doc TEXT, sha TEXT, original TEXT, name TEXT,
    acl TEXT, metadata TEXT, status TEXT DEFAULT 'QUEUED', error TEXT, UNIQUE(doc,sha,acl,metadata));
CREATE TABLE active(doc TEXT PRIMARY KEY, version INTEGER);
CREATE TABLE pages(version INTEGER, page INTEGER, reviews TEXT, PRIMARY KEY(version,page));
CREATE TABLE page_reads(version INTEGER, page INTEGER, regions TEXT, PRIMARY KEY(version,page));
CREATE TABLE chunks(id INTEGER PRIMARY KEY, version INTEGER, page INTEGER, raw TEXT,
    normalized TEXT, evidence TEXT, vec BLOB);
CREATE TABLE extraction_pages(version INTEGER NOT NULL, page INTEGER NOT NULL,
    regions TEXT NOT NULL, reviews TEXT NOT NULL, PRIMARY KEY(version,page));
"""


def pdf(path, count):
    with pymupdf.open() as doc:
        for _ in range(count):
            doc.new_page()
        doc.save(path)
    return str(path)


def line(text, engine='pdf', block=1):
    return dict(text=text, engine=engine, block_id=block, box=[0, 0, 1, .1])


def review(status='PENDING', blocking=True):
    return dict(status=status, blocking=blocking, box=[0, 0, 1, .1])


@pytest.fixture
def store(tmp_path):
    db = sqlite3.connect(tmp_path / 'index.sqlite3')
    db.executescript(SCHEMA)
    add = lambda vid, name, status, pages: db.execute(
        "INSERT INTO versions(id,doc,sha,original,name,acl,metadata,status) VALUES(?,?,?,?,?,?,?,?)",
        (vid, 'd%d' % vid, 's%d' % vid, pdf(tmp_path / name, pages), name, '["noi-bo"]', '{}', status))
    # 1: published digital text with a blank page and a table. / Văn bản số đã công bố, có trang trắng và bảng.
    add(1, 'text.pdf', 'READY', 3)
    table = dict(kind='table', engine='pdf-table', text='a b', block_id=9, cells=[
        dict(row=0, column=0, row_end=1, column_end=1, text='Tên'), dict(row=0, column=1, row_end=1, column_end=2, text='Giá|trị'),
        dict(row=1, column=0, row_end=2, column_end=2, text='gộp\nhai cột')])
    for page, regions in ((1, [line('Dòng một'), line('Dòng hai'), line('Khối mới', block=2)]), (2, []),
                          (3, [line('Trước bảng'), table, line('<b>không phải HTML</b>', block=3)])):
        db.execute('INSERT INTO pages VALUES(?,?,?)', (1, page, '[]'))
        db.execute('INSERT INTO page_reads VALUES(?,?,?)', (1, page, json.dumps(regions)))
    # 2: scan halfway read, waiting for review: 2 of 5 pages stored. / Bản quét đọc dở, chờ xác minh.
    add(2, 'scan.pdf', 'NEEDS_REVIEW', 5)
    db.execute('INSERT INTO extraction_pages VALUES(2,1,?,?)', (json.dumps([line('OCR một', 'ocr2docx', None)]),
               json.dumps([review(), review(), review(blocking=False), review('APPROVED')])))
    db.execute('INSERT INTO extraction_pages VALUES(2,2,?,?)', (json.dumps([line('native'), line('ocr', 'ocr2docx-grid')]),
               json.dumps([review()])))
    # 3: oldest layout, text only in chunks. / Kho cũ nhất, chữ chỉ có trong chunks.
    add(3, 'legacy.pdf', 'READY', 1)
    db.execute("INSERT INTO pages VALUES(3,1,'[]')")
    db.execute("INSERT INTO chunks(version,page,raw,evidence) VALUES(3,1,'Câu cũ.','{}')")
    db.commit(); db.close()
    return tmp_path


def test_page_list_kinds_and_counts(store):
    listed = page_list(store, 1)
    assert listed['id'] == '1' and listed['name'] == 'text.pdf' and listed['page_count'] == 3
    assert [(p['kind'], p['chars'] > 0) for p in listed['pages']] == [('text', True), ('blank', False), ('text', True)]
    scan = page_list(store, 2)
    assert scan['page_count'] == 5
    assert [p['kind'] for p in scan['pages']] == ['ocr', 'mixed', 'unread', 'unread', 'unread']
    assert page_list(store, 3)['pages'] == [dict(page=1, kind='text', chars=7)]
    assert page_list(store, 99) is None


def test_page_markdown_paragraphs_and_table(store):
    first = page_content(store, 1, 1)
    assert first == dict(page=1, kind='text', markdown='Dòng một\nDòng hai\n\nKhối mới')
    table = page_content(store, 1, 3)['markdown'].split('\n\n')
    assert table[1].splitlines() == ['| Tên | Giá\\|trị |', '| --- | --- |', '| gộp hai cột |  |']
    # Document text stays raw text; the UI renders it without innerHTML. / Chữ tài liệu giữ nguyên dạng thô.
    assert table[2] == '<b>không phải HTML</b>'
    assert page_content(store, 1, 2) == dict(page=2, kind='blank', markdown='')


def test_unread_and_wrong_page_numbers(store):
    assert page_content(store, 2, 4) == dict(page=4, kind='unread', markdown='')
    for version, page in ((2, 6), (2, 0), (1, 4), (99, 1)):
        assert page_content(store, version, page) is None


def test_page_count_falls_back_when_source_is_gone(store):
    (store / 'scan.pdf').unlink()
    assert page_list(store, 2)['page_count'] == 2
    assert page_content(store, 2, 3) is None


def test_pending_review_survives_restart_and_drops_after_review(store, monkeypatch):
    # Rebuild jobs from disk only, as startup does. / Dựng lại tác vụ chỉ từ đĩa như lúc khởi động.
    monkeypatch.setattr(app, 'jobs', {})
    monkeypatch.setattr(app, 'queue_read', lambda job, version, image=False: None)
    with closing(sqlite3.connect(store / 'index.sqlite3')) as db:
        for vid, name, status in db.execute('SELECT id,name,status FROM versions'):
            app.schedule(vid, name, status)
        assert pending_count(db, 2) == 3
    items = {i['id']: i for i in document_items(store, app.jobs, app.public_job)}
    assert {k: (v['pending_review'], v['pending_reviews']) for k, v in items.items()} == {
        'doc-1': (0, 0), 'doc-2': (3, 3), 'doc-3': (0, 0)}
    with closing(sqlite3.connect(store / 'index.sqlite3')) as db, db:
        reviews = [review('APPROVED')]
        db.execute('UPDATE extraction_pages SET reviews=? WHERE version=2 AND page=2', (json.dumps(reviews),))
    # approve_source() makes this call after its commit; without it the spacing window may apply.
    # approve_source() gọi hàm này sau khi commit; không gọi thì có thể rơi vào khoảng giãn.
    from app_server.review_visibility import invalidate_pending
    invalidate_pending()
    assert {i['id']: i['pending_review'] for i in document_items(store, app.jobs, app.public_job)}['doc-2'] == 2


def test_pending_scan_runs_only_after_a_commit(store, monkeypatch):
    # The UI polls every 800 ms; an unchanged store must not be rescanned. / Kho không đổi thì không quét lại.
    from app_server import review_visibility as rv
    calls = []
    real = rv.pending_reviews
    monkeypatch.setattr(rv, 'pending_reviews', lambda db: calls.append(1) or real(db))
    assert rv.cached_pending(store)[2] == 3
    assert rv.cached_pending(store)[2] == 3 and len(calls) == 1
    with closing(sqlite3.connect(store / 'index.sqlite3')) as db, db:
        db.execute('DELETE FROM extraction_pages WHERE version=2 AND page=1')
    # Once the spacing window passed, a commit is recounted. / Hết khoảng giãn thì commit được đếm lại.
    monkeypatch.setitem(rv._cache, 'next_at', 0.)
    assert rv.cached_pending(store)[2] == 1 and len(calls) == 2


def test_recount_is_spaced_while_ingestion_commits(store, monkeypatch):
    # Each scan "costs" 1 s; commits every poll may recount at most once per 20 s (5%).
    # Mỗi lượt quét "tốn" 1 s; commit liên tục chỉ được đếm lại tối đa mỗi 20 s (5%).
    from types import SimpleNamespace
    from app_server import review_visibility as rv
    now = [100.0]; calls = []
    real = rv.pending_reviews
    def scan(db):
        calls.append(now[0]); now[0] += 1
        return real(db)
    monkeypatch.setattr(rv, 'time', SimpleNamespace(monotonic=lambda: now[0]))
    monkeypatch.setattr(rv, 'pending_reviews', scan)
    commit = lambda sql, *a: (lambda db: (db.execute(sql, a), db.commit(), db.close()))(sqlite3.connect(store / 'index.sqlite3'))
    assert rv.cached_pending(store)[2] == 3 and len(calls) == 1  # app start counts at once
    commit('CREATE TABLE progress(x)')
    for _ in range(20):
        now[0] += .8
        commit('INSERT INTO progress VALUES(1)')
        rv.cached_pending(store)
    # 16 s of polling after a 1 s scan: no recount yet, the known count is served.
    assert len(calls) == 1 and rv.cached_pending(store)[2] == 3
    now[0] += 4; commit('INSERT INTO progress VALUES(1)')
    rv.cached_pending(store); assert len(calls) == 2 and calls[1] - calls[0] >= 20
    # A saved review recounts at once. / Lưu xác minh thì đếm lại ngay.
    commit('DELETE FROM extraction_pages WHERE version=2 AND page=1')
    assert rv.cached_pending(store)[2] == 3
    rv.invalidate_pending()
    assert rv.cached_pending(store)[2] == 1 and len(calls) == 3
    # A version changing status recounts at once. / Phiên bản đổi trạng thái thì đếm lại ngay.
    commit("UPDATE extraction_pages SET reviews='[]' WHERE version=2")
    commit("UPDATE versions SET status='READY' WHERE id=2")
    assert rv.cached_pending(store).get(2, 0) == 0 and len(calls) == 4


def test_store_without_extraction_table(tmp_path):
    db = sqlite3.connect(tmp_path / 'index.sqlite3')
    db.executescript(SCHEMA.replace('CREATE TABLE extraction_pages', 'CREATE TABLE unused'))
    db.execute("INSERT INTO versions(id,doc,sha,name,acl,metadata,status) VALUES(1,'d','s','x.pdf','[\"noi-bo\"]','{}','READY')")
    db.commit(); db.close()
    item = document_items(tmp_path, {'doc-1': app.new_job('doc-1', 'x.pdf')}, app.public_job)
    assert item[0]['pending_review'] == 0
