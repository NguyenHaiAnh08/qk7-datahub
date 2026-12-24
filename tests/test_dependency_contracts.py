"""Guard public compatibility and independently usable runtime contracts. / Bảo vệ tương thích công khai và hợp đồng runtime dùng độc lập."""
from contextlib import closing
import json
from multiprocessing.connection import Listener
import os
from pathlib import Path
import subprocess
import sys
from threading import Thread
from types import SimpleNamespace

import pytest


def test_clients_import_without_service_or_ingestion_side_effects():
    code = '''import sys
from model_services import model_client, model_loaders, llama_embedding
from storage import database_client, source_records
from ingestion_services import extraction_client, ocr_settings
from runtime_support import resource_locks
assert not any(n in sys.modules for n in ('model_services.model_runtime','storage.database_writer','ingestion_services.global_extraction'))
assert not any(n.startswith(('Luong1_Nap_Tai_Lieu','Luong2_Truy_Van','language_core')) for n in sys.modules)
assert not any(n in sys.modules for n in ('torch','transformers','sentence_transformers'))
'''
    subprocess.run([sys.executable, '-c', code], check=True, cwd=Path(__file__).resolve().parents[1], timeout=20)


def test_legacy_exports_share_caches_health_and_exception_identity():
    from model_services import model_client
    from model_services import model_loaders
    from model_services import model_runtime
    from storage import database_client
    from storage import database_writer
    from ingestion_services.ingestion_control import ReadingPaused
    from Luong1_Nap_Tai_Lieu import pipeline, vision, source_fusion
    from language_core.spelling_worker import corrected
    from storage import source_records
    from runtime_support import resource_locks

    assert model_runtime.model_health is model_client.model_health
    for name in ('encoder', 'ranker', 'protonx', 'validate_embedding_texts'):
        assert getattr(model_runtime, name) is getattr(model_loaders, name)
    assert model_runtime.corrected is corrected
    for name in ('Row', 'Cursor', 'WriterConnection', 'enabled'):
        assert getattr(database_writer, name) is getattr(database_client, name)
    assert pipeline.ReadingPaused is ReadingPaused
    assert vision.box is source_records.box
    assert source_fusion.candidate is source_records.candidate


@pytest.mark.parametrize('reply,raises', [({'value': ['ok']}, None), ({'error': 'MODEL_BUSY'}, RuntimeError)])
def test_model_client_preserves_authenticated_request_and_error_protocol(monkeypatch, reply, raises):
    from model_services.model_client import call
    key = b'contract-test-key'
    listener = Listener(('127.0.0.1', 0), authkey=key)
    captured = []

    def serve():
        with listener.accept() as link:
            captured.append(json.loads(link.recv_bytes()))
            link.send_bytes(json.dumps(reply).encode())

    worker = Thread(target=serve, daemon=True)
    worker.start()
    monkeypatch.setenv('RAG_MODEL_PORT', str(listener.address[1]))
    monkeypatch.setenv('RAG_MODEL_KEY', key.hex())
    try:
        if raises:
            with pytest.raises(raises, match='MODEL_BUSY'):
                call('embedding_query', ['text'], batch=3, device='cpu', timeout=2, scope='acl-a')
        else:
            assert call('embedding_query', ['text'], batch=3, device='cpu', timeout=2, scope='acl-a') == ['ok']
        worker.join(timeout=3)
        assert not worker.is_alive()
        assert captured[0][:4] == ['embedding_query', ['text'], 3, 'cpu']
        assert isinstance(captured[0][4], float)
        assert captured[0][5] == 'acl-a'
    finally:
        listener.close()


def test_pause_signal_matches_public_pipeline_exception(tmp_path, monkeypatch):
    from Luong1_Nap_Tai_Lieu.index import connect
    from Luong1_Nap_Tai_Lieu.ingestion_state import store_extraction
    from Luong1_Nap_Tai_Lieu.pipeline import ReadingPaused

    monkeypatch.delenv('RAG_WRITER_PORT', raising=False)
    with closing(connect(tmp_path)) as db:
        with db:
            db.execute("INSERT INTO versions(id,status) VALUES(1,'PAUSED')")
        with pytest.raises(ReadingPaused):
            store_extraction(db, 1, 1, [], [])
        assert db.execute('SELECT count(*) FROM extraction_pages').fetchone()[0] == 0


@pytest.mark.parametrize('second', ['Phải nộp 12 hồ sơ', 'Phải nộp 13 hồ sơ', 'Không nộp 12 hồ sơ'])
def test_source_choice_preserves_critical_numbers_and_obligations(second):
    from Luong1_Nap_Tai_Lieu.auto_source_review import auto_choice
    bounds = [.1, .1, .9, .2]
    review = dict(status='PENDING', severity='S2', code='AMBIGUOUS_OVERLAP', box=bounds,
                  readings=[dict(text='Phải nộp 12 hồ sơ', engine='primary:tesseract', score=.999, box=bounds),
                            dict(text=second, engine='native', score=.90, box=bounds)])
    # Not even two equal readings verify a number: the same misprint can fool both. / Hai bản giống nhau cũng chưa xác minh được con số: cùng một nét hỏng có thể lừa cả hai.
    assert auto_choice(review) is None


def test_table_grid_requires_complete_nonoverlapping_owned_cells():
    from Luong1_Nap_Tai_Lieu.source_fusion import _table_valid
    cells = [dict(row=0, column=0, text='A', box=[0, 0, .5, 1]),
             dict(row=0, column=1, text='', box=[.5, 0, 1, 1])]
    table = dict(box=[0, 0, 1, 1], cells=cells)
    assert _table_valid(table)
    assert not _table_valid(dict(table, cells=[cells[1]]))
    assert not _table_valid(dict(table, cells=[cells[0], cells[0]]))
    assert not _table_valid(dict(table, cells=[dict(cells[0], row=True)]))
    assert not _table_valid(dict(table, cells=[dict(cells[0], box=[1, 1, 2, 2])]))


def test_ocr_settings_compatibility_entry_point(tmp_path):
    from ingestion_services.ocr_settings import settings_for
    from Luong1_Nap_Tai_Lieu import ocr2docx_adapter
    vision = SimpleNamespace(config={'tesseract': 'tesseract', 'tessdata': 'tessdata'}, models=tmp_path)
    assert ocr2docx_adapter.settings_for is settings_for
    assert settings_for(vision)['tessdata'] == str((tmp_path/'tessdata').resolve())
