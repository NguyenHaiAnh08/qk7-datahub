"""Document scheduling and resource safety. / Kiểm tra chia lượt và an toàn tài nguyên."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
import sqlite3
import time

import pytest

from model_services.llama_embedding import document_layers
from runtime_support.resource_locks import embedding_slot


def test_vram_reserve():
    assert document_layers("light", 3300, 650, "auto") == 99
    assert document_layers("light", 2400, 650, "auto") == 14
    assert document_layers("light", 3300, 650, "partial") == 14
    for free in (None, 0, 1700):
        assert not document_layers("light", free, 650, "auto")
    assert not document_layers("cpu", 8000, 650, "auto")
    assert not document_layers("balanced", 8000, 650, "cpu")


def test_turns_cleanup_and_priority(tmp_path):
    def count():
        with closing(sqlite3.connect(tmp_path/"embedding-queue.sqlite3")) as db:
            return db.execute("SELECT count(*) FROM turns").fetchone()[0]

    seen = []
    def work(n):
        with embedding_slot(tmp_path, timeout=4, finishing=n==3):
            seen.append(n)

    with ThreadPoolExecutor(max_workers=3) as pool:
        with embedding_slot(tmp_path):
            tasks = []
            for n in range(1, 4):
                tasks.append(pool.submit(work, n))
                deadline = time.monotonic()+2
                while count() < n+1 and time.monotonic()<deadline:
                    time.sleep(.01)
                assert count() == n+1
        for future in tasks:
            future.result(timeout=5)
    assert seen == [1,3,2]
    with pytest.raises(ValueError):
        with embedding_slot(tmp_path):
            raise ValueError()
    assert count() == 0


def test_expired_vl_is_stopped():
    from model_services.vl_worker import VLWorker
    from unittest.mock import Mock
    worker = VLWorker({}, None)
    process = worker.process = Mock()
    process.is_alive.side_effect = [True, True, False]
    worker.pipe = Mock()
    worker.pipe.poll.return_value = False
    with pytest.raises(TimeoutError, match="VL_INFERENCE_TIMEOUT"):
        worker.read("page", time.time())
    process.terminate.assert_called_once()
    process.join.assert_called_once()
    assert worker.process is None


def test_fallback_preserves_weights(tmp_path, monkeypatch):
    from model_services import llama_embedding as le, llama_runtime as rt
    from runtime_support import rag_policy
    name = next(iter(le.GGUF_FILES))
    model = tmp_path / le.GGUF_FILES[name]
    model.parent.mkdir()
    model.touch()
    monkeypatch.setattr(rag_policy, "hardware", lambda: "light")
    monkeypatch.setenv("RAG_DOCUMENT_GPU", "auto")
    monkeypatch.setattr(rt, "server_executable", lambda root: model)
    monkeypatch.setattr(rt, "gpu_environment", lambda *a, **kw: {"CUDA":"1"})
    monkeypatch.setattr(rt, "free_vram_mib", lambda: 3200)
    monkeypatch.setattr(rt, "help_output", lambda *a: "")
    calls = []

    @contextmanager
    def launch(command, url, client, stderr, env):
        calls.append((command[command.index("-ngl")+1], command[command.index("-m")+1]))
        if env:
            raise RuntimeError("GENERATOR_RAM_INSUFFICIENT")
        yield url

    monkeypatch.setattr(rt, "launch_process", launch)
    encoder = le.ResidentEncoder(tmp_path)
    try:
        encoder.endpoint(name)
        assert calls == [("99", str(model)), ("0", str(model))]
    finally:
        encoder.close()


def test_scan_priority_bounded(tmp_path):
    from ingestion_services.ingestion_scheduler import DocumentExecutor, image_hint
    from threading import Event
    pdf = tmp_path/"scan.pdf"
    pdf.write_bytes(b"%PDF-1.7 /Subtype /Image ")
    assert image_hint(pdf)
    pdf.write_bytes(b"%PDF-1.7 /Subtype /ImageMask ")
    assert not image_hint(pdf)
    gate, entered = Event(), Event()
    seen = []
    def block():
        entered.set()
        gate.wait(3)
    with DocumentExecutor(1) as executor:
        executor.dispatch(block)
        assert entered.wait(1)
        executor.dispatch(seen.append, 1)
        executor.dispatch(seen.append, 2)
        executor.dispatch(seen.append, 3, image=True)
        executor.dispatch(seen.append, 4, image=True)
        gate.set()
    assert seen == [1,3,2,4]


def test_prefetch_consumed_once_and_scoped(tmp_path):
    from ingestion_services.page_lookahead import Lookahead
    from concurrent.futures import Future
    source = tmp_path/"in.pdf"
    source.write_bytes(b"pdf")
    request = {"page":1, "config":{}, "models":"root"}
    ahead = Lookahead(tmp_path, None, None)
    try:
        from pathlib import Path
        path = Path(ahead.temp.name)/"test"
        path.mkdir()
        (path/"1.png").write_bytes(b"raster")
        future = Future()
        future.set_result({"page":1})
        ahead.pending[ahead.key(source, 1, 1, request)] = (future, path, 1)
        assert not ahead.take(source, tmp_path, 2, request)
        assert not ahead.take(source, tmp_path, 1, dict(request, models="other"))
        assert ahead.take(source, tmp_path, 1, request) == ({"page":1}, 1)
        assert (tmp_path/"1.png").read_bytes() == b"raster"
        assert not ahead.take(source, tmp_path, 1, request)
    finally:
        ahead.close()
