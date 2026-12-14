"""Offline regression tests for the P0–P3 integration patch. / Hồi quy offline cho bản tích hợp P0–P3."""
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
sys.path.insert(0,str(ROOT/'Luong2_Truy_Van'))

from Luong1_Nap_Tai_Lieu.source_fusion import candidate,fuse_candidates,image_coverage,iou,iom,stable_id
from Luong1_Nap_Tai_Lieu.sentence_chunker import sentence_ranges,page_paragraphs,assembled_pages,chunk_paragraphs,validate_coverage
from Luong1_Nap_Tai_Lieu.index import connect,checkpoint,publish
from Luong1_Nap_Tai_Lieu.ingestion_state import PIPELINE_REVISION,store_extraction,extracted_pages
from Luong1_Nap_Tai_Lieu.language_approval import apply_language_approvals,approve_language
from Luong1_Nap_Tai_Lieu.duyet import apply_review
from Luong1_Nap_Tai_Lieu.source_integrity import verify_index_provenance
from language_core.repetition_detector import repeated_edits
from language_core.grammar_checks import duplicate_insertion,single_delta,validate_grammar
from language_core.engine_edits import Edit
from language_core.review_pipeline import LanguageReview
from source_locator import pages_for
from query_helpers import Citations,prompt_evidence


def read_region(text,bbox,origin='native',page=1,**extra):
    return candidate(dict(text=text,box=bbox,engine='pdf' if origin=='native' else 'tesseract',score=.95,**extra),origin,page)


def selected(text,bbox,page=1,origin='native',**extra):
    r=read_region(text,bbox,origin,page,**extra)
    r['owner_id']=stable_id([r['candidate_id']])
    return r


class FusionTests(unittest.TestCase):
    def test_overlap_metrics(self):
        a=[0,0,1,1]; b=[.25,.25,.75,.75]
        self.assertAlmostEqual(iou(a,b),.25)
        self.assertAlmostEqual(iom(a,b),1.)
        self.assertAlmostEqual(image_coverage([[0,0,.8,1],[.2,0,1,1]]),1.)

    def test_one_to_many(self):
        a=read_region('Thu hồi giấy phép',[.1,.1,.9,.2])
        b=read_region('Thu hồi',[.1,.1,.4,.2],'primary')
        c=read_region('giấy phép',[.4,.1,.9,.2],'primary')
        rows,reviews=fuse_candidates([a,b,c],'SEARCHABLE_SCAN')
        self.assertEqual(' '.join(r['text'] for r in rows),'Thu hồi giấy phép')
        self.assertFalse(reviews)
        self.assertEqual(len({r['owner_id'] for r in rows}),1)

    def test_valid_repetition_at_different_positions(self):
        a=read_region('Bộ Quốc phòng',[.1,.1,.9,.2]); b=read_region('Bộ Quốc phòng',[.1,.3,.9,.4])
        rows,reviews=fuse_candidates([a,b],'DIGITAL')
        self.assertEqual(len(rows),2);self.assertFalse(reviews)
        self.assertNotEqual(rows[0]['owner_id'],rows[1]['owner_id'])

    def test_protected_conflict_and_human_review(self):
        a=read_region('04 giấy phép',[.1,.1,.9,.2]); b=read_region('05 giấy phép',[.1,.1,.9,.2],'primary')
        rows,reviews=fuse_candidates([a,b],'SEARCHABLE_SCAN')
        self.assertEqual(reviews[0]['code'],'PROTECTED_CONFLICT');self.assertTrue(rows[0]['pending'])
        entry=dict(page=1,box=reviews[0]['box'],text='04 giấy phép',owner_id=reviews[0]['owner_id'],source_signature=stable_id(reviews[0]['readings']))
        apply_review(rows,reviews,[entry],1)
        self.assertEqual(rows[0]['text'],'04 giấy phép');self.assertTrue(rows[0]['verified'])
        self.assertEqual(reviews[0]['status'],'APPROVED')

    def test_intra_source_conflict(self):
        a=read_region('Một câu',[.1,.1,.9,.2]);b=read_region('Một câu khác',[.1,.1,.9,.2])
        rows,reviews=fuse_candidates([a,b],'DIGITAL')
        self.assertEqual(reviews[0]['code'],'INTRA_SOURCE_OVERLAP')
        self.assertTrue(all(r['pending'] for r in rows))

    def test_table_ownership(self):
        cells=[dict(row=0,column=0,text='Đơn vị',box=[.1,.1,.5,.2]),dict(row=0,column=1,text='Số',box=[.5,.1,.9,.2]),
               dict(row=1,column=0,text='A',box=[.1,.2,.5,.3]),dict(row=1,column=1,text='04',box=[.5,.2,.9,.3])]
        table=read_region('| Đơn vị | Số |\n| A | 04 |',[.1,.1,.9,.3],'layout',kind='table',cells=cells)
        ocr=read_region('A 04',[.1,.2,.9,.3],'primary',word_boxes=[dict(text='A',box=[.2,.21,.3,.28]),dict(text='04',box=[.6,.21,.7,.28])])
        rows,reviews=fuse_candidates([table,ocr],'SCAN')
        self.assertFalse(reviews);self.assertEqual(len(rows),1)
        p=page_paragraphs(rows);chunks,_=chunk_paragraphs(p)
        self.assertEqual([c[0] for c in chunks],['Đơn vị | Số','A | 04'])
        self.assertIn('Số: 04',chunks[1][1])


class LanguageTests(unittest.TestCase):
    def test_v5_validation(self):
        self.assertTrue(duplicate_insertion('Cơ quan đã ','quản lý',' quản lý nhiệm vụ.'))
        self.assertEqual(single_delta('một những','một trong những'),(1,2))
        self.assertIsNone(validate_grammar('Cơ quan thực hiện.',Edit('thieu_tu','thực hiện','không thực hiện','',8)))

    def test_repetition_suggestion_only(self):
        text='Đơn vị đã đã hoàn thành nhiệm vụ.'
        p=page_paragraphs([selected(text,[.1,.1,.9,.2])])
        LanguageReview({'language_review':{'mode':'rules'}},Path('.')).review(p)
        self.assertEqual(p[0]['text'],text)
        self.assertTrue(p[0]['linguistic_issues'])
        issue=p[0]['linguistic_issues'][0]
        self.assertFalse(issue['source_verified']);self.assertEqual(issue['status'],'SUGGESTION_ONLY')
        self.assertEqual(text[issue['start']:issue['end']],issue['original'])
        approved=dict(issue,parent_id=p[0]['id'],source_verified=True,source_ref=p[0]['source_refs'][0])
        seen=set();apply_language_approvals(p,[approved],seen)
        self.assertEqual(p[0]['text'],'Đơn vị đã hoàn thành nhiệm vụ.')
        self.assertEqual(p[0]['raw_text'],text)
        self.assertIn(issue['issue_id'],seen)

    def test_do_not_insert_repeat(self):
        self.assertEqual(len(list(repeated_edits('tổ chức thực hiện tổ chức thực hiện nhiệm vụ.'))),1)
        self.assertEqual(len(list(repeated_edits('hành nghề/chứng chỉ hành nghề'))),0)


class SentenceTests(unittest.TestCase):
    def test_sentence_boundaries(self):
        text='Điều 1. TS. Nguyễn Văn A ở TP. Hồ Chí Minh. Số tiền là 2.500.000 đồng.'
        self.assertEqual([text[a:b] for a,b in sentence_ranges(text)],
                         ['Điều 1. TS. Nguyễn Văn A ở TP. Hồ Chí Minh.','Số tiền là 2.500.000 đồng.'])

    def test_line_wrap(self):
        rows=[selected('Điều 1. Tổ chức thực hiện',[.1,.1,.85,.12],block_id=1),selected('nhiệm vụ đúng kế hoạch.',[.1,.125,.8,.145],block_id=1)]
        ps=page_paragraphs(rows);cs,_=chunk_paragraphs(ps)
        self.assertEqual(len(cs),1);self.assertIn('thực hiện nhiệm vụ',cs[0][0]);validate_coverage(ps,cs)

    def test_cross_page_and_source_offsets(self):
        a=selected('Các đơn vị thực hiện nhiệm vụ',[.1,.85,.9,.95],1)
        b=selected('theo kế hoạch đã phê duyệt.',[.1,.08,.9,.15],2)
        result=list(assembled_pages([(1,[a],[]),(2,[b],[])]))
        ps=result[0][3];cs,_=chunk_paragraphs(ps)
        self.assertEqual(len(result[1][3]),0);self.assertEqual(len(cs),1)
        self.assertEqual([r['page'] for r in cs[0][2]['source_refs']],[1,2]);validate_coverage(ps,cs)
        self.assertEqual(pages_for(dict(page=1,evidence=json.dumps(cs[0][2]))),(1,2))
        c=Citations();c.format(('Trả lời','quote',('document',3),'File.pdf',(1,2)))
        self.assertIn('trang 1, 2',c.bibliography())

    def test_prompt_preserves_distinct_equal_text(self):
        items=[dict(id=i,version=1,page=1,doc='D',text='Bác sỹ') for i in (1,2)]
        _,_,ids=prompt_evidence(items,len,10000)
        self.assertEqual(ids,[1,2])


class DatabaseTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(); self.root=Path(self.temp.name);self.db=connect(self.root)
        self.db.execute("INSERT INTO versions(id,doc,sha,original,name,acl,metadata,status) VALUES(1,'D','sha','pdf','D.pdf','[\"test\"]',?,'RUNNING')",(json.dumps({'embedding':'test','ingestion_revision':PIPELINE_REVISION}),))
        self.db.execute("INSERT INTO ingestion_runs VALUES(1,'signature')");self.db.commit()
    def tearDown(self): self.db.close();self.temp.cleanup()
    def _version(self): return self.db.execute('SELECT * FROM versions WHERE id=1').fetchone()
    def test_checkpoint_provenance_and_tamper(self):
        rows=[selected('Tổ chức thực hiện. Hoàn thành nhiệm vụ.',[.1,.1,.9,.2])]
        store_extraction(self.db,1,1,rows,[])
        self.assertEqual(len(list(extracted_pages(self.db,1))),1)
        ps=page_paragraphs(rows);cs,_=chunk_paragraphs(ps)
        checkpoint(self.db,1,1,cs,np.ones((len(cs),4),dtype='<f4'),[],rows,paragraphs=ps)
        verify_index_provenance(self.db,self._version(),1)
        self.assertEqual(self.db.execute('SELECT count(*) FROM search').fetchone()[0],2)
        self.db.execute("UPDATE chunks SET raw='sai' WHERE id=(SELECT min(id) FROM chunks)");self.db.commit()
        with self.assertRaises(ValueError): verify_index_provenance(self.db,self._version(),1)
    def test_cross_page_checkpoint(self):
        a=selected('Các đơn vị thực hiện nhiệm vụ',[.1,.85,.9,.95],1)
        b=selected('theo kế hoạch.',[.1,.08,.9,.15],2)
        for pg,rows,reviews,ps in assembled_pages([(1,[a],[]),(2,[b],[])]):
            cs,_=chunk_paragraphs(ps);checkpoint(self.db,1,pg,cs,np.ones((len(cs),4),dtype='<f4'),reviews,rows,paragraphs=ps)
        verify_index_provenance(self.db,self._version(),2)
        self.assertEqual(self.db.execute('SELECT count(*) FROM chunks').fetchone()[0],1)
    def test_language_approval_ledger(self):
        rows=[selected('Đơn vị đã đã hoàn thành nhiệm vụ.',[.1,.1,.9,.2])]
        ps=page_paragraphs(rows);LanguageReview({'language_review':{'mode':'rules'}},self.root).review(ps)
        issue=ps[0]['linguistic_issues'][0];cs,_=chunk_paragraphs(ps)
        checkpoint(self.db,1,1,cs,np.ones((len(cs),4),dtype='<f4'),[],rows,paragraphs=ps)
        self.db.execute("UPDATE versions SET status='FAILED' WHERE id=1");self.db.commit()
        with self.assertRaises(ValueError):approve_language(self.db,1,issue['issue_id'])
        new=approve_language(self.db,1,issue['issue_id'],confirmed=True)
        meta=json.loads(self.db.execute('SELECT metadata FROM versions WHERE id=?',(new,)).fetchone()[0]);self.assertTrue(meta['language_approvals'][0]['source_verified'])
        self.db.execute("UPDATE versions SET status='RUNNING' WHERE id=?",(new,));self.db.commit()
        ps=page_paragraphs(rows);apply_language_approvals(ps,meta['language_approvals'],set());cs,_=chunk_paragraphs(ps)
        checkpoint(self.db,new,1,cs,np.ones((len(cs),4),dtype='<f4'),[],rows,paragraphs=ps)
        verify_index_provenance(self.db,self.db.execute('SELECT * FROM versions WHERE id=?',(new,)).fetchone(),1)
    def test_pending_gate_before_faiss(self):
        self.db.execute('INSERT INTO pages VALUES(1,1,?)',(json.dumps([{'status':'PENDING','blocking':True}]),));self.db.commit()
        with self.assertRaisesRegex(ValueError,'PENDING_SOURCE_REVIEW'):publish(self.db,self._version(),self.root,1)
    def test_cleanup_new_tables(self):
        store_extraction(self.db,1,1,[],[])
        self.db.execute("UPDATE versions SET status='DELETED' WHERE id=1");self.db.commit()
        self.assertEqual(self.db.execute('SELECT count(*) FROM extraction_pages').fetchone()[0],0)
        self.assertEqual(self.db.execute('SELECT count(*) FROM ingestion_runs').fetchone()[0],0)


if __name__=='__main__': unittest.main(verbosity=2)
