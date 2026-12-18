"""Apply only explicit, source-confirmed V5 edits in a new immutable version. / Chỉ áp dụng sửa V5 đã xác nhận nguồn vào phiên bản bất biến mới."""
import hashlib
import json
from .source_fusion import protected, stable_id
from .ingestion_state import PIPELINE_REVISION
from language_core.engine_edits import Edit
from language_core.grammar_checks import validate_grammar
from language_core.word_mapping import verified_offset


def _sha(text):
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


def _locate(text, refs, issue):
    """Require an exact revision and a single original source interval. / Yêu cầu đúng revision và một vùng nguồn gốc duy nhất."""
    a,b=issue['start'],issue['end']
    if (_sha(text)!=issue['paragraph_sha256'] or b!=a+len(issue['original'])
            or verified_offset(text,issue['original'],a) is None):
        raise ValueError('STALE_LANGUAGE_ISSUE')
    matches=[r for r in refs if r['start']<=a<b<=r['end'] and r.get('mapping_kind','identity')=='identity']
    if len(matches)!=1:
        raise ValueError('LANGUAGE_EDIT_REQUIRES_SINGLE_SOURCE_SPAN')
    if not issue['suggestion'].strip() or protected(issue['original'])!=protected(issue['suggestion']):
        raise ValueError('PROTECTED_LANGUAGE_EDIT')
    edit=Edit(issue['kind'],issue['original'],issue['suggestion'],issue['reason'],a)
    if edit.kind not in ('chinh_ta','thieu_tu','thua_tu') or not validate_grammar(text,edit):
        raise ValueError('INVALID_LANGUAGE_EDIT')
    return matches[0]


def approve_language(db,version,issue_id,*,confirmed=False):
    """Create a new version only after the operator verifies the PDF image. / Chỉ tạo phiên bản mới sau khi người dùng đối chiếu ảnh PDF."""
    if not confirmed:
        raise ValueError('EXPLICIT_SOURCE_CONFIRMATION_REQUIRED')
    with db:
        db.execute('BEGIN IMMEDIATE')
        row=db.execute("SELECT * FROM versions WHERE id=? AND status<>'DELETED'",(version,)).fetchone()
        if row is None or db.execute('SELECT max(id) FROM versions WHERE doc=?',(row['doc'],)).fetchone()[0]!=version:
            raise ValueError('LATEST_VERSION_REQUIRED')
        if row['status'] not in ('READY','FAILED'):
            raise ValueError('SOURCE_VERSION_NOT_STABLE')
        hits=[]
        for (record,) in db.execute('SELECT record FROM paragraph_records WHERE version=?',(version,)):
            p=json.loads(record)
            hits.extend((p,i) for i in p.get('linguistic_issues',[]) if i['issue_id']==issue_id)
        if len(hits)!=1:
            raise ValueError('LANGUAGE_ISSUE_NOT_FOUND_OR_AMBIGUOUS')
        p,issue=hits[0]
        ref=_locate(p['text'],p['source_refs'],issue)
        meta=json.loads(row['metadata'])
        if meta.get('ingestion_revision')!=PIPELINE_REVISION:
            raise ValueError('INGESTION_REVISION_MISMATCH')
        sig=db.execute('SELECT signature FROM ingestion_runs WHERE version=?',(version,)).fetchone()
        if not sig: raise ValueError('INGESTION_SIGNATURE_MISSING')
        # Keep source evidence and exact edit; confirmation is a human attestation, not a model claim. / Giữ bằng chứng và sửa đổi chính xác; xác nhận là của con người, không phải model.
        approved=dict(issue,parent_id=p['id'],source_verified=True,source_ref=ref)
        meta.setdefault('language_approvals',[]).append(approved)
        meta['ingestion_signature']=sig[0]
        cols=[row[k] for k in ('doc','sha','original','name','acl')]
        return db.execute("INSERT INTO versions(id,doc,sha,original,name,acl,metadata) VALUES(1+max(COALESCE((SELECT max(id) FROM versions),0),COALESCE((SELECT value FROM database_state WHERE key='retired_version'),0)),?,?,?,?,?,?)",
                          (*cols,json.dumps(meta,ensure_ascii=False,sort_keys=True))).lastrowid


def apply_language_approvals(paragraphs,approvals,seen):
    """Replay exact approvals in revision order; preserve raw text and source maps. / Phát lại duyệt đúng thứ tự revision, giữ chữ gốc và ánh xạ nguồn."""
    grouped={p['id']:p for p in paragraphs}
    for issue in approvals:
        p=grouped.get(issue['parent_id'])
        if p is None: continue
        if not issue.get('source_verified') or issue['issue_id'] in seen:
            raise ValueError('INVALID_LANGUAGE_APPROVAL')
        text,refs=p['text'],p['source_refs']
        ref=_locate(text,refs,issue)
        if ref!=issue['source_ref']:
            raise ValueError('STALE_LANGUAGE_SOURCE_MAPPING')
        p.setdefault('raw_text',text)
        p.setdefault('raw_source_refs',refs)
        a,b=issue['start'],issue['end']
        new=issue['suggestion']; delta=len(new)-(b-a)
        source_a=ref['source_start']+a-ref['start']; source_b=source_a+b-a
        updated=[]
        for r in refs:
            if r is ref:
                if r['start']<a:
                    updated.append(dict(r,end=a,source_end=source_a))
                # The human-confirmed replacement maps to the source image span, not a fictional word box. / Ánh xạ bản sửa đã xác nhận về vùng ảnh nguồn, không tự tạo khung từ.
                updated.append(dict(r,start=a,end=a+len(new),source_start=source_a,source_end=source_b,
                                    mapping_kind='verified_edit',approval_id=issue['issue_id'],target_start=0,target_end=len(new)))
                if b<r['end']:
                    updated.append(dict(r,start=a+len(new),end=r['end']+delta,source_start=source_b))
            elif r['start']>=b:
                updated.append(dict(r,start=r['start']+delta,end=r['end']+delta))
            else:
                updated.append(r)
        p['text']=text[:a]+new+text[b:]
        p['source_refs']=updated
        p.setdefault('corrections',[]).append(issue)
        seen.add(issue['issue_id'])
