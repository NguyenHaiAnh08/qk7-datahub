"""Hide superseded intake attempts without deleting the serving revision. / Ẩn lượt nạp đã bị thay thế, không xóa phiên bản đang phục vụ."""
import json
from contextlib import closing
import sqlite3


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


def visible_jobs(root,jobs):
    """Filter only intake presentation; keep audit history and active DB pointers. / Chỉ lọc trình bày luồng nạp; giữ lịch sử kiểm toán và con trỏ DB đang hoạt động."""
    with closing(sqlite3.connect((root/'index.sqlite3').as_uri()+'?mode=ro',uri=True)) as db:
        rows=db.execute("SELECT id,doc,sha,acl,status,metadata FROM versions WHERE status<>'DELETED'").fetchall()
    hidden=superseded_versions(rows)
    return [job for key,job in jobs.items() if key.startswith('doc-') and int(key[4:]) not in hidden]
