"""Regression coverage for real cross-document CPU service and ordered staging. / Hồi quy dịch vụ CPU liên tài liệu thật và dữ liệu đệm theo thứ tự."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import Event, Lock
from unittest.mock import patch
import json
import os
import tempfile
import time
import unittest
import numpy as np
import pymupdf

# Import the existing deterministic test fixtures (no actual model weights). / Dùng fixture tất định hiện có, không nạp trọng số model thật.
from test_pipeline_resume import pipeline, FixedVision, FixedEmbedding
from Luong1_Nap_Tai_Lieu.index import connect, enqueue
from Luong1_Nap_Tai_Lieu.source_integrity import verify_index_provenance
from Luong1_Nap_Tai_Lieu.source_fusion import candidate, stable_id
from Luong1_Nap_Tai_Lieu.quality_gate import NeedsReview
from Luong1_Nap_Tai_Lieu.vision import Vision
from Luong1_Nap_Tai_Lieu.auto_source_review import auto_choice, accept_page_choices
from app_server.review_visibility import superseded_versions
from storage.database_writer import start as start_writer
from ingestion_services import global_extraction
from ingestion_services import flow_metrics


def config():
    return dict(embedding_revision='test-v1', embedding_device='cpu',prefetch_pages=2,
                prefetch_bytes=4*1024**2,language_review={'mode':'rules'},cross_page=True,
                stream_assembly=True,ocr_page_workers=1,global_page_workers=2,
                parallel_source_budget_mb=1536,processing_profile='fast',runners={},
                tesseract='tesseract',tessdata='/usr/share/tesseract-ocr/5/tessdata',
                dev_models={k:'off' for k in ('layout','weak','order','formula','tables')},
                ocr2docx={'enabled':True,'ocr_dpi':160,'max_page_pixels':2_000_000,
                          'minimum_confidence':76,'deskew':True,'tables':False,'ocr_threads':1})


def make_pdf(path, label, pages=3, *, scan=False):
    with pymupdf.open() as doc:
        for i in range(pages):
            page=doc.new_page()
            page.insert_text((60,90),f'{label} page {i+1}. This is a complete sentence.',fontsize=17)
        if scan:
            with pymupdf.open() as raster:
                for page in doc:
                    target=raster.new_page(width=page.rect.width,height=page.rect.height)
                    target.insert_image(target.rect,stream=page.get_pixmap(matrix=pymupdf.Matrix(2,2)).tobytes('png'))
                raster.save(path)
        else: doc.save(path)


def verified_publish(db,version,folder,total,**kwargs):
    verify_index_provenance(db,version,total)
    return True


class SlidingTests(unittest.TestCase):
    def test_embedding_starts_before_last_page_extraction(self):
        """A real producer/consumer dependency would deadlock with the old barrier. / Phụ thuộc producer/consumer thật sẽ bị treo với hàng rào chờ cũ."""
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)/'data';source=Path(tmp)/'three.pdf';make_pdf(source,'Test')
            encode_started=Event();last_done=Event();observed=[]
            class SlowVision(FixedVision):
                def extract(self,page,folder,index):
                    if index==3:
                        if not encode_started.wait(5): raise AssertionError('Assembly still waits for all OCR pages')
                        time.sleep(.12);last_done.set()
                    return super().extract(page,folder,index)
            class OverlapEmbedding(FixedEmbedding):
                def encode(self,chunks):
                    observed.append(not last_done.is_set());encode_started.set()
                    return super().encode(chunks)
            with closing(connect(root)) as db:
                row=enqueue(db,root,source,'test',['test'],{'embedding':'test-v1'})
                v=db.execute('SELECT * FROM versions WHERE id=?',(row['id'],)).fetchone()
                with patch.object(pipeline,'publish',side_effect=verified_publish):
                    pipeline.run_version(db,root,v,config(),SlowVision(),OverlapEmbedding())
                self.assertTrue(observed[0]);self.assertTrue(last_done.is_set())
                self.assertEqual(db.execute('SELECT count(*) FROM pages').fetchone()[0],3)

    def test_pending_later_page_blocks_publication_but_preserves_checkpoints(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)/'data';source=Path(tmp)/'four.pdf';make_pdf(source,'Test',4)
            started=Event()
            class ConflictVision(FixedVision):
                def extract(self,page,folder,index):
                    if index==3 and not started.wait(5): raise AssertionError('No streaming overlap')
                    regions,reviews=super().extract(page,folder,index)
                    if index==3:
                        regions[0]['pending']=True
                        reviews=[dict(status='PENDING',blocking=True,severity='S3',code='PROTECTED_CONFLICT',box=regions[0]['box'],owner_id=regions[0]['owner_id'],readings=[])]
                    return regions,reviews
            class StartedEmbedding(FixedEmbedding):
                def encode(self,chunks): started.set();return super().encode(chunks)
            with closing(connect(root)) as db:
                v=enqueue(db,root,source,'test',['test'],{'embedding':'test-v1'})
                row=db.execute('SELECT * FROM versions WHERE id=?',(v['id'],)).fetchone()
                with patch.object(pipeline,'publish') as publication:
                    with self.assertRaises(NeedsReview):pipeline.run_version(db,root,row,config(),ConflictVision(),StartedEmbedding())
                    publication.assert_not_called()
                self.assertEqual(db.execute('SELECT count(*) FROM extraction_pages').fetchone()[0],4)
                self.assertEqual(db.execute('SELECT count(*) FROM active').fetchone()[0],0)
                self.assertLess(db.execute('SELECT count(*) FROM pages').fetchone()[0],4)


class SharedPoolTests(unittest.TestCase):
    def test_two_documents_share_bounded_spawn_pool_and_writer(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)/'data';cfg=config();cfg['ocr_page_workers']=2
            envkeys=('RAG_CPU_POOL_PORT','RAG_CPU_POOL_KEY','RAG_CPU_POOL_ROOT','RAG_CPU_POOL_COUNT',
                     'RAG_WRITER_PORT','RAG_WRITER_KEY','RAG_WRITER_ROOT')
            old={k:os.environ.get(k) for k in envkeys}
            writer=start_writer(root);service=global_extraction.start(root,cfg)
            events=[];lock=Lock();original=flow_metrics.event_reporter
            def capture(kind,**data):
                with lock:events.append(dict(kind=kind,**data))
            flow_metrics.event_reporter=capture
            try:
                versions=[]
                for i in (1,2):
                    path=Path(tmp)/f'{i}.pdf';make_pdf(path,f'Document {i}')
                    with closing(connect(root)) as db:
                        versions.append(enqueue(db,root,path,f'doc{i}',['test'],{'embedding':'test-v1'})['id'])
                def ingest(version):
                    with closing(connect(root)) as db:
                        row=db.execute('SELECT * FROM versions WHERE id=?',(version,)).fetchone()
                        pipeline.run_version(db,root,row,cfg,Vision(cfg,Path(tmp)),FixedEmbedding())
                with patch.object(pipeline,'publish',side_effect=verified_publish):
                    with ThreadPoolExecutor(max_workers=2) as executor:
                        list(executor.map(ingest,versions))
                cpu=[e for e in events if e['kind']=='stage' and e.get('label')=='CPU extraction']
                self.assertEqual(len(cpu),6)
                self.assertEqual({e['context']['version'] for e in cpu},set(versions))
                workers={e['context']['worker'] for e in cpu}
                self.assertLessEqual(len(workers),service.workers)
                self.assertTrue(all(w.startswith('Global CPU-') for w in workers))
                self.assertEqual(len({e['invocation'] for e in cpu}),6)
                with closing(connect(root)) as db:
                    self.assertEqual(db.execute('SELECT count(*) FROM pages').fetchone()[0],6)
                print(f'GLOBAL_POOL_EVIDENCE: versions={versions}; page_tasks=6; worker_pids={sorted(workers)}; capacity={service.workers}')
            finally:
                flow_metrics.event_reporter=original
                service.close();writer.close()
                for k,v in old.items():
                    if v is None:os.environ.pop(k,None)
                    else:os.environ[k]=v


class AutoAndVisibilityTests(unittest.TestCase):
    def review(self,score=.99):
        a='Hoàn thành đầy đủ nhiệm vụ được giao.';b='Hoàn thành đầy đũ nhiệm vụ được giao.';box=[.1,.1,.9,.2]
        r=candidate(dict(text=a,box=box,engine='tesseract',score=score),'primary',1)
        r.update(owner_id='owner',pending=True)
        review=dict(status='PENDING',code='AMBIGUOUS_OVERLAP',severity='S2',box=box,owner_id='owner',
                    readings=[dict(text=a,box=box,engine='primary',score=score),dict(text=b,box=box,engine='layout',score=.8)])
        return r,review
    def test_no_score_settles_a_dispute(self):
        # OCR scores rank options for a person; they never approve one. / Điểm OCR chỉ xếp phương án cho người xem, không tự duyệt.
        for score in (.9899,.99,1.):
            r,review=self.review(score);regions=[r]
            self.assertEqual(accept_page_choices(regions,[review],1),0)
            self.assertEqual(review['status'],'PENDING');self.assertNotIn('confirmed_by',review)
            self.assertTrue(regions[0]['pending']);self.assertIsNone(auto_choice(review))
    def test_critical_and_tied_readings_never_auto(self):
        _,review=self.review();review['severity']='S3';self.assertIsNone(auto_choice(review))
        _,review=self.review();review['readings'][1]['score']=.99;self.assertIsNone(auto_choice(review))
        _,review=self.review();review['readings'][0]['engine']='native';self.assertIsNone(auto_choice(review))
        _,review=self.review();review['readings'][1]['text']+=' 2';self.assertIsNone(auto_choice(review))
    def test_only_matching_review_lineage_is_hidden(self):
        rows=[(1,'doc','sha','["a"]','READY','{}'),(2,'doc','sha','["a"]','QUEUED','{"review_parent_version":1}'),
              (3,'doc','other','["a"]','READY','{}'),(4,'doc','sha','["b"]','READY','{}'),
              (5,'second','sha','["a"]','NEEDS_REVIEW','{}'),(6,'second','sha','["a"]','READY','{"corrections":[{"page":1}]}')]
        self.assertEqual(superseded_versions(rows),{1,5})
