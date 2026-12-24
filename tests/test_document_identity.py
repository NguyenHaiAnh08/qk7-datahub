"""Document identity / Định danh tài liệu."""
from Luong1_Nap_Tai_Lieu.sentence_chunker import page_paragraphs


def test_front_matter_and_distinct_dates():
    from Luong1_Nap_Tai_Lieu.source_layout.document_identity import identify
    lines=['Số: 88/BC-AB','Hà Nội, ngày 3 tháng 4 năm 2025','BÁO CÁO',
           'Phát triển hệ thống','dịch vụ công','(Hà Nội, ngày 5 tháng 4 năm 2025)',
           'I. TỔNG QUAN']
    ps=page_paragraphs([dict(page=1,text=t,box=[.2,.08+i*.035,.8,.108+i*.035],
                             candidate_id=str(i),engine='pdf',bold=2<=i<=4) for i,t in enumerate(lines)])
    identity=identify(ps)
    assert identity['title']=='BÁO CÁO Phát triển hệ thống dịch vụ công'
    assert identity['document_number']=='88/BC-AB'
    assert identity['issued_at']=='2025-04-03'
    assert identity['event_date']=='2025-04-05'
    assert identity['source_refs']
    assert ps[-1]['heading']=='I. TỔNG QUAN'


def test_alias_refresh_preserves_manual_fields(tmp_path):
    import json
    from contextlib import closing
    from Luong1_Nap_Tai_Lieu.index import local_connect
    from Luong1_Nap_Tai_Lieu.source_layout.document_identity import record_identity
    from Luong1_Nap_Tai_Lieu.structure_validation import validate_fields
    with closing(local_connect(tmp_path)) as db, db:
        meta=dict(aliases=['Manual'],document_number='R-2')
        db.execute("INSERT INTO versions(id,name,metadata) VALUES(1,'input.pdf',?)",(json.dumps(meta),))
        db.execute("INSERT INTO chunks(id,version,raw,evidence) VALUES(1,1,'Body','{}')")
        for title in ('Previous','Current'):
            record_identity(db,1,dict(title=title,subject='Manual'))
            validate_fields(db,1)
        stored=json.loads(db.execute("SELECT metadata FROM versions").fetchone()[0])
        assert stored['aliases']==['Manual','Current']
        assert db.execute("SELECT title FROM search_fields").fetchone()[0]=='input.pdf R-2 Manual Current'


def test_invalid_date_and_signature():
    from Luong1_Nap_Tai_Lieu.source_layout.document_identity import identify
    fields=identify([dict(block_role=k,text=t,source_refs=[dict(page=1)]) for k,t in
                     [('issued_place_date','ngày 31 tháng 2 năm 2024'),('signed_at','Ngày ký: 04/03/2024'),
                      ('signature_name','Nguyễn Văn An'),('presenter','Báo cáo viên: Trần Văn Bình')]])
    assert 'issued_at' not in fields and fields['signed_at']=='2024-03-04'
    assert fields['signer']=='Nguyễn Văn An' and fields['presenter']=='Trần Văn Bình'


def test_centered_display_but_not_roman_section():
    from Luong1_Nap_Tai_Lieu.source_layout.document_identity import identify
    row=dict(page=1,box=[.2,.2,.8,.24],candidate_id='title',engine='pdf',bold=True)
    ps=page_paragraphs([dict(row,text='Hành trình chuyển đổi')])
    assert identify(ps)['title']=='Hành trình chuyển đổi'
    assert 'title' not in identify(page_paragraphs([dict(row,text='I. Phạm vi')]))


def test_italic_subtitle_stops_at_greeting():
    from Luong1_Nap_Tai_Lieu.source_layout.document_identity import identify
    rows=[dict(page=1,text=t,box=[.18,.1+i*.03,.82,.126+i*.03],engine='pdf',
               bold=i in (0,3),italic=i>0,candidate_id=str(i))
          for i,t in enumerate(['BÁO CÁO','(Tại cuộc họp','tháng tư)','Kính thưa quý vị!'])]
    ps=page_paragraphs(rows)
    assert identify(ps)['title']=='BÁO CÁO (Tại cuộc họp tháng tư)'
    assert not ps[-1]['heading']
