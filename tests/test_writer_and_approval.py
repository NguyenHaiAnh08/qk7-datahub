"""Real SQLite/IPC regression tests for concurrent ingestion and review. / Hồi quy SQLite/IPC thật cho nạp và xác minh đồng thời."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest

from storage.database_writer import start
from Luong1_Nap_Tai_Lieu.index import connect
from Luong1_Nap_Tai_Lieu.ingestion_locks import version_lock
from Luong1_Nap_Tai_Lieu.ingestion_state import PIPELINE_REVISION, store_extraction
from Luong1_Nap_Tai_Lieu.batch_approval import pending_cards, save_choice, finish_choices
from Luong1_Nap_Tai_Lieu.source_fusion import candidate, fuse_candidates


class WriterApprovalTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.root=Path(self.tmp.name)
        self.env={k:os.environ.get(k) for k in ('RAG_WRITER_PORT','RAG_WRITER_KEY','RAG_WRITER_ROOT')}
        self.service=start(self.root)
        with closing(connect(self.root)) as db, db:
            db.execute('BEGIN IMMEDIATE')
            for i in (1,2):
                db.execute('INSERT INTO versions(id,doc,sha,original,name,acl,metadata,status) VALUES(?,?,?,?,?,?,?,?)',
                           (i,f'doc-{i}',f'sha-{i}','sample.pdf',f'doc-{i}.pdf','["noi-bo"]',
                            json.dumps({'ingestion_revision':PIPELINE_REVISION,'embedding':'fixture'}),'RUNNING'))
            db.execute('INSERT INTO ingestion_runs VALUES(?,?)',(2,'fixture'))
            for page in (1,2):
                a=candidate(dict(text=f'Số lượng 04. Trang {page}',box=[.1,.1,.9,.2],engine='pdf',score=.90),'native',page)
                b=candidate(dict(text=f'Số lượng 05. Trang {page}',box=[.1,.1,.9,.2],engine='tesseract',score=.95),'primary',page)
                regions,reviews=fuse_candidates([a,b],'SEARCHABLE_SCAN')
                db.execute('INSERT INTO extraction_pages VALUES(?,?,?,?)',(2,page,json.dumps(regions),json.dumps(reviews)))
            db.execute("UPDATE versions SET status='NEEDS_REVIEW' WHERE id=2")

    def tearDown(self):
        self.service.close()
        for key,value in self.env.items():
            if value is None: os.environ.pop(key,None)
            else: os.environ[key]=value
        self.tmp.cleanup()

    def test_parallel_process_ingestion_and_batch_review(self):
        # Child process writes real extraction checkpoints while the operator saves cards. / Tiến trình con ghi checkpoint trích thật trong khi người dùng lưu thẻ.
        code='''from pathlib import Path
from contextlib import closing
from Luong1_Nap_Tai_Lieu.index import connect
from Luong1_Nap_Tai_Lieu.ingestion_locks import version_lock
from Luong1_Nap_Tai_Lieu.ingestion_state import store_extraction
import sys,time
root=Path(sys.argv[1])
with version_lock(root,1),closing(connect(root)) as db:
 print('started',flush=True)
 for p in range(1,31):
  store_extraction(db,1,p,[],[])
  time.sleep(.015)
'''
        child=subprocess.Popen([sys.executable,'-c',code,str(self.root)],cwd=Path(__file__).resolve().parents[1],
                               stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
        try:
            self.assertEqual(child.stdout.readline().strip(),'started')
            with version_lock(self.root,2),closing(connect(self.root)) as db:
                cards=pending_cards(db,2)
                self.assertEqual(len(cards),2)
                for c in cards:
                    self.assertEqual(len(c['options']),2)
                    self.assertGreaterEqual(c['options'][0]['score'],c['options'][1]['score'])
                    request=dict(page=c['page'],index=c['index'],signature=c['signature'],confirmed=True,
                                 text=f'Số lượng 04. Trang {c["page"]}')
                    save_choice(db,2,request)
                    self.assertEqual(db.execute('SELECT count(*) FROM versions').fetchone()[0],2)
                self.assertTrue(all(c['choice'] for c in pending_cards(db,2)))
                new=finish_choices(db,2)
                self.assertEqual(new,3)
                self.assertEqual(db.execute('SELECT count(*) FROM versions').fetchone()[0],3)
                self.assertEqual(db.execute('SELECT count(*) FROM extraction_pages WHERE version=?',(new,)).fetchone()[0],2)
                self.assertEqual(pending_cards(db,new),[])
                with self.assertRaises(ValueError): finish_choices(db,2)
            _,err=child.communicate(timeout=20)
            self.assertEqual(child.returncode,0,err)
            with closing(connect(self.root)) as db:
                self.assertEqual(db.execute('SELECT count(*) FROM extraction_pages WHERE version=1').fetchone()[0],30)
                self.assertEqual(db.execute('SELECT status FROM versions WHERE id=2').fetchone()[0],'NEEDS_REVIEW')
        finally:
            if child.poll() is None: child.kill();child.communicate()

    def test_disconnected_writer_rolls_back(self):
        db=connect(self.root)
        db.execute('BEGIN IMMEDIATE')
        db.execute("INSERT INTO database_state VALUES('uncommitted',1)")
        db.close()
        with closing(connect(self.root)) as other,other:
            other.execute('BEGIN IMMEDIATE')
            self.assertIsNone(other.execute("SELECT value FROM database_state WHERE key='uncommitted'").fetchone())
            other.execute("INSERT INTO database_state VALUES('committed',2)")
        with closing(connect(self.root)) as db:
            self.assertEqual(db.execute("SELECT value FROM database_state WHERE key='committed'").fetchone()[0],2)

    def test_invalid_revision_and_incomplete_batch(self):
        with closing(connect(self.root)) as db:
            card=pending_cards(db,2)[0]
            with self.assertRaises(ValueError):
                save_choice(db,2,dict(page=card['page'],index=card['index'],signature='stale',confirmed=True,text='bad'))
            with self.assertRaises(ValueError): finish_choices(db,2)
            self.assertEqual(db.execute('SELECT count(*) FROM review_choices').fetchone()[0],0)

    def test_parallel_transactions_and_read_snapshots(self):
        def writes(i):
            with closing(connect(self.root)) as db:
                for k in range(12):
                    with db:
                        db.execute('BEGIN IMMEDIATE')
                        db.execute('INSERT INTO database_state VALUES(?,?)',(f'worker-{i}-{k}',k))
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(writes,range(4)))
        with closing(connect(self.root)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM database_state WHERE key LIKE 'worker-%'").fetchone()[0],48)
