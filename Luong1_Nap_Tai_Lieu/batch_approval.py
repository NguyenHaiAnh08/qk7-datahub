"""Persist source choices in the current run / Lưu xác minh vào phiên hiện tại."""
import json
import math
import sqlite3
from contextlib import closing
from . import verified_lexicon
from .source_fusion import stable_id
from .duyet import approve_many, apply_review
from .source_layout.review_focus import text_focus, table_focus


def ranked_readings(review):
    """Rank readings by score / Xếp bản đọc theo điểm, không coi là xác suất."""
    unique = {}
    for reading in review.get('readings', []):
        if reading.get('engine') in ('ocr2docx-unresolved','ocr2docx-gap','table-grid','table-retry-audit'):
            continue
        if review.get('perfect_structural_block') and reading.get('score')==1.0:
            continue  # Structural issue, not a selectable reading / Lỗi cấu trúc, không phải lựa chọn.
        text = reading.get('text','')
        if not isinstance(text,str) or not text.strip():
            continue
        score = reading.get('score',0)
        score = float(score) if isinstance(score,(int,float)) and math.isfinite(score) else 0.
        score = max(0.,min(1.,score))
        key = ' '.join(text.split())
        old = unique.get(key)
        if old is None or score>old['score']:
            unique[key] = dict(text=text,score=score,engine=reading.get('engine',reading.get('origin','source')))
    return sorted(unique.values(),key=lambda item:(-item['score'],item['text']))[:2]


def pending_cards(db, version):
    """Load review cards and choices / Đọc thẻ xác minh và lựa chọn đã lưu."""
    saved={(p,i):(sig,json.loads(decision)) for p,i,sig,decision in db.execute(
        'SELECT page,review_index,signature,decision FROM review_choices WHERE version=?',(version,))}
    cards=[]
    root=verified_lexicon.library_root(db)
    lexicon=verified_lexicon.connect(root) if root else None
    for page,raw,reviews in db.execute('SELECT page,regions,reviews FROM extraction_pages WHERE version=? ORDER BY page',(version,)).fetchall():
        regions=json.loads(raw)
        for index,review in enumerate(json.loads(reviews)):
            if review.get('status')!='PENDING' or not review.get('blocking',True): continue
            sig=stable_id(review)
            table=next((r for r in regions if r.get('owner_id')==review.get('owner_id') and r.get('kind')=='table'),None)
            previous=saved.get((page,index))
            members=[r for r in regions if r.get('owner_id')==review.get('owner_id')]
            options=ranked_readings(review)
            focus={'cell_keys':table_focus(review,table)} if table else text_focus(review,members,options)
            # Show what this user chose before for the same readings. / Hiện lựa chọn trước đây cho cùng các bản đọc.
            for hunk in focus.get('hunks') or []:
                hint=verified_lexicon.suggestion(lexicon,hunk) if lexicon else None
                if hint: hunk['suggestion']={k:hint[k] for k in ('text','count','same_context')}
            cards.append(dict(page=page,index=index,signature=sig,box=review['box'],code=review.get('code'),severity=review.get('severity'),
                              options=options,focus=focus,structural_warning=bool(review.get('perfect_structural_block')),retry_status=review.get('retry_status'),cells=table.get('cells',[]) if table else None,
                              image_only=bool(review.get('standalone') and not any(r.get('owner_id')==review.get('owner_id') for r in regions)),
                              choice=previous[1] if previous and previous[0]==sig else None))
    if lexicon: lexicon.close()
    return cards


def save_choice(db,version,request,*,automatic=False,incremental=False,memory=None):
    """Validate before saving / Kiểm tra lựa chọn trên bản sao trước khi lưu."""
    with db:
        db.execute('BEGIN IMMEDIATE')
        row=db.execute('SELECT status,doc FROM versions WHERE id=?',(version,)).fetchone()
        if not row or row[0] not in ('NEEDS_REVIEW','FAILED'):
            raise ValueError('SOURCE_VERSION_NOT_STABLE')
        if db.execute('SELECT max(id) FROM versions WHERE doc=?',(row[1],)).fetchone()[0]!=version:
            raise ValueError('STALE_SOURCE_VERSION')
        page,index=int(request['page']),int(request['index'])
        raw=db.execute('SELECT regions,reviews FROM extraction_pages WHERE version=? AND page=?',(version,page)).fetchone()
        if not raw: raise ValueError('MISSING_REVIEW_PAGE')
        regions,reviews=map(json.loads,raw)
        if not 0<=index<len(reviews) or reviews[index].get('status')!='PENDING': raise ValueError('STALE_REVIEW')
        review=reviews[index];sig=stable_id(review)
        if request.get('signature')!=sig: raise ValueError('STALE_REVIEW_SIGNATURE')
        if request.get('confirmed') is not True: raise ValueError('SOURCE_CONFIRMATION_REQUIRED')
        decision={k:request[k] for k in ('text','cells','image_only') if k in request}
        if not decision.get('image_only') and decision.get('cells') is None and not str(decision.get('text','')).strip():
            raise ValueError('EMPTY_REVIEW_DECISION')
        if memory:
            decision['memory']=memory
        learned=None
        if not automatic and not memory:
            members=[r for r in regions if r.get('owner_id')==review.get('owner_id')]
            table=next((r for r in members if r.get('kind')=='table'),None)
            options=ranked_readings(review)
            learned=(review,{'cells':table.get('cells',[])} if table else text_focus(review,members,options),options,
                     dict(decision,words=request.get('words')))
        if automatic:
            from .auto_source_review import auto_choice
            choice=auto_choice(review)
            if choice is None or choice['text']!=decision.get('text'):
                raise ValueError('STALE_AUTO_REVIEW')
            decision.update(choice)
        item=dict(decision,page=page,box=review['box'],owner_id=review.get('owner_id'),source_signature=stable_id(review.get('readings',[])))
        apply_review(regions,reviews,[item],page)
        db.execute('INSERT INTO review_choices VALUES(?,?,?,?,?) ON CONFLICT(version,page,review_index) DO UPDATE SET signature=excluded.signature,decision=excluded.decision',
                   (version,page,index,sig,json.dumps(decision,ensure_ascii=False)))
        if incremental:
            # Commit source edits to this run / Ghi sửa nguồn ngay vào phiên hiện tại.
            meta=json.loads(db.execute('SELECT metadata FROM versions WHERE id=?',(version,)).fetchone()[0])
            meta.setdefault('corrections',[]).append(item)
            db.execute('UPDATE versions SET metadata=? WHERE id=?',(json.dumps(meta,ensure_ascii=False),version))
            db.execute('UPDATE extraction_pages SET regions=?,reviews=? WHERE version=? AND page=?',
                       (json.dumps(regions,ensure_ascii=False),json.dumps(reviews,ensure_ascii=False),version,page))
            # Rebuild nearby continuations after edits / Ghép lại đoạn nối trang quanh vùng sửa.
            params=(version,max(1,page-2))
            db.execute('DELETE FROM search WHERE rowid IN (SELECT id FROM chunks WHERE version=? AND page>=?)',params)
            for table in ('chunks','pages','page_reads','paragraph_records'):
                db.execute(f'DELETE FROM {table} WHERE version=? AND page>=?',params)
            page_ready=not any(r.get('status')=='PENDING' and r.get('blocking',True) for r in reviews)
    if learned:
        try:
            verified_lexicon.record(db,version,page,*learned)
        except (sqlite3.Error,OSError,ValueError,TypeError,KeyError) as exc:
            print('Chưa lưu được từ đã xác minh:',exc,flush=True)  # The source edit itself is already saved. / Bản sửa nguồn đã lưu xong.
    return {'saved':True, 'page_ready':page_ready} if incremental else {'saved':True}


def finish_choices(db,version):
    """Commit legacy drafts as one revision / Gộp bản nháp cũ thành một phiên bản."""
    cards=pending_cards(db,version)
    decisions=[dict(c['choice'],page=c['page'],index=c['index'],signature=c['signature']) for c in cards if c['choice'] is not None]
    if not cards or len(decisions)!=len(cards): raise ValueError('REVIEW_CHOICES_INCOMPLETE')
    return approve_many(db,version,decisions)


def remember_matching(db,version):
    """C9/C10: after a choice, resolve other cards whose every disputed word was just verified.
    Sau một lựa chọn, tự giải các thẻ khác mà mọi từ nghi vấn đều vừa được xác minh."""
    root=verified_lexicon.library_root(db)
    if not root: return []
    found=[]
    with closing(verified_lexicon.connect(root)) as lexicon:
        for card in pending_cards(db,version):
            if card['choice'] is not None or card['cells'] or card['image_only'] or len(card['options'])<=1: continue
            remembered=verified_lexicon.memory_choice(lexicon,card['focus'])
            if not remembered: continue
            save_choice(db,version,dict(page=card['page'],index=card['index'],signature=card['signature'],confirmed=True,
                                        text=remembered['text']),memory=remembered['memory'],incremental=True)
            found.append(dict(page=card['page'],index=card['index'],choice=dict(text=remembered['text'],memory=remembered['memory'])))
    return found


def populate_automatic_choices(db,version,*,optional=True,incremental=False):
    """Resolve safe choices on review open / Tự chọn bản an toàn khi mở xác minh."""
    from .auto_source_review import auto_choice
    from .auto_source_review import accept_active_text
    from .source_layout.decorations import resolve_ornament_reviews
    from .vote_source_review import library_lexicon, review_page as vote_page
    # Other documents may be READY now: vote again with the fuller lexicon. / Tài liệu khác có thể đã READY: bỏ phiếu lại với từ điển đầy đủ hơn.
    lexicon=library_lexicon(db,version) if optional else None
    # Reuse durable extraction for older pending runs / Dùng bản trích đã lưu của phiên chờ.
    with db:
        for page,raw,raw_reviews in db.execute('SELECT page,regions,reviews FROM extraction_pages WHERE version=?',(version,)).fetchall():
            regions,reviews=map(json.loads,(raw,raw_reviews))
            resolve_ornament_reviews(regions,reviews)
            for review in reviews: accept_active_text(regions,review,page)
            if lexicon is not None: vote_page(regions,reviews,page,lexicon)
            db.execute('UPDATE extraction_pages SET regions=?,reviews=? WHERE version=? AND page=?',
                       (json.dumps(regions,ensure_ascii=False),json.dumps(reviews,ensure_ascii=False),version,page))
    cards=pending_cards(db,version)
    lexicon_path=verified_lexicon.library_root(db)
    by_page={}
    for card in cards:
        if incremental and card['choice'] is not None:
            save_choice(db,version,dict(card['choice'],page=card['page'],index=card['index'],signature=card['signature'],confirmed=True),incremental=True)
            continue
        if card['choice'] is not None or card['cells'] or card['image_only']:
            continue
        page=card['page']
        if page not in by_page:
            raw=db.execute('SELECT reviews FROM extraction_pages WHERE version=? AND page=?',(version,page)).fetchone()
            by_page[page]=json.loads(raw[0]) if raw else []
        reviews=by_page[page]
        if card['index']>=len(reviews): continue
        choice=auto_choice(reviews[card['index']])
        if choice is None and optional and lexicon_path:
            with closing(verified_lexicon.connect(lexicon_path)) as lexicon:
                remembered=verified_lexicon.memory_choice(lexicon,card['focus'])
            if remembered and len(card['options'])>1:
                save_choice(db,version,dict(page=page,index=card['index'],signature=card['signature'],confirmed=True,
                                            text=remembered['text']),memory=remembered['memory'],incremental=incremental)
                continue
        if choice is not None and (optional or choice.get('auto_score')==1.0):
            raw=db.execute('SELECT regions FROM extraction_pages WHERE version=? AND page=?',(version,page)).fetchone()
            members=[r for r in json.loads(raw[0]) if r.get('owner_id')==reviews[card['index']].get('owner_id')] if raw else []
            if len(members)!=1: continue
            save_choice(db,version,dict(page=page,index=card['index'],signature=card['signature'],confirmed=True,text=choice['text']),automatic=True,incremental=incremental)
    return pending_cards(db,version)
