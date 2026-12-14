"""Exercise real PDF intake and SQL checkpoints with deterministic test doubles. / Kiểm tra nạp PDF thật và checkpoint SQL bằng bộ giả lập tất định."""
import importlib.util
import json
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pymupdf

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))

# The test never calls an Ollama endpoint. Use the existing revision function even when the optional Ollama client package is absent from a test environment. / Test không gọi Ollama; vẫn dùng hàm revision hiện có khi thiếu thư viện client tùy chọn.

if importlib.util.find_spec('ollama') is None:
    sys.modules['ollama']=types.ModuleType('ollama')

from Luong1_Nap_Tai_Lieu import pipeline
from Luong1_Nap_Tai_Lieu.index import connect,enqueue
from Luong1_Nap_Tai_Lieu.source_fusion import candidate,stable_id
from Luong1_Nap_Tai_Lieu.source_integrity import verify_index_provenance


class FixedVision:
    models=Path('.')
    def __init__(self): self.calls=0
    def extract(self,page,folder,index):
        self.calls+=1
        text='Document sentence one.' if index==1 else 'Document sentence two.'
        r=candidate({'text':text,'box':[.1,.2,.9,.25],'engine':'pdf','score':1.},'native',index)
        r['owner_id']=stable_id([r['candidate_id']])
        return [r],[]


class FixedEmbedding:
    def __init__(self,fail=False): self.fail=fail
    def encode(self,chunks):
        if self.fail: raise RuntimeError('controlled embedding interruption')
        return np.ones((len(chunks),4),dtype='<f4')/2


class ResumeTests(unittest.TestCase):
    def test_resume_phase_a_without_rereading_pdf(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp); source=root/'test.pdf'
            with pymupdf.open() as doc:
                doc.new_page();doc.new_page();doc.save(source)
            db=connect(root/'data');db_root=root/'data'
            try:
                result=enqueue(db,db_root,source,'test',['test'],{'embedding':'test-v1'})
                version=db.execute('SELECT * FROM versions WHERE id=?',(result['id'],)).fetchone()
                cfg={'embedding_revision':'test-v1','embedding_device':'cpu','prefetch_pages':1,
                     'prefetch_bytes':1_000_000,'language_review':{'mode':'rules'},'cross_page':True}
                vision=FixedVision()
                with self.assertRaisesRegex(RuntimeError,'controlled embedding interruption'):
                    pipeline.run_version(db,db_root,version,cfg,vision,FixedEmbedding(True))
                self.assertEqual(vision.calls,2)
                self.assertEqual(db.execute('SELECT count(*) FROM extraction_pages').fetchone()[0],2)
                self.assertEqual(db.execute('SELECT count(*) FROM pages').fetchone()[0],0)
                def verify_only(db_arg,version_arg,folder,page_count,**options):
                    verify_index_provenance(db_arg,version_arg,page_count)
                    return True
                # FAISS and real model inference are deliberately outside this test. / Test này chủ động không chạy FAISS và suy luận model thật.
                with patch.object(pipeline,'publish',side_effect=verify_only):
                    pipeline.run_version(db,db_root,version,cfg,vision,FixedEmbedding())
                self.assertEqual(vision.calls,2)
                self.assertEqual(db.execute('SELECT count(*) FROM pages').fetchone()[0],2)
                self.assertEqual(db.execute('SELECT count(*) FROM chunks').fetchone()[0],2)
                self.assertEqual(db.execute('SELECT count(*) FROM search').fetchone()[0],2)
            finally: db.close()

if __name__=='__main__': unittest.main(verbosity=2)
