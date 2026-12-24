"""Save review decisions as a new version while the old READY version serves queries. / Lưu quyết định duyệt dưới một phiên bản mới để bản READY cũ tiếp tục phục vụ."""
import json

from .source_fusion import candidate, stable_id
from .ingestion_state import PIPELINE_REVISION


# Sơ đồ 01 · Bước 5 · Duyệt vùng mâu thuẫn.
# Số trang và chỉ số phiếu xác định vùng cần sửa; văn bản xác nhận đi vào phiên bản mới.
def approve(db, version, page, index, text=None, *, cells=None, image_only=False, no_content=False):
    """Validate the pending region and persist the correction in the queue. / Kiểm tra đúng vùng chờ rồi đưa bản sửa vào hàng đợi bền vững."""
    return approve_many(db, version, [dict(page=page,index=index,text=text,cells=cells,image_only=image_only,no_content=no_content)])


def approve_many(db, version, decisions):
    """Create exactly one revision for a set of verified source decisions. / Tạo đúng một phiên bản sửa từ tập quyết định nguồn đã xác minh."""
    if not decisions or len(decisions)>10000:
        raise ValueError('INVALID_REVIEW_BATCH')
    with db:
        # Hold the write lock from latest-version validation through revision creation. / Giữ quyền ghi từ lúc kiểm tra bản mới nhất cho tới khi tạo xong bản sửa.
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM versions WHERE id=?", (version,)).fetchone()
        if not row:
            raise ValueError("Không tìm thấy phiên bản")
        if row["status"] not in ("READY","FAILED","NEEDS_REVIEW"):
            raise ValueError("SOURCE_VERSION_NOT_STABLE")
        latest = db.execute("SELECT max(id) FROM versions WHERE doc=?", (row["doc"],)).fetchone()[0]
        if latest != version:
            raise ValueError("Hãy duyệt phiên bản mới nhất của tài liệu")
        meta = json.loads(row['metadata'])
        # Old extraction signatures must not be attached to new revisions.
        # Không tạo revision mới với checkpoint thuộc thuật toán cũ.
        if meta.get('ingestion_revision') not in (None,PIPELINE_REVISION):
            raise ValueError('INGESTION_REVISION_MISMATCH: lập chỉ mục lại (reindex) phiên bản trước khi hoàn tất xác minh')
        entries = []
        seen = set()
        for decision in decisions:
            page,index = int(decision['page']),int(decision['index'])
            text,cells,image_only = decision.get('text'),decision.get('cells'),decision.get('image_only',False)
            no_content = decision.get('no_content') is True
            if (page,index) in seen or index<0 or (not image_only and not no_content and cells is None and (not isinstance(text,str) or not text.strip())):
                raise ValueError('INVALID_REVIEW_DECISION')
            seen.add((page,index))
            record=db.execute('SELECT reviews FROM extraction_pages WHERE version=? AND page=?',(version,page)).fetchone()
            reviews=json.loads(record[0]) if record else []
            if index>=len(reviews) or reviews[index]['status']!='PENDING':
                raise ValueError('STALE_REVIEW_DECISION')
            review=reviews[index]
            if decision.get('signature') and decision['signature']!=stable_id(review):
                raise ValueError('STALE_REVIEW_SIGNATURE')
            entry=dict(page=page,box=review['box'],text=text)
            entry.update({k:decision[k] for k in ('memory','auto_rule') if decision.get(k)})
            if 'auto_score' in decision:
                from .source_layout.selection import auto_choice
                automatic=auto_choice(review)
                if automatic is None or automatic['text']!=text:
                    raise ValueError('STALE_AUTO_REVIEW')
                entry.update(automatic)
            if cells is not None:
                _validate_cells(review,cells)
                entry['cells']=cells
            if no_content:
                entry['no_content']=True
            if image_only:
                if not review.get('standalone') and review.get('code')!='NO_TEXT_READ':
                    raise ValueError('IMAGE_ONLY_REQUIRES_STANDALONE_REGION')
                entry['image_only']=True
            if review.get('owner_id'):
                entry['owner_id']=review['owner_id']
                entry['source_signature']=stable_id(review.get('readings',[]))
            entries.append(entry)
        meta.setdefault('corrections',[]).extend(entries)
        # Persist the supersession link so the old intake card stays hidden after restart. / Lưu liên kết thay thế để thẻ nạp cũ vẫn ẩn sau khi khởi động lại.
        meta['review_parent_version']=version
        bound=db.execute('SELECT signature FROM ingestion_runs WHERE version=?',(version,)).fetchone()
        if bound:
            meta['ingestion_signature']=bound[0]
        meta['ingestion_revision']=PIPELINE_REVISION
        # Reuse the original file and ACL; initialize the new version as QUEUED. / Phiên bản mới dùng lại bản gốc và ACL. Cơ sở dữ liệu đặt trạng thái ban đầu là QUEUED.
        cols = [row[k] for k in ("doc","sha","original","name","acl")]
        new_id = db.execute("INSERT INTO versions(id,doc,sha,original,name,acl,metadata) VALUES(1+max(COALESCE((SELECT max(id) FROM versions),0),COALESCE((SELECT value FROM database_state WHERE key='retired_version'),0)),?,?,?,?,?,?)",
                          (*cols,json.dumps(meta,ensure_ascii=False,sort_keys=True))).lastrowid
        # Clone verified extraction when the algorithm signature is unchanged. Rebuild sentence/index records so cross-page provenance stays consistent. / Sao chép bản trích khi chữ ký thuật toán không đổi; dựng lại câu/chỉ mục để giữ nguồn nối trang.

        if bound and json.loads(row['metadata']).get('ingestion_revision')==PIPELINE_REVISION:
            records=db.execute('SELECT page,regions,reviews FROM extraction_pages WHERE version=? ORDER BY page',(version,)).fetchall()
            cloned=[]
            for source_page,raw,raw_reviews in records:
                regions,source_reviews=json.loads(raw),json.loads(raw_reviews)
                apply_review(regions,source_reviews,entries,source_page)
                # Review crops can be regenerated from the immutable PDF via preview API. / Có thể tạo lại ảnh xác minh từ PDF bất biến qua API xem trước.
                for review_item in source_reviews:
                    review_item.pop('image',None)
                cloned.append((new_id,source_page,json.dumps(regions,ensure_ascii=False),json.dumps(source_reviews,ensure_ascii=False)))
            if cloned:
                db.executemany('INSERT INTO extraction_pages VALUES(?,?,?,?)',cloned)
            if records:
                db.execute('INSERT INTO ingestion_runs VALUES(?,?)',(new_id,bound[0]))
        db.execute("DELETE FROM review_choices WHERE version=?",(version,))
        return new_id


def _resolution_audit(regions, review, item):
    # Preserve both sources on mixed decisions. / Ghi cả hai nguồn khi quyết định kết hợp.
    provenance = {k:item[k] for k in ('auto_rule','memory') if item.get(k)}
    if not provenance:
        return
    source = 'auto_rule' if 'auto_rule' in provenance else 'memory'
    review.update(confirmed_by=source, **provenance)
    for region in regions:
        if region.get('owner_id') == review.get('owner_id'):
            region.update(verified=False, auto_accepted=True, auto_engine=source, **provenance)


def apply_review(regions, reviews, corrections, page):
    """Apply a verified owner-group decision, never a nearest-box text replacement. / Áp dụng quyết định theo nhóm chủ vùng, không thay chữ bằng khung gần nhất."""
    for item in corrections:
        if item['page'] != page:
            continue
        owner=item.get('owner_id')
        if owner:
            targets=[r for r in reviews if r.get('owner_id')==owner and r.get('status')=='PENDING']
            if len(targets)!=1 or stable_id(targets[0].get('readings',[]))!=item.get('source_signature'):
                raise ValueError('STALE_SOURCE_APPROVAL: review the newly extracted source')
        else:
            # Legacy approvals can be replayed only at an unambiguous existing review region. / Chỉ phát lại duyệt cũ khi vùng xác minh hiện có không mơ hồ.
            targets=[r for r in reviews if r.get('status')=='PENDING' and
                     max(abs(a-b) for a,b in zip(r['box'],item['box'],strict=True))<.003]
            if len(targets)!=1:
                raise ValueError('LEGACY_APPROVAL_REQUIRES_REVIEW')
        review=targets[0]
        automatic='auto_score' in item
        if automatic:
            from .source_layout.selection import auto_choice
            choice=auto_choice(review)
            if choice is None or choice['text']!=item.get('text') or choice['auto_score']!=item['auto_score']:
                raise ValueError('STALE_AUTO_REVIEW')
        members=[(i,r) for i,r in enumerate(regions) if r.get('owner_id')==review.get('owner_id')]
        if automatic and len(members)!=1:
            raise ValueError('AUTO_REVIEW_REQUIRES_SINGLE_OWNER')
        if item.get('no_content'):
            # Operator says the region holds nothing to keep: its regions leave the source.
            # Người duyệt xác nhận vùng không có nội dung: các vùng của nó bị bỏ khỏi nguồn.
            regions[:]=[r for i,r in enumerate(regions) if i not in {j for j,_ in members}]
            review.update(status='NO_CONTENT',confirmed='',confirmed_by='operator')
            continue
        if item.get('image_only'):
            if members or (not review.get('standalone') and review.get('code')!='NO_TEXT_READ'):
                raise ValueError('INVALID_IMAGE_ONLY_DECISION')
            review.update(status='IMAGE_ONLY',confirmed='No indexable text confirmed by operator')
            continue
        if review.get('overlapping_owners'):
            raise ValueError('OVERLAPPING_OWNERS_REQUIRE_GROUP_REVIEW')
        if not members and review.get('code') not in ('NO_TEXT_READ','UNOWNED_INK'):
            raise ValueError('SOURCE_OWNER_NOT_FOUND')
        if any(r.get('kind')=='table' for _,r in members):
            # The legacy approval UI edits a string, not cells; do not destroy table structure. / Giao diện duyệt cũ sửa chuỗi, không sửa ô; phải giữ cấu trúc bảng.
            if item.get('cells') is not None:
                if len(members)!=1:
                    raise ValueError('AMBIGUOUS_TABLE_OWNER')
                _validate_cells(review,item['cells'])
                old=members[0][1]
                edits={(c['row'],c['column']):c['text'] for c in item['cells']}
                cells=[dict(c,text=edits[c['row'],c['column']],verified=True) for c in old['cells']]
                for c in cells:
                    # Retain the old OCR word boxes as audit data, not coordinates for edited text. / Giữ tọa độ OCR cũ để kiểm toán, không dùng làm tọa độ chữ đã sửa.
                    c['raw_word_boxes']=c.pop('word_boxes',[])
                rows={}
                for c in cells: rows.setdefault(c['row'],[]).append(c)
                text='\n'.join(' | '.join(c['text'] for c in sorted(row,key=lambda c:c['column'])) for _,row in sorted(rows.items()))
                replacement=candidate(dict(old,text=text,raw_text=old['text'],cells=cells,engine='human',score=1.,pending=False,verified=True),'human',page)
                replacement.update(owner_id=review['owner_id'],alternatives=[old])
                regions[members[0][0]]=replacement
                review.update(status='APPROVED',confirmed=text)
                continue
            if len(members)!=1 or item['text']!=members[0][1]['text']:
                raise ValueError('TABLE_APPROVAL_REQUIRES_CELL_EDITOR: confirm the exact table or re-extract')
            members[0][1].update(pending=False,verified=True,score=1.)
        else:
            # Exact human selection reuses the physical lines instead of flattening them.
            # Chọn bản đọc có sẵn giữ các dòng và tọa độ nguồn thật.
            if not automatic:
                from .source_layout.selection import apply_reading, AUDIT_ENGINES
                for reading in review.get('readings',[]):
                    if reading.get('text')!=item['text'] or reading.get('engine') in AUDIT_ENGINES:
                        continue
                    trial=list(regions); trial_review=dict(review)
                    if apply_reading(trial,trial_review,page,reading,policy='operator_selection',operator=True):
                        regions[:]=trial; review.update(trial_review); break
                else:
                    trial_review=None
                if trial_review is not None and trial_review.get('status')=='APPROVED':
                    _resolution_audit(regions, review, item)
                    continue
            engine='auto_rank' if automatic else ('auto_rule' if item.get('auto_rule') else 'memory' if item.get('memory') else 'human')
            layout={key:members[0][1][key] for key in ('page_type','page_size','columns','kind','block_id','line_id') if len(members)==1 and key in members[0][1]}
            if members:
                layout.update({key:members[0][1][key] for key in ('page_type','page_size','columns') if key in members[0][1]})
            replacement=candidate(dict(layout,text=item['text'],box=review['box'],engine=engine,
                                       score=item['auto_score'] if automatic else 1.),engine,page)
            replacement.update(owner_id=review['owner_id'],verified=not automatic,alternatives=[r for _,r in members])
            if automatic:
                replacement.update(auto_accepted=True,auto_engine=item['auto_engine'],auto_score=item['auto_score'])
            position=members[0][0] if members else len(regions)
            indices={i for i,_ in members}
            regions[:]=[r for i,r in enumerate(regions) if i not in indices]
            regions.insert(position,replacement)
            if not members:
                from .source_fusion import physical_order
                regions[:]=physical_order(regions)
        review.update(status='APPROVED',confirmed=item['text'],confirmed_by='auto_rank' if automatic else 'operator')
        _resolution_audit(regions, review, item)
        if automatic:
            review.update(auto_score=item['auto_score'],auto_engine=item['auto_engine'])


def _validate_cells(review,cells):
    """Require the exact original grid; editing the detected geometry needs re-extraction. / Cần đúng lưới gốc; đổi hình học đã phát hiện phải trích lại."""
    expected={(c['row'],c['column']) for c in review.get('table_cells',[])}
    if not expected or not isinstance(cells,list):
        raise ValueError('TABLE_REVIEW_REQUIRED')
    actual=set()
    for c in cells:
        if (not isinstance(c,dict) or type(c.get('row')) is not int or type(c.get('column')) is not int
                or not isinstance(c.get('text'),str)):
            raise ValueError('INVALID_TABLE_CELL')
        key=c['row'],c['column']
        if key in actual: raise ValueError('DUPLICATE_TABLE_CELL')
        actual.add(key)
    if actual!=expected or not any(c['text'].strip() for c in cells):
        raise ValueError('INCOMPLETE_TABLE_REVIEW')
