"""Local RAG workspace / Không gian làm việc RAG cục bộ."""
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import time
from uuid import uuid4

from Luong1_Nap_Tai_Lieu.index import clean_deleted_files, connect, queue_deleted_files
from Luong1_Nap_Tai_Lieu.pipeline import open_document, worker_lock

from app_server import app_state as s

def document_reads(version):
    """Read authorized saved pages / Đọc trang đã lưu có quyền nội bộ."""
    with closing(sqlite3.connect((s.data_root/"index.sqlite3").as_uri()+"?mode=ro", uri=True)) as db:
        row = db.execute("""SELECT name FROM versions WHERE id=? AND status<>'DELETED'
                            AND 'noi-bo' IN (SELECT value FROM json_each(acl))""", (version,)).fetchone()
        if not row:
            return None
        # Same saved-page lookup as the per-page view. / Dùng chung cách đọc trang đã lưu với màn xem theo trang.
        from app_server.page_reads import stored_pages
        return dict(name=row[0], pages=stored_pages(db, version))


def approve_source(version, request):
    """Commit source review and resume processing / Lưu xác minh nguồn và tiếp tục xử lý."""
    from Luong1_Nap_Tai_Lieu.duyet import approve
    from Luong1_Nap_Tai_Lieu.ingestion_locks import version_lock
    from Luong1_Nap_Tai_Lieu.batch_approval import pending_cards, save_choice, finish_choices, populate_automatic_choices, remember_matching
    from Luong1_Nap_Tai_Lieu.quality_gate import pending_count
    from Luong1_Nap_Tai_Lieu.transaction_manager import retry_busy
    if request.get('action') not in ('cards','finish') and request.get('confirmed') is not True:
        raise ValueError('Cần xác nhận đã đối chiếu trực tiếp PDF nguồn.')
    version=int(version)
    action=request.get('action')
    if action=='choose':
        # A running document takes the choice now and applies it on its next run.
        # Tài liệu đang chạy nhận lựa chọn ngay và áp dụng ở lượt chạy kế tiếp.
        from Luong1_Nap_Tai_Lieu.review_queue import queue_choice
        def queued():
            with closing(connect(s.data_root)) as db:
                return queue_choice(db,version,request)
        with closing(connect(s.data_root)) as db:
            state=db.execute("SELECT status FROM versions WHERE id=? AND 'noi-bo' IN (SELECT value FROM json_each(acl))",(version,)).fetchone()
        if state and state['status'] in ('RUNNING','QUEUED'):
            return retry_busy(queued)
    def operation():
        """Lock each review mutation / Khóa phiên bản khi ghi xác minh."""
        with version_lock(s.data_root,version), closing(connect(s.data_root)) as db:
            row=db.execute("SELECT name,status FROM versions WHERE id=? AND 'noi-bo' IN (SELECT value FROM json_each(acl))",(version,)).fetchone()
            if not row or row['status'] not in ('NEEDS_REVIEW','FAILED','READY'):
                raise ValueError('Phiên bản không đủ điều kiện xác minh.')
            if action=='cards':
                cards=(populate_automatic_choices(db,version,optional=s.cfg.get('auto_source_review',True),incremental=True)
                       if row['status'] in ('NEEDS_REVIEW','FAILED') else pending_cards(db,version))
                return dict(cards=cards,version=version,name=row['name']) if not cards and row['status']!='READY' else {'cards':cards}
            if action=='choose':
                saved=save_choice(db,version,request,incremental=True)
                # C9/C10: the words just verified resolve other cards with the same dispute.
                # Từ vừa xác minh tự giải các thẻ khác có cùng chỗ khác biệt.
                updates=[]
                remembered=remember_matching(db,version,updates=updates) if s.cfg.get('auto_source_review',True) else []
                saved=dict(saved,remembered=remembered,updates=updates)
                # Go on only when no card is left anywhere: a run per finished page reloads the models each time.
                # Chỉ chạy tiếp khi cả tài liệu hết thẻ: chạy theo từng trang phải nạp lại model mỗi lần.
                done=int(request['page']) if saved['page_ready'] else None
                return saved if pending_count(db,version,skip=done) else dict(saved,version=version,name=row['name'])
            if action=='finish': new_id=finish_choices(db,version)
            else:
                new_id=approve(db,version,int(request['page']),int(request['index']),request.get('text'),
                               cells=request.get('cells'),image_only=request.get('image_only') is True,
                               no_content=request.get('no_content') is True)
            return {'version':new_id,'name':row['name']}
    try:
        result=retry_busy(operation)
    except sqlite3.OperationalError as exc:
        # Only contention can defer a choice. / Chỉ hoãn lựa chọn khi có tranh chấp khóa.
        code = (getattr(exc, 'sqlite_errorcode', None) or 0) & 255
        if action!='choose' or code not in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
            raise
        return retry_busy(queued)
    # The saved review must show in /api/docs at once, not after the ingestion throttle.
    # Xác minh vừa lưu phải hiện ngay ở /api/docs, không chờ nhịp giãn khi đang nạp.
    from app_server.review_visibility import invalidate_pending
    invalidate_pending()
    if 'version' in result:
        with s.LOCK:
            if action in ('choose','cards'):
                key='doc-'+str(version)
                job=s.jobs.get(key)
                # One worker per document: a second one would wait on the version lock and fail the shared job.
                # Mỗi tài liệu một worker: worker thứ hai sẽ chờ khóa phiên bản rồi làm hỏng tác vụ dùng chung.
                if job and job.get('status') in ('queued','running'):
                    job['_rerun']=True
                else:
                    s.queue_read(job or s.new_job(key,result['name'],request.get('dev') is True),version)
                return dict(saved=True,id=key,resumed=True,cards=result.get('cards',[]),remembered=result.get('remembered',[]),
                            updates=result.get('updates',[]))
            return {'id':s.schedule(result['version'],result['name'],'QUEUED',request.get('dev') is True)}
    return result


def duplicate_versions():
    """Find readable duplicates / Tìm các bản trùng có quyền đọc."""
    with closing(sqlite3.connect((s.data_root/"index.sqlite3").as_uri()+"?mode=ro", uri=True)) as db:
        return [str(row[0]) for row in db.execute("""
            WITH visible AS (
                SELECT id, sha, doc FROM versions v WHERE status<>'DELETED'
                AND 'noi-bo' IN (SELECT value FROM json_each(v.acl))
            )
            SELECT id FROM visible
            WHERE sha IN (SELECT sha FROM visible GROUP BY sha HAVING count(DISTINCT doc)>1)
        """)]


def delete_document(version):
    """Remove authorized versions without reusing IDs / Gỡ bản được phép, không cấp lại ID cũ."""
    with s.LOCK, closing(connect(s.data_root)) as db, db:
        db.execute('BEGIN IMMEDIATE')
        source = db.execute("""SELECT doc FROM versions v WHERE id=? AND status<>'DELETED'
            AND 'noi-bo' IN (SELECT value FROM json_each(v.acl))""", (version,)).fetchone()
        if not source:
            raise ValueError("Tài liệu không còn trong kho.")
        versions = db.execute("""SELECT id, status, original FROM versions v WHERE doc=?
            AND 'noi-bo' IN (SELECT value FROM json_each(v.acl))""", (source[0],)).fetchall()
        keys = ["doc-"+str(row["id"]) for row in versions]
        if any(row["status"]=="RUNNING" for row in versions) or any(
            s.jobs.get(key,{}).get("status") in ("running","pausing") for key in keys
        ):
            raise ValueError("Tài liệu đang được xử lý. Hãy thử lại sau khi hoàn tất.")
        queue_deleted_files(db, s.data_root, versions)
        for row in versions:
            vid = (row["id"],)
            db.execute("DELETE FROM active WHERE version=?", vid)
            db.execute("DELETE FROM search WHERE rowid IN (SELECT id FROM chunks WHERE version=?)", vid)
            for table in ("chunks", "pages", "page_reads"):
                db.execute(f"DELETE FROM {table} WHERE version=?", vid)
            db.execute("""UPDATE versions SET doc=NULL, status='DELETED', name=NULL,
                       original=NULL, sha=NULL, acl='[]', metadata='{}', error=NULL WHERE id=?""", vid)
        db.commit()
        for key in keys:
            s.jobs.pop(key, None)
        clean_deleted_files(db, s.data_root)
        return keys


def reset_databases(request):
    """Require two confirmations before reset / Cần hai xác nhận trước khi dọn dữ liệu."""
    if request.get("phrase") != "XÁC NHẬN XÓA":
        raise ValueError("Cụm từ xác nhận chưa chính xác.")
    with s.LOCK:
        if "challenge" not in request:
            token = uuid4().hex
            s.reset_confirmation = (token, time.monotonic()+120)
            return {"challenge":token}
        if not s.reset_confirmation or request["challenge"] != s.reset_confirmation[0] or time.monotonic() > s.reset_confirmation[1]:
            raise ValueError("Xác nhận đã hết hạn. Hãy bắt đầu lại.")
        s.reset_confirmation = None
        if any(job["status"] in {"running","pausing"} for job in s.jobs.values()):
            raise ValueError("Có tác vụ đang chạy. Hãy đợi hoàn tất hoặc tạm dừng việc nạp rồi xác nhận lại.")
        history = Path(os.getenv("RAG_FLOW_HISTORY", s.data_root/"phien.sqlite3"))
        with worker_lock(s.data_root), closing(connect(s.data_root)) as db, db:
            db.execute("ATTACH DATABASE ? AS history", (str(history),))
            db.execute("BEGIN IMMEDIATE")
            queue_deleted_files(db, s.data_root, db.execute("SELECT id,original FROM versions"))
            db.execute("""INSERT INTO database_state VALUES(
                'retired_version', COALESCE((SELECT max(id) FROM versions),0))
                ON CONFLICT(key) DO UPDATE SET value=max(value,excluded.value)""")
            for table in ("search", "chunks", "page_reads", "pages", "active", "versions"):
                db.execute(f"DELETE FROM {table}")
            db.execute("CREATE TABLE IF NOT EXISTS history.turns(owner,question,answer,sources)")
            db.execute("DELETE FROM history.turns")
            db.commit()
            clean_deleted_files(db, s.data_root, legacy=True)
        removed = list(s.jobs)
        s.jobs.clear()
        s.reset_generation += 1
        return {"removed":removed}


def preview_claim_source(version, chunk, acl=("noi-bo",)):
    """Read visible active chunks / Đọc đoạn đang phục vụ có quyền xem."""
    with closing(sqlite3.connect((s.data_root/"index.sqlite3").as_uri()+"?mode=ro", uri=True)) as db:
        row = db.execute("""SELECT c.raw, c.page FROM chunks c
                            JOIN versions v ON c.version=v.id
                            JOIN active a ON a.version=v.id AND a.doc=v.doc
                            WHERE c.id=? AND v.id=? AND v.status='READY'
                            AND EXISTS (SELECT 1 FROM json_each(v.acl)
                                WHERE value IN (SELECT value FROM json_each(?)))""",
                         (chunk, version, json.dumps(acl))).fetchone()
    return {"text": row[0], "page": row[1]} if row else None


def preview_source(version, page=None, *, acl=("noi-bo",), active_only=False):
    """Preview authorized source pages / Xem trang nguồn có quyền đọc."""
    with closing(sqlite3.connect((s.data_root/"index.sqlite3").as_uri()+"?mode=ro", uri=True)) as db:
        row = db.execute("""SELECT name,original FROM versions v WHERE id=? AND status<>'DELETED'
                            AND (?=0 OR (v.status='READY' AND EXISTS (
                                SELECT 1 FROM active a WHERE a.version=v.id AND a.doc=v.doc)))
                            AND EXISTS (SELECT 1 FROM json_each(v.acl)
                                WHERE value IN (SELECT value FROM json_each(?)))""",
                         (version, int(active_only), json.dumps(acl))).fetchone()
    if not row:
        return None
    path = Path(row[1])
    if not path.is_file():
        return None
    with open_document(path,path.suffix) as doc:
        if page is None:
            return {"name":row[0],"pages":doc.page_count,
                    "sizes":[[sheet.rect.width,sheet.rect.height] for sheet in doc]}
        if not 1 <= page <= doc.page_count:
            return None
        sheet = doc[page-1]
        import pymupdf
        scale = min(2, 2200/max(sheet.rect.width,sheet.rect.height))
        return sheet.get_pixmap(matrix=pymupdf.Matrix(scale,scale),alpha=False).tobytes("png")

