"""Regression fixtures for administrative layout and rereading / Kiểm thử bố cục và đọc lại."""
import json
import shutil
import sqlite3
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import pytest

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'Luong2_Truy_Van'))
from Luong1_Nap_Tai_Lieu.source_fusion import candidate, fuse_candidates, stable_id
from Luong1_Nap_Tai_Lieu.source_layout.blocks import split_wide_lines
from Luong1_Nap_Tai_Lieu.source_layout.retry import retry_pending
from Luong1_Nap_Tai_Lieu.auto_source_review import accept_page_choices
from Luong1_Nap_Tai_Lieu.batch_approval import ranked_readings
from Luong1_Nap_Tai_Lieu.sentence_chunker import page_paragraphs,chunk_paragraphs,validate_coverage,assembled_pages
from administrative_facts import administrative_facts
from claim_support import resolve_span


def region(text, box, score=.95, origin='native', page=1, **extra):
    """Build one physical fixture / Tạo vùng nguồn kiểm thử."""
    r=candidate(dict(text=text,box=box,score=score,**extra),origin,page)
    r['owner_id']=stable_id(r['candidate_id'])
    return r


def test_exact_score_never_settles_conflicting_numbers():
    """An engine scoring itself 1.0 is not verification / Engine tự chấm 1.0 không phải là xác minh."""
    a=region('Số: 123/QĐ', [.10,.1,.4,.15], .80)
    b=region('Số: 124/QĐ', [.10,.1,.4,.15], 1., 'primary')
    selected,reviews=fuse_candidates([a,b],'HYBRID')
    assert reviews and not accept_page_choices(selected,reviews,1)
    assert reviews[0]['status']=='PENDING' and 'confirmed_by' not in reviews[0]
    # Both readings stay for the person. / Cả hai bản đọc được giữ cho người duyệt.
    assert {r['text'] for r in reviews[0]['readings']}=={a['text'],b['text']}


def test_near_perfect_is_not_exact():
    """Never promote 99.99 to 100 / Không làm tròn thành điểm tuyệt đối."""
    a=region('Số: 123/QĐ',[.1,.1,.4,.15],.95)
    b=region('Số: 124/QĐ',[.1,.1,.4,.15],.9999,'primary')
    selected,reviews=fuse_candidates([a,b],'HYBRID')
    assert reviews and not accept_page_choices(selected,reviews,1,optional=False)
    assert reviews[0]['status']=='PENDING'


def test_incomplete_owner_not_selected():
    """A perfect partial box is not a complete reading / Điểm tuyệt đối nhưng thiếu vùng không được duyệt."""
    a=region('Văn bản đầy đủ',[.1,.1,.8,.15],.85,pending=True)
    review=dict(owner_id=a['owner_id'],status='PENDING',box=a['box'],readings=[dict(text='Văn bản',box=[.1,.1,.3,.15],engine='primary',score=1.)])
    assert not accept_page_choices([a],[review],1,optional=False)
    assert review['perfect_structural_block'] and not ranked_readings(review)


def test_columns_and_roles():
    """Reproduce supplied header, recipient, signature and note geometry / Mô phỏng bố cục các ảnh mẫu."""
    parts=[('BỘ QUỐC PHÒNG',[.08,.05,.35,.07]),('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM',[.42,.05,.95,.07]),
           ('Độc lập - Tự do - Hạnh phúc',[.53,.08,.88,.10]),('Số: 6156/QĐ-BQP',[.10,.12,.38,.14]),
           ('Hà Nội, ngày 02 tháng 11 năm 2026',[.51,.12,.94,.14]),('QUYẾT ĐỊNH',[.40,.18,.60,.20]),
           ('Thu hồi giấy phép hành nghề',[.25,.21,.75,.23]),('Điều 1. Nội dung quyết định.',[.10,.30,.90,.32]),
           ('Nơi nhận:',[.08,.60,.22,.62]),('TRƯỞNG BAN',[.62,.60,.84,.62]),
           ('- Các cơ quan, đơn vị trực thuộc Trung ương',[.08,.63,.57,.65]),('Trịnh Văn Quyết',[.62,.75,.85,.77]),
           ('Ghi chú:',[.08,.82,.20,.84]),('Thông tin hỗ trợ kỹ thuật đường truyền',[.08,.85,.92,.87]),('Liên hệ văn phòng.',[.08,.88,.42,.90])]
    regions=[region(t,b) for t,b in parts]
    paragraphs=page_paragraphs(regions)
    chunks,_=chunk_paragraphs(paragraphs)
    validate_coverage(paragraphs,chunks)
    by_role={e['block_role']:raw for raw,_,e in chunks if e.get('block_role')}
    for role in ('issuer','national_heading','motto','document_number','issued_place_date','document_title','subject','notes'):
        assert role in by_role, (role,by_role)
    # Recipient and signature blocks are stored as records only, never searched. / Khối nơi nhận, chữ ký chỉ lưu bản ghi, không tìm kiếm.
    stored={p['block_role']:p['text'] for p in paragraphs if p['kind']=='excluded_block'}
    assert not {'recipients','signature','signature_name'} & set(by_role)
    assert 'Các cơ quan' in stored['recipients'] and 'Trịnh' not in stored['recipients']
    assert stored['signature']=='TRƯỞNG BAN' and stored['signature_name']=='Trịnh Văn Quyết'
    assert 'Thông tin hỗ trợ' in by_role['notes'] and 'Liên hệ' in by_role['notes']
    assert 'Điều 1' not in by_role['subject']


def test_split_word_gap():
    """Split exactly at physical gap / Tách tại khoảng cách vật lý."""
    r=region('BỘ QUỐC PHÒNG  ĐẢNG CỘNG SẢN VIỆT NAM',[.05,.04,.95,.06])
    r['word_boxes']=[dict(text=t,box=[x,.04,x+.035,.06]) for t,x in zip(r['text'].split(),[.05,.09,.13,.60,.64,.68,.72,.76])]
    result=split_wide_lines([r],(600,800))
    assert [v['text'] for v in result]==['BỘ QUỐC PHÒNG','ĐẢNG CỘNG SẢN VIỆT NAM']
    assert result[0]['box'][2]<result[1]['box'][0]


def test_retry_consensus(tmp_path):
    """Two agreeing actual readings select one owner / Hai lượt thống nhất chọn đúng chủ vùng."""
    box=[.1,.1,.7,.2]
    a=region('Văn bản rõ ràng',box,.80,'native');b=region('Văn bản rỏ ràng',box,.82,'primary')
    selected,reviews=fuse_candidates([a,b],'HYBRID')
    assert reviews
    variants=[dict(text=a['text'],box=box,score=.95,engine=f'retry:region:{mode}',lines=[dict(text=a['text'],box=box,score=.95)]) for mode in ('gray','smooth')]
    vision=SimpleNamespace(config={'source_retry':{},'tesseract':'tesseract','tessdata':'tessdata'},models=tmp_path,selection={'scan':'vie'})
    with patch('Luong1_Nap_Tai_Lieu.source_layout.retry._variants',return_value=variants) as read:
        retry_pending(vision,None,tmp_path,1,selected,reviews)
        assert read.call_count==1
    assert reviews[0]['retry_consensus']==a['text']
    assert accept_page_choices(selected,reviews,1)==1
    assert selected[0]['text']==a['text'] and reviews[0]['auto_policy']=='crop_consensus_v4'


def test_real_local_crop(tmp_path):
    """Exercise local Tesseract, not a mocked score / Chạy Tesseract thật, không giả điểm."""
    import pymupdf
    from Luong1_Nap_Tai_Lieu.source_layout.retry import _variants
    from time import monotonic
    tessdata=Path('/usr/share/tesseract-ocr/5/tessdata')
    if not shutil.which('tesseract') or not (tessdata/'eng.traineddata').is_file(): pytest.skip('Local OCR assets absent')
    with pymupdf.open() as doc:
        page=doc.new_page(width=600,height=800)
        page.insert_text((75,100),'DOCUMENT NUMBER 123',fontsize=24)
        result=_variants(page,[.10,.08,.80,.15],tmp_path,'eng',dict(tesseract=shutil.which('tesseract'),tessdata=str(tessdata),ocr_timeout_seconds=20,ocr_threads=1),monotonic()+30)
        assert result and all('123' in item['text'] and item['lines'] for item in result)


def test_administrative_fact_scope():
    """Use only authorized rows and reject ambiguous fields / Chỉ đọc vùng có quyền, từ chối nhiều giá trị."""
    db=sqlite3.connect(':memory:');db.execute('CREATE TABLE chunks(id,version,raw,evidence)')
    ev=json.dumps({'block_role':'document_number','parent_id':'p'})
    db.execute('INSERT INTO chunks VALUES(1,1,?,?)',('Số: 6156/QĐ-BQP',ev))
    kho=SimpleNamespace(db=db,chunks=lambda ids,scope:{1:{}} if 1 in scope else {})
    assert administrative_facts(kho,{1:{'doc':'D'}},'Số hiệu văn bản?')[0][0]=='Số: 6156/QĐ-BQP'
    assert not administrative_facts(kho,{2:{'doc':'X'}},'Số hiệu văn bản?')
    db.execute('INSERT INTO chunks VALUES(2,1,?,?)',('Số: 222/QĐ',json.dumps({'block_role':'document_number','parent_id':'q'})))
    assert not administrative_facts(kho,{1:{'doc':'D'}},'Số hiệu văn bản?')
    db.close()


def test_span_version_and_offsets():
    """Citation must resolve to the exact source / Trích dẫn phải trỏ đúng nguyên văn."""
    row={'raw':'Đơn vị A có 10 người.','version':3}
    ref={'id':1,'quote':row['raw'],'start':0,'end':len(row['raw']),'version':3}
    assert resolve_span(ref,row)
    assert resolve_span(dict(ref,version=4),row) is None
    assert resolve_span(dict(ref,start=1),row) is None


def test_three_page_continuation():
    """One open paragraph retains three page references / Một đoạn nối giữ đủ nguồn ba trang."""
    pages=[(1,[region('Nội dung tiếp tục',[.1,.87,.9,.9],page=1)],[]),
           (2,[region('qua trang giữa',[.1,.1,.9,.88],page=2)],[]),
           (3,[region('đến trang cuối.',[.1,.1,.9,.15],page=3)],[])]
    assembled=list(assembled_pages(pages))
    parents=[p for _,_,_,ps in assembled for p in ps]
    assert len(parents)==1
    chunks,_=chunk_paragraphs(parents)
    validate_coverage(parents,chunks)
    assert {ref['page'] for _,_,e in chunks for ref in e['source_refs']}=={1,2,3}


def test_margin_text_is_stored_not_indexed():
    """Page numbers and e-signature stamps in the margin are not searched. / Số trang và dòng ký số ở lề không được tìm kiếm."""
    parts=[('12',[.54,.04,.56,.055]),('Cơ quan phát hành: Bộ Quốc phòng',[.05,.01,.60,.03]),
           ('Điều 1. Phạm vi điều chỉnh của nghị định này.',[.10,.10,.90,.12])]
    paragraphs=page_paragraphs([region(t,b) for t,b in parts])
    chunks,_=chunk_paragraphs(paragraphs)
    validate_coverage(paragraphs,chunks)
    assert [raw for raw,_,_ in chunks]==['Điều 1. Phạm vi điều chỉnh của nghị định này.']
    assert sorted(p['text'] for p in paragraphs if p.get('block_role')=='margin')==['12','Cơ quan phát hành: Bộ Quốc phòng']
