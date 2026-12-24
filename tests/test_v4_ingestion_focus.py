"""Regression tests for parallel intake, local review and ornament filtering.
Kiểm thử nạp song song, xác minh theo từ và lọc dấu trang trí.
"""
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from threading import Event
import json
import pymupdf
import pytest
from ingestion_services import global_extraction
from Luong1_Nap_Tai_Lieu.source_fusion import candidate, stable_id, fuse_candidates
from Luong1_Nap_Tai_Lieu.source_layout.decorations import decorative_text, resolve_ornament_reviews
from Luong1_Nap_Tai_Lieu.source_layout.review_focus import text_focus, table_focus
from Luong1_Nap_Tai_Lieu.sentence_chunker import page_paragraphs, chunk_paragraphs, validate_coverage
from Luong1_Nap_Tai_Lieu.batch_approval import pending_cards, save_choice, finish_choices
from Luong1_Nap_Tai_Lieu.duyet import apply_review
from Luong1_Nap_Tai_Lieu.index import connect, enqueue
from Luong1_Nap_Tai_Lieu.source_integrity import verify_index_provenance
from Luong1_Nap_Tai_Lieu.page_extract import prepare_page, finish_page
from Luong1_Nap_Tai_Lieu.vision import Vision
from test_streaming_v3 import config, make_pdf, verified_publish
from test_pipeline_resume import FixedEmbedding, pipeline


def region(text, y, width=.28, *, page_size=True, score=1., origin='native', pending=False):
    box=[.1,y,.1+width,y+.02]
    r=candidate(dict(text=text,box=box,engine='pdf' if origin=='native' else 'ocr2docx',
                     score=score,pending=pending,block_id=1),origin,1)
    r['owner_id']=stable_id(r['candidate_id'])
    if page_size:r['page_size']=[600,800]
    return r


def word_boxes(r):
    words=r['text'].split();x,y,X,Y=r['box'];w=(X-x)/len(words)
    r['word_boxes']=[dict(text=t,box=[x+i*w,y,x+(i+.9)*w,Y],score=.9) for i,t in enumerate(words)]
    return r


@pytest.mark.parametrize('page_size',[True,False])
def test_independent_short_lines_and_real_wrap(page_size):
    rs=[region('Đúng giờ',.30,page_size=page_size),region('Đủ quân số',.326,page_size=page_size),
        region('Đơn vị có trách nhiệm thực hiện đầy đủ những nội dung quy định',.40,.78,page_size=page_size),
        region('trong văn bản này.',.426,page_size=page_size)]
    ps=page_paragraphs(rs);chunks,_=chunk_paragraphs(ps);validate_coverage(ps,chunks)
    assert [r[0] for r in chunks]==['Đúng giờ','Đủ quân số',rs[2]['text']+' '+rs[3]['text']]


def test_decorations_not_chunks_or_join_bridges():
    rs=[region('Nội dung A',.30,.72),region('*',.326),region('-----',.352),region('****',.378),
        region('Nội dung B',.404),region('Mức 10% - 20%; 2*3 = 6.',.50,.7)]
    ps=page_paragraphs(rs);chunks,_=chunk_paragraphs(ps);validate_coverage(ps,chunks)
    assert [r[0] for r in chunks]==['Nội dung A','Nội dung B','Mức 10% - 20%; 2*3 = 6.']
    assert not any(decorative_text(r[0]) for r in chunks)
    assert not decorative_text('A*') and not decorative_text('2-3') and not decorative_text('+')
    assert rs[1]['text']=='*' and not rs[1]['pending']


def test_confirmed_ornament_not_reviewed_but_uncertain_ink_kept():
    a=region('****',.3,score=.8,origin='primary',pending=True)
    b=region('-----',.3,score=.9)
    selected,reviews=fuse_candidates([a,b],'HYBRID')
    resolve_ornament_reviews(selected,reviews)
    assert reviews[0]['status']=='IGNORED_DECORATION' and not selected[0]['pending']
    selected,reviews=fuse_candidates([a,b],'HYBRID')
    reviews[0]['unresolved_words']=[{'text':'','box':a['box']}]
    resolve_ornament_reviews(selected,reviews)
    assert reviews[0]['status']=='PENDING'


def test_diff_two_disjoint_words_preserves_other_text():
    base='Nội dung hoàn toàn đúng, chỉ có 12 người và ngày 25 tháng 6.'
    alt='Nội dung hoàn toàn đúng, chỉ có 13 người và ngày 26 tháng 6.'
    members=[word_boxes(region(base,.3,.8)),word_boxes(region(alt,.3,.8,origin='primary'))]
    focus=text_focus({},members,[dict(text=base),dict(text=alt)])
    assert focus['options']==[['12','25'],['13','26']]
    assert focus['localized'] and focus['complete_geometry']
    assert ''.join(p.get('fixed',p.get('editable','')) for p in focus['parts'])==base
    edits=iter(['13','26']);actual=''.join(p['fixed'] if 'fixed' in p else next(edits) for p in focus['parts'])
    assert actual==alt


def test_missing_ink_exact_word_or_unmapped_fallback():
    r=word_boxes(region('Chữ chưa rõ ở đây',.3,.6));box=r['word_boxes'][1]['box']
    f=text_focus({'unresolved_words':[dict(box=box)]},[r],[dict(text=r['text'])])
    assert f['options']==[['chưa']] and f['localized'] and f['boxes']==[box]
    f=text_focus({'unresolved_words':[dict(box=[.9,.3,.95,.32])]},[r],[dict(text=r['text'])])
    assert f['uncertain'] and not f['localized'] and not f['complete_geometry']


def test_table_focus_never_hides_structural_conflict():
    cells=[dict(row=0,column=0,text='đúng',box=[.1,.1,.3,.2]),
           dict(row=0,column=1,text='sai',box=[.3,.1,.5,.2],unresolved_words=[dict(box=[.32,.13,.36,.16])])]
    table=dict(cells=cells)
    assert table_focus({'code':'UNVERIFIED_TABLE'},table)==[[0,1]]
    assert table_focus({'code':'CELL_OWNERSHIP_CONFLICT'},table)==[[0,1]]


def test_native_marks_and_end_to_end_provenance(tmp_path):
    cfg=config();source=tmp_path/'marks.pdf';root=tmp_path/'data'
    with pymupdf.open() as doc:
        page=doc.new_page()
        for y,text in [(90,'First line'),(112,'Second line'),(134,'*****'),(156,'-----'),(190,'Text after separator.')]:
            page.insert_text((60,y),text,fontsize=14)
        doc.save(source)
    with closing(connect(root)) as db:
        row=enqueue(db,root,source,'marks',['test'],{'embedding':'test-v1'})
        v=db.execute('SELECT * FROM versions WHERE id=?',(row['id'],)).fetchone()
        with patch.object(pipeline,'publish',side_effect=verified_publish):
            pipeline.run_version(db,root,v,cfg,Vision(cfg,tmp_path),FixedEmbedding())
        raw=[r[0] for r in db.execute('SELECT raw FROM chunks WHERE version=? ORDER BY id',(v['id'],))]
        assert raw==['First line','Second line','Text after separator.']
        audit=json.loads(db.execute('SELECT regions FROM page_reads WHERE version=?',(v['id'],)).fetchone()[0])
        assert any(r['text']=='*****' for r in audit)
        assert not db.execute('SELECT rowid FROM search WHERE normalized=?',('*****',)).fetchone()


def test_card_projection_keeps_complete_decision_and_revision(tmp_path):
    root=tmp_path/'data';source=tmp_path/'source.pdf';make_pdf(source,'Source',1)
    with closing(connect(root)) as db:
        version=enqueue(db,root,source,'source',['test'],{'embedding':'test-v1'})['id']
        a=word_boxes(region('Phải hoàn thành 12 hồ sơ',.3,.8,score=.90));b=word_boxes(region('Phải hoàn thành 13 hồ sơ',.3,.8,score=.92,origin='primary'))
        regions,reviews=fuse_candidates([a,b],'HYBRID')
        with db:
            db.execute('INSERT INTO extraction_pages VALUES(?,?,?,?)',(version,1,json.dumps(regions),json.dumps(reviews)))
            db.execute("UPDATE versions SET status='NEEDS_REVIEW' WHERE id=?",(version,))
        card=pending_cards(db,version)[0]
        assert card['focus']['options']==[['13'],['12']]
        decision=card['options'][1]['text']
        save_choice(db,version,dict(page=1,index=0,signature=card['signature'],text=decision,confirmed=True))
        assert pending_cards(db,version)[0]['choice']['text']=='Phải hoàn thành 12 hồ sơ'
        assert finish_choices(db,version)>version


def test_shared_pages_uses_first_completed_and_keeps_bound(tmp_path,monkeypatch):
    source=tmp_path/'pages.pdf';make_pdf(source,'Source',3)
    third=Event()
    def request(source,vision,folder,page,version):
        # Slow page 1 must not block a free worker from taking page 3. / Trang 1 chậm không được chặn worker rảnh nhận trang 3.

        if page==1: assert third.wait(4),'Head-of-line blocking'
        if page==3:third.set()
        return {'number':page}
    def finish(vision,page,folder,number,prepared):
        assert prepared['number']==number
        return [],[]
    monkeypatch.setenv('RAG_CPU_POOL_COUNT','2')
    vision=SimpleNamespace(config={'ocr_page_workers':2})
    with patch.object(global_extraction,'request_page',side_effect=request),patch('Luong1_Nap_Tai_Lieu.page_extract.finish_page',side_effect=finish):
        pages=list(global_extraction.shared_pages(source,vision,tmp_path,[1,2,3],1,lambda:None))
    assert pages[0][0]==2 and {p[0] for p in pages}=={1,2,3}


def test_human_exact_choice_retains_separate_source_lines():
    a=region('Đúng giờ',.30);b=region('Đủ quân số',.326)
    owner='test-owner';a.update(owner_id=owner,pending=True);b.update(owner_id=owner,pending=True)
    reading=dict(text=a['text']+' '+b['text'],box=[.1,.3,.38,.346],score=.95,engine='native',candidate_ids=[a['candidate_id'],b['candidate_id']])
    review=dict(status='PENDING',code='AMBIGUOUS_OVERLAP',owner_id=owner,box=reading['box'],readings=[reading])
    regions=[a,b];reviews=[review]
    apply_review(regions,reviews,[dict(page=1,owner_id=owner,source_signature=stable_id(review['readings']),text=reading['text'],box=reading['box'])],1)
    assert len(regions)==2 and all(r['verified'] and not r['pending'] for r in regions)
    assert [c[0] for c in chunk_paragraphs(page_paragraphs(regions))[0]]==['Đúng giờ','Đủ quân số']


def test_multiline_reader_and_detached_marks():
    r=region('Đúng giờ\n****\nĐủ quân số\n-----\nKết thúc. ***',.3,.7)
    ps=page_paragraphs([r]);chunks,_=chunk_paragraphs(ps);validate_coverage(ps,chunks)
    assert [c[0] for c in chunks]==['Đúng giờ','Đủ quân số','Kết thúc.']
    assert ps[0]['text']==r['text']  # Audit retains the original / Kiểm toán giữ nguyên văn.
    formula=region('***',.4);formula['kind']='formula'
    assert chunk_paragraphs(page_paragraphs([formula]))[0][0][0]=='***'


def test_no_content_decision_drops_region():
    """"Không có nội dung" removes the region's text from the source. / Lựa chọn "Không có nội dung" bỏ chữ của vùng khỏi nguồn."""
    keep=region('Điều 1. Phạm vi điều chỉnh',.2); stamp=region('VĂN PHÒNG Bộ ọu ó c',.3,pending=True)
    owner=stamp['owner_id']=keep['owner_id']+'-stamp'
    review=dict(status='PENDING',code='AMBIGUOUS_OVERLAP',owner_id=owner,box=stamp['box'],readings=[dict(text=stamp['text'],engine='native')])
    regions=[keep,stamp];reviews=[review]
    apply_review(regions,reviews,[dict(page=1,owner_id=owner,source_signature=stable_id(review['readings']),no_content=True,box=stamp['box'])],1)
    assert regions==[keep] and review['status']=='NO_CONTENT'


def test_margin_page_number_passes_index_provenance(tmp_path):
    """Excluded margin text is stored for audit and still passes the coverage check.
    Chữ ngoài lề bị loại vẫn lưu để kiểm toán và vẫn qua bước kiểm tra độ phủ."""
    cfg=config();source=tmp_path/'margin.pdf';root=tmp_path/'data'
    with pymupdf.open() as doc:
        page=doc.new_page()
        page.insert_text((290,30),'12',fontsize=11)
        for y,text in [(120,'Điều 1. Phạm vi điều chỉnh.'),(150,'Nghị định này quy định chi tiết.')]:
            page.insert_text((60,y),text,fontsize=14,fontname='helv')
        doc.save(source)
    with closing(connect(root)) as db:
        row=enqueue(db,root,source,'margin',['test'],{'embedding':'test-v1'})
        v=db.execute('SELECT * FROM versions WHERE id=?',(row['id'],)).fetchone()
        with patch.object(pipeline,'publish',side_effect=verified_publish):
            pipeline.run_version(db,root,v,cfg,Vision(cfg,tmp_path),FixedEmbedding())
        raw=[r[0] for r in db.execute('SELECT raw FROM chunks WHERE version=? ORDER BY id',(v['id'],))]
        assert '12' not in raw and raw
        kinds=[json.loads(r[0])['kind'] for r in db.execute('SELECT record FROM paragraph_records WHERE version=?',(v['id'],))]
        assert 'excluded_block' in kinds
