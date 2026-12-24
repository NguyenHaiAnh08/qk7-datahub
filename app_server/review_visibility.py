"""Hide superseded intake attempts without deleting the serving revision. / Ẩn lượt nạp đã bị thay thế, không xóa phiên bản đang phục vụ."""
import json
from contextlib import closing
from pathlib import Path
import sqlite3
import threading
import time


def superseded_versions(rows):
    """Recognize explicit approval lineage and legacy correction-prefix lineage. / Nhận diện quan hệ duyệt rõ ràng và quan hệ cũ qua tiền tố danh sách sửa."""
    by_doc={}; hidden=set()
    for row in rows:
        vid,doc,sha,acl,status,raw=row
        if status=='DELETED' or not doc:
            continue
        try:
            meta=json.loads(raw or '{}')
        except (TypeError,ValueError):
            continue
        by_doc.setdefault((doc,sha,acl),[]).append((int(vid),status,meta))
    for group in by_doc.values():
        group.sort()
        ids={v for v,_,_ in group}
        for i,(vid,_,meta) in enumerate(group):
            parent=meta.get('review_parent_version')
            if type(parent) is int and parent in ids and parent<vid:
                hidden.add(parent)
            corrections=meta.get('corrections',[])
            if not isinstance(corrections,list) or not corrections: continue
            # Old versions created before explicit lineage carried an append-only list. / Bản cũ chưa có quan hệ tường minh dùng danh sách chỉ thêm.
            for old,status,prev in group[:i]:
                before=prev.get('corrections',[])
                if (status in ('NEEDS_REVIEW','FAILED') and isinstance(before,list)
                        and len(corrections)>len(before) and corrections[:len(before)]==before):
                    hidden.add(old)
    return hidden


def pending_reviews(db):
    """Blocking source cards still open per version, read from disk like quality_gate.pending_count.
    Số thẻ nguồn chặn còn mở theo phiên bản, đọc từ đĩa giống quality_gate.pending_count."""
    # Jobs rebuilt at startup carry no in-memory count, so the store is the only truth.
    # Tác vụ dựng lại khi khởi động không có số trong bộ nhớ, nên kho trên đĩa là nguồn đúng duy nhất.
    try:
        return dict(db.execute("""SELECT e.version,count(*) FROM extraction_pages e, json_each(e.reviews) r
            WHERE json_extract(r.value,'$.status')='PENDING' AND COALESCE(json_extract(r.value,'$.blocking'),1)<>0
            GROUP BY e.version""").fetchall())
    except sqlite3.OperationalError:
        # A store never opened by a newer build has no extraction table yet. / Kho chưa từng mở bằng bản mới chưa có bảng trích.
        return {}


DUTY=.05  # Most of one core the recount may take while ingestion commits. / Tỷ lệ thời gian tối đa dành cho đếm lại khi đang nạp.
_cache=dict(path=None,db=None,stamp=None,states=None,pending={},next_at=0.,dirty=False)
_cache_lock=threading.Lock()


def invalidate_pending():
    """A review was saved: the next read recounts at once. / Vừa lưu xác minh: lượt đọc kế tiếp đếm lại ngay."""
    with _cache_lock:
        _cache['dirty']=True


def cached_pending(root):
    """Recount only after another connection commits; /api/docs is polled every 800 ms and the scan
    reads past the large regions column (≈1 s at 700 stored pages). While ingestion keeps committing,
    a recount waits until it can use at most DUTY of the time, returning the known count meanwhile.
    It runs at once on first use (app start), after a saved review and when a version changes status.
    Chỉ đếm lại khi kết nối khác đã commit; /api/docs bị gọi mỗi 800 ms và lượt quét phải đọc qua cột
    regions lớn (≈1 s với 700 trang). Khi đang nạp và commit liên tục, lượt đếm lại được giãn để chiếm
    không quá DUTY thời gian, giữa hai lượt trả số đã biết. Đếm ngay khi mới mở app, sau khi lưu
    xác minh và khi một phiên bản đổi trạng thái."""
    path=str(root/'index.sqlite3')
    with _cache_lock:
        if _cache['path']!=path:
            if _cache['db'] is not None: _cache['db'].close()
            _cache.update(path=path,db=sqlite3.connect(Path(path).as_uri()+'?mode=ro',uri=True,check_same_thread=False),
                          stamp=None,states=None,next_at=0.,dirty=True)
        db=_cache['db']
        stamp=db.execute('PRAGMA data_version').fetchone()[0]
        if stamp==_cache['stamp'] and not _cache['dirty']:
            return _cache['pending']
        # Status changes are cheap to see and must show at once. / Đổi trạng thái rẻ để phát hiện và phải hiện ngay.
        states=db.execute('SELECT id,status FROM versions').fetchall()
        started=time.monotonic()
        if _cache['dirty'] or states!=_cache['states'] or started>=_cache['next_at']:
            pending=pending_reviews(db)
            cost=time.monotonic()-started
            _cache.update(pending=pending,stamp=stamp,states=states,dirty=False,next_at=started+cost/DUTY)
        return _cache['pending']


def visible_jobs(root,jobs):
    """Filter only intake presentation; keep audit history and active DB pointers. / Chỉ lọc trình bày luồng nạp; giữ lịch sử kiểm toán và con trỏ DB đang hoạt động."""
    with closing(sqlite3.connect((root/'index.sqlite3').as_uri()+'?mode=ro',uri=True)) as db:
        rows=db.execute("SELECT id,doc,sha,acl,status,metadata FROM versions WHERE status<>'DELETED'").fetchall()
    hidden=superseded_versions(rows)
    return [job for key,job in jobs.items() if key.startswith('doc-') and int(key[4:]) not in hidden]


def document_items(root,jobs,project,pending=None):
    """/api/docs items with `pending_review` from disk; `pending_reviews` (older UI name) follows it.
    Pass `pending` counted outside the app lock so a rescan never blocks job state.
    Mục /api/docs có `pending_review` lấy từ đĩa; `pending_reviews` (tên giao diện cũ) theo cùng giá trị.
    Truyền `pending` đã đếm ngoài khóa ứng dụng để lượt quét lại không chặn trạng thái tác vụ."""
    pending=cached_pending(root) if pending is None else pending
    items=[]
    for job in visible_jobs(root,jobs):
        item=project(job); count=int(pending.get(int(job['id'][4:]),0))
        item.update(pending_review=count,pending_reviews=count)
        items.append(item)
    return items
