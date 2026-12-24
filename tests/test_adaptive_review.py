"""Adaptive source and runtime regression / Hồi quy xác minh và runtime thích ứng."""
from contextlib import closing
from pathlib import Path
from unittest.mock import patch
import json
import sys

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'Luong2_Truy_Van'))
from Luong1_Nap_Tai_Lieu.index import connect, enqueue
from Luong1_Nap_Tai_Lieu.batch_approval import pending_cards, save_choice
from Luong1_Nap_Tai_Lieu.auto_source_review import accept_page_choices
from Luong1_Nap_Tai_Lieu.source_fusion import candidate, fuse_candidates
from Luong1_Nap_Tai_Lieu.quality_gate import NeedsReview
from Luong1_Nap_Tai_Lieu.sentence_chunker import page_paragraphs, chunk_paragraphs, validate_coverage
from test_streaming_v3 import config, make_pdf, verified_publish
from test_pipeline_resume import pipeline, FixedVision, FixedEmbedding
from model_services import llama_runtime
import pytest


def test_presenter_requires_explicit_report_header(tmp_path):
    from types import SimpleNamespace
    from presenter_fact import presenter_fact
    from query_helpers import verified_prose
    with closing(connect(tmp_path)) as db,db:
        db.execute("INSERT INTO versions(id,doc,name,status) VALUES(1,'report','Báo cáo đào tạo.pdf','READY')")
        texts=['DỰ THẢO BÁO CÁO CHUYÊN ĐỀ','CỦA ĐỒNG CHÍ TRƯỞNG BAN','LÊ VĂN MINH']
        for cid,raw in enumerate(texts,1):
            db.execute('INSERT INTO chunks(id,version,page,raw,evidence) VALUES(?,1,1,?,?)',(cid,raw,'{}'))
        rows={r['id']:dict(r) for r in db.execute('SELECT * FROM chunks')}
        scope={1:dict(doc='report',name='Báo cáo đào tạo.pdf')}
        store=SimpleNamespace(db=db,chunks=lambda ids,scope:{cid:rows[cid] for cid in ids if cid in rows and 1 in scope})
        question='Ai trình bày dự thảo báo cáo đào tạo?'
        facts=presenter_fact(store,scope,list(rows.values()),question)
        assert len(facts)==1 and 'LÊ VĂN MINH' in facts[0][0]
        text,ids,_=facts[0]
        assert verified_prose(text+' '+' '.join(f'[{cid}]' for cid in ids),store,None,set(ids),(scope,rows),trusted_fact=True)
        db.execute("UPDATE chunks SET raw='Kính thưa đồng chí lãnh đạo' WHERE id=2")
        assert not presenter_fact(store,scope,list(rows.values()),question)


def test_numeric_answer_keeps_full_statement_and_abstains_on_conflict():
    from types import SimpleNamespace
    from numeric_answer import numeric_answer
    scope={1:dict(name='Báo cáo đào tạo.pdf')}
    rows={1:dict(id=1,version=1,raw='Báo cáo tập trung trình bày 05 nội dung chủ yếu:')}
    store=SimpleNamespace(chunks=lambda ids,scope:{cid:rows[cid] for cid in ids if cid in rows and 1 in scope})
    q='Báo cáo đào tạo tập trung trình bày mấy nội dung chủ yếu?'
    result,=numeric_answer(store,scope,list(rows.values()),q)
    assert result[0]==rows[1]['raw'] and result[1]==[1]
    rows[2]=dict(id=2,version=1,raw='Báo cáo tập trung trình bày 06 nội dung chủ yếu:')
    assert numeric_answer(store,scope,list(rows.values()),q)==[]
    assert numeric_answer(store,scope,list(rows.values()),q+' Và kinh phí bao nhiêu?')==[]


def test_api_resumes_same_version_after_last_review(tmp_path,monkeypatch):
    from app_server import app_documents
    from app_server import app_state
    version=1
    a=candidate(dict(text='Đúng nội dung.',box=[.1,.1,.9,.2],score=.9),'primary',1)
    b=candidate(dict(text='Đủ nội dung.',box=a['box'],score=.8),'layout',1)
    regions,reviews=fuse_candidates([a,b],'SCAN')
    with closing(connect(tmp_path)) as db,db:
        db.execute("INSERT INTO versions(id,doc,name,acl,status,metadata) VALUES(1,'doc','test.pdf','[\"noi-bo\"]','NEEDS_REVIEW','{}')")
        db.execute('INSERT INTO extraction_pages VALUES(1,1,?,?)',(json.dumps(regions),json.dumps(reviews)))
        card,=pending_cards(db,version)
    monkeypatch.setattr(app_state,'data_root',tmp_path,raising=False)
    monkeypatch.setattr(app_state,'cfg',{},raising=False)
    monkeypatch.setattr(app_state,'jobs',{})
    queued=[]
    # The stub stands for a run that has already finished. / Bản giả đại diện cho một lượt chạy đã xong.
    monkeypatch.setattr(app_state,'queue_read',lambda job,vid:(queued.append(vid),job.update(status='needs_review')))
    result=app_documents.approve_source(version,dict(action='choose',page=1,index=card['index'],
             signature=card['signature'],confirmed=True,text=a['text']))
    assert result['resumed'] and result['id']=='doc-1' and queued==[1]
    with closing(connect(tmp_path)) as db:
        assert db.execute('SELECT count(*) FROM versions').fetchone()[0]==1
        assert pending_cards(db,version)==[]
    result=app_documents.approve_source(version,{'action':'cards'})
    assert result['resumed'] and result['cards']==[] and queued==[1,1]


@pytest.mark.parametrize('ui_error',[False,True])
def test_socket_closes_after_polling_thread_stops(ui_error):
    from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
    from runtime_support.http_lifecycle import serving
    from urllib.request import urlopen
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self): self.send_response(204);self.end_headers()
        def log_message(self,*args): pass
    for _ in range(3):
        with ThreadingHTTPServer(('127.0.0.1',0),Handler) as server:
            try:
                with serving(server) as thread:
                    with urlopen(f'http://127.0.0.1:{server.server_port}',timeout=2) as response:
                        assert response.status==204
                    if ui_error: raise ValueError('UI closed')
            except ValueError:
                assert ui_error
            assert not thread.is_alive() and server.fileno()>=0
        assert server.fileno()==-1


def test_active_text_wins_over_ocr_but_hidden_text_does_not():
    for hidden in (False,True):
        a=candidate(dict(text='BỘ QUỐC PHÒNG',box=[.1,.1,.9,.2],score=.9,
                         native_visible=not hidden,native_hidden=hidden),'native',1)
        b=candidate(dict(text='BỘ QUỐC PHÒNGG',box=a['box'],score=.85),'primary',1)
        regions,reviews=fuse_candidates([a,b],'SEARCHABLE_SCAN')
        accept_page_choices(regions,reviews,1,optional=False)
        assert (reviews[0]['status']=='APPROVED') is (not hidden)
        if not hidden: assert regions[0]['text']==a['text'] and regions[0]['verified']


def test_long_semicolon_clauses_preserve_exact_coverage():
    text=('Một nội dung cần xác minh; '*20)+'Nội dung cuối cùng.'
    r=candidate(dict(text=text,box=[.1,.2,.9,.3],score=1),'native',1)
    paragraphs=page_paragraphs([r]);chunks,_=chunk_paragraphs(paragraphs,target_chars=100)
    validate_coverage(paragraphs,chunks)
    assert len(chunks)==21
    assert all(c[0].endswith(';') for c in chunks[:-1])


def test_incremental_review_reuses_version_and_resumes_without_ocr(tmp_path):
    root=tmp_path/'data';source=tmp_path/'source.pdf';make_pdf(source,'Test',3)
    class ConflictVision(FixedVision):
        def extract(self,page,folder,index):
            regions,reviews=super().extract(page,folder,index)
            if index==2:
                regions[0]['score']=.9
                alt=candidate(dict(text='Other reading.',box=regions[0]['box'],score=.8),'primary',index)
                return fuse_candidates([regions[0],alt],'SEARCHABLE_SCAN')
            return regions,reviews
    vision=ConflictVision()
    with closing(connect(root)) as db:
        version=enqueue(db,root,source,'test',['test'],{'embedding':'test-v1'})['id']
        row=db.execute('SELECT * FROM versions WHERE id=?',(version,)).fetchone()
        with pytest.raises(NeedsReview):
            pipeline.run_version(db,root,row,config(),vision,FixedEmbedding())
        # Later verified pages are processed despite a blocked page / Trang sau vẫn được xử lý.
        assert {r[0] for r in db.execute('SELECT page FROM pages')}=={1,3}
        with db: db.execute("UPDATE versions SET status='NEEDS_REVIEW' WHERE id=?",(version,))
        card,=pending_cards(db,version)
        result=save_choice(db,version,dict(page=2,index=card['index'],signature=card['signature'],
                           confirmed=True,text='Verified replacement.'),incremental=True)
        assert result['page_ready'] and not pending_cards(db,version)
        assert db.execute('SELECT count(*) FROM versions').fetchone()[0]==1
        assert json.loads(db.execute('SELECT metadata FROM versions').fetchone()[0])['corrections'][-1]['text']=='Verified replacement.'
        row=db.execute('SELECT * FROM versions WHERE id=?',(version,)).fetchone()
        with patch.object(pipeline,'publish',side_effect=verified_publish):
            pipeline.run_version(db,root,row,config(),vision,FixedEmbedding())
        assert vision.calls==3
        assert db.execute("SELECT raw FROM chunks WHERE page=2").fetchone()[0]=='Verified replacement.'
        assert db.execute('SELECT count(*) FROM pages').fetchone()[0]==3


def test_runtime_disables_hidden_reasoning_when_supported(monkeypatch):
    monkeypatch.setattr(llama_runtime.subprocess,'run',lambda *a,**k:type('Help',(),{
        'stdout':'--reasoning [on|off|auto] --reasoning-budget --cache-ram','stderr':''})())
    llama_runtime.compatible_flags.cache_clear()
    try:
        flags=llama_runtime.compatible_flags('test-server',0)
        assert flags[flags.index('--reasoning')+1]=='off'
        assert flags[flags.index('--reasoning-budget')+1]=='0'
    finally: llama_runtime.compatible_flags.cache_clear()
