"""Real app dispatch, bounded CPU scheduling and embedding overlap. / Kiểm tra điều phối ứng dụng thật, giới hạn CPU và embedding chồng lấp."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from threading import Event
from types import SimpleNamespace
import json
import sqlite3
import time
from unittest.mock import patch

from app_server import app_state as app
from ingestion_services import global_extraction
from model_services import model_runtime
from storage.database_writer import start as start_writer
from ingestion_services.ingestion_scheduler import PageAdmission, document_capacity
from Luong1_Nap_Tai_Lieu.index import connect, enqueue
from test_streaming_v3 import config, make_pdf


def until(predicate, seconds=15):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(.03)
    return False


def test_document_slots_not_collapsed_by_ram_or_cpu():
    # Old startup reduced this to one worker / Startup cũ ép về một.
    with patch('psutil.virtual_memory', return_value=SimpleNamespace(available=2*1024**3)), patch('os.cpu_count', return_value=2):
        cfg = dict(active_documents=3, global_page_workers=4)
        assert document_capacity(cfg) == 3
        assert global_extraction.capacity(cfg) == 1
    assert document_capacity(dict(active_documents=1)) == 1
    assert document_capacity(dict(active_documents=100)) == 8


def test_page_admission_fair_with_single_cpu():
    gate = PageAdmission(1)
    served = []
    def page(version, number):
        with gate.slot(version):
            served.append((version, number))
    with ThreadPoolExecutor(max_workers=4) as pool:
        with gate.slot(1):
            futures = []
            for v,n in [(1,2),(1,3),(2,1),(3,1)]:
                futures.append(pool.submit(page,v,n))
                assert until(lambda:len(gate.waiting)==len(futures))
        for f in futures: f.result(timeout=4)
    assert served[0] == (2,1)
    assert served.index((1,2)) < served.index((1,3))
    assert gate.running == 0 and not gate.waiting


def test_app_schedule_extracts_second_document_while_first_encodes(tmp_path, monkeypatch):
    """Actual app.run subprocesses, real IPC/PDF/SQLite; neural inference is a fixture. / Chạy subprocess app.run và IPC/PDF/SQLite thật; suy luận neural dùng fixture."""
    cfg = config()
    cfg.update(data='data', models='models', embedding='fixture', embedding_batch=4,
               active_documents=3, global_page_workers=2, ocr_page_workers=2,
               block_pending_review=True, embedding_queue_wait_ms=0)
    root = tmp_path/'data'; models = tmp_path/'models'; model = models/'fixture'
    model.mkdir(parents=True); (model/'config.json').write_text('{}')
    path = tmp_path/'config.json'; path.write_text(json.dumps(cfg))
    root.mkdir(); (root/'settings.json').write_text(json.dumps({'pipeline_models':cfg['dev_models']}))
    encode_started = Event(); release = Event()
    class SlowEncoder:
        tokenizer = SimpleNamespace(encode=lambda text, **kw:text.split())
        def encode(self, texts, **kw):
            encode_started.set()
            if not release.wait(25): raise RuntimeError('test embedding barrier timeout')
            # Stop before FAISS publication / Dừng trước công bố FAISS.
            raise RuntimeError('controlled test stop after overlap')
    for key in ('RAG_WRITER_PORT','RAG_WRITER_KEY','RAG_WRITER_ROOT','RAG_CPU_POOL_PORT','RAG_CPU_POOL_KEY',
                'RAG_CPU_POOL_ROOT','RAG_CPU_POOL_COUNT','RAG_MODEL_PORT','RAG_MODEL_KEY','RAG_PREWARM'):
        # setenv first so pytest records the key and removes what the services set later.
        # Gọi setenv trước để pytest ghi nhận khóa và gỡ giá trị các dịch vụ đặt sau đó.
        monkeypatch.setenv(key, ''); monkeypatch.delenv(key)
    monkeypatch.setattr(app,'cfg',cfg,raising=False); monkeypatch.setattr(app,'config',path,raising=False)
    monkeypatch.setattr(app,'data_root',root,raising=False)
    monkeypatch.setattr(app,'jobs',{}); monkeypatch.setattr(app,'active_ingest',{}); monkeypatch.setattr(app,'children',set())
    monkeypatch.setattr(app,'writers',ThreadPoolExecutor(max_workers=1))
    monkeypatch.setattr(app,'document_slots',1)
    monkeypatch.setattr(model_runtime,'encoder',lambda *a:SlowEncoder())
    monkeypatch.setattr(model_runtime,'validate_embedding_texts',lambda *a:None)
    # Simulate low RAM at startup / Giả lập RAM rảnh thấp.
    with patch('psutil.virtual_memory',return_value=SimpleNamespace(available=3*1024**3)):
        app.writers.shutdown(wait=True); app.configure_ingestion()
        cpu = global_extraction.start(root,cfg)
    writer = start_writer(root); runtime = model_runtime.start(cfg,models,root)
    try:
        ids=[]
        with closing(connect(root)) as db:
            for label in ('First','Second','Third'):
                source=tmp_path/f'{label}.pdf'; make_pdf(source,label,2)
                ids.append(enqueue(db,root,source,label,['noi-bo'],{'embedding':'test-v1'})['id'])
        first=app.schedule(ids[0],'First.pdf','QUEUED',dev=True)
        assert encode_started.wait(15), app.jobs
        second=app.schedule(ids[1],'Second.pdf','QUEUED',dev=True)
        third=app.schedule(ids[2],'Third.pdf','QUEUED',dev=True)
        def extracted():
            with closing(sqlite3.connect(root/'index.sqlite3')) as db:
                return all(db.execute('SELECT count(*) FROM extraction_pages WHERE version=?',(v,)).fetchone()[0]==2 for v in ids[1:])
        assert until(extracted), app.jobs
        with app.LOCK:
            assert app.jobs[first]['status']=='running' and not release.is_set()
            assert all(app.jobs[k]['status']=='running' for k in (second,third)), app.jobs
            for k in (second,third):
                assert app.jobs[k]['runs']['CPU extraction']
            print('APP_OVERLAP: first embedding blocked; second and third each wrote 2 real extraction checkpoints; 3 active documents; CPU pool capacity',cpu.workers)
    finally:
        release.set()
        app.writers.shutdown(wait=True,cancel_futures=True)
        cpu.close(); runtime.close(); runtime.close_generator(); writer.close()
