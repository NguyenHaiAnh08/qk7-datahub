"""Verify early completion and broker telemetry / Kiểm trả sớm và số đo broker."""
from concurrent.futures import Future
from threading import Event, Thread
from time import time
from types import SimpleNamespace

import numpy as np
import pytest

from ingestion_services.embedding_scheduler import EmbeddingScheduler, Request


def test_ready_request_returns_before_unrelated_batch_finishes():
    """A completed request survives a later failure / Yêu cầu đủ vector độc lập lỗi lô sau."""
    entered, release = Event(), Event()

    def encode(texts, **_options):
        if texts == ["long"]:
            entered.set()
            assert release.wait(3)
            raise RuntimeError("later batch failed")
        return np.array([[1., 0.]] * len(texts))

    model = SimpleNamespace(encode=encode, tokenizer=SimpleNamespace(encode=lambda text, **_: [1]*len(text)))
    broker = EmbeddingScheduler(lambda _: model, lambda *_: None, "test", wait_ms=0)
    short = Request(["a", "a"], 1, "cpu", time()+10, Future(), telemetry=True)
    long = Request(["long"], 1, "cpu", time()+10, Future())
    thread = Thread(target=broker._execute, args=([short, long],))
    thread.start()
    try:
        assert entered.wait(2)
        vectors, metrics = short.future.result(timeout=.5)
        assert vectors == [[1., 0.], [1., 0.]]
        assert not long.future.done()
        assert {"model_load", "validate", "tokenize", "encode", "normalize", "assemble_reply"} <= {
            item["label"] for item in metrics["spans"]}
        assert all(s["seconds"] >= 0 for s in metrics["spans"])
    finally:
        release.set()
        thread.join(3)
    assert isinstance(long.future.exception(), RuntimeError)


def test_cache_hit_does_not_wait_for_another_inference():
    """Cached work may finish before misses / Cache được trả trước các phần cần mã hóa."""
    def encode(*_args, **_kwargs):
        raise ValueError("miss fails")

    model = SimpleNamespace(encode=encode, tokenizer=SimpleNamespace(encode=lambda *_a, **_k: [1]))
    broker = EmbeddingScheduler(lambda _: model, lambda *_: None, "test")
    import hashlib
    key = hashlib.sha256(("test\0cpu\0\0cached").encode()).digest()
    broker.cache.put(key, np.array([1., 0.], dtype="<f4"))
    hit = Request(["cached"], 1, "cpu", time()+10, Future(), telemetry=True)
    miss = Request(["miss"], 1, "cpu", time()+10, Future())
    broker._execute([hit, miss])
    assert hit.future.result()[1]["cache_hits"] == 1
    assert isinstance(miss.future.exception(), ValueError)


def test_queue_delay_has_server_timestamps():
    """Include waiting and grouping phases / Ghi cả thời gian chờ và gom nhóm."""
    model = SimpleNamespace(encode=lambda texts, **_: [[1., 0.]] * len(texts),
                            tokenizer=SimpleNamespace(encode=lambda *_a, **_k: [1]))
    broker = EmbeddingScheduler(lambda _: model, lambda *_: None, "test", wait_ms=10)
    _, trace = broker.submit(["a"], 1, "cpu", time()+5, telemetry=True)
    assert {"queue_wait", "coalesce", "device_lock_wait"} <= {s["label"] for s in trace["spans"]}


def test_trace_reports_actual_precision_and_residency():
    """Distinguish requested settings from actual weights / Phân biệt cấu hình yêu cầu và trọng số thực."""
    parameter=SimpleNamespace(dtype='bfloat16',numel=lambda:1024,element_size=lambda:2)
    model=SimpleNamespace(encode=lambda texts,**_: [[1.,0.]]*len(texts),device='cpu',max_seq_length=32768,
                          parameters=lambda:iter([parameter]),tokenizer=SimpleNamespace(encode=lambda *_a,**_k:[1]))
    broker=EmbeddingScheduler(lambda _:model,lambda *_:None,'precision-test',wait_ms=0)
    _,trace=broker.submit(['a'],1,'cpu',time()+5,telemetry=True)
    assert trace['model']==dict(dtype='bfloat16',device='cpu',parameter_mib=2/1024,max_seq_length=32768)
    from runtime_support.broker_trace import display_summary
    assert display_summary(trace)['Model · dtype']=='bfloat16'


def test_thread_budget_preserves_ingestion_checkpoint_signature():
    """Performance tuning keeps checkpoint compatibility / Đổi luồng vẫn dùng được checkpoint."""
    from Luong1_Nap_Tai_Lieu.ingestion_state import signature
    assert signature({"model_cpu_threads":2}) == signature({"model_cpu_threads":4})


def test_readable_metrics_preserve_units_and_missing_samples():
    """Missing samples stay unknown / Thiếu mẫu được giữ là chưa xác định."""
    from runtime_support.broker_trace import display_summary
    summary=display_summary(dict(request_id="r",seconds=2,cache_hits=0,misses=1,
                                spans=[dict(label="encode",seconds=1.5)],resources=[]))
    assert summary["encode (s)"] == 1.5
    assert summary["RAM tiến trình (MiB) đỉnh"] is None


def test_physical_budget_reserves_capacity_for_extraction(monkeypatch):
    """Count physical cores rather than SMT threads / Dùng lõi vật lý thay cho số luồng SMT."""
    import psutil
    from runtime_support.threads import cpu_budget
    monkeypatch.setattr(psutil,"cpu_count",lambda logical=True:16 if logical else 8)
    monkeypatch.setattr(psutil,"Process",lambda:SimpleNamespace(cpu_affinity=lambda:list(range(16))))
    budget=cpu_budget({"model_cpu_threads":6,"global_page_workers":2})
    assert budget["intra_op"] == 6 and budget["reserved_extraction_workers"] == 2
    assert budget["intra_op"]*budget["cpu_model_slots"]+budget["reserved_extraction_workers"] <= 8


def test_cpu_gpu_gates_have_consistent_order():
    """Avoid opposing lock order across model roles / Tránh thứ tự khóa ngược giữa các model."""
    calls=[]
    class Gate:
        def __init__(self,name):
            self.name=name
        def __enter__(self):
            calls.append("enter "+self.name)
        def __exit__(self,*_):
            calls.append("exit "+self.name)
    model=SimpleNamespace(encode=lambda values,**_: [[1.,0.]]*len(values),
                          tokenizer=SimpleNamespace(encode=lambda *_a,**_k:[1]))
    broker=EmbeddingScheduler(lambda _:model,lambda *_:None,"test",cpu_lock=Gate("cpu"),gpu_lock=Gate("gpu"))
    req=Request(["a"],1,"cuda",time()+5,Future())
    broker._execute([req])
    assert req.future.result() == [[1.,0.]]
    assert calls == ["enter cpu","enter gpu","exit gpu","exit cpu"]*2


def test_failed_request_retains_broker_trace():
    """Failures retain measured phases / Lỗi vẫn giữ các pha đã đo."""
    def fail(*_a,**_k):
        raise ValueError("inference failed")
    model=SimpleNamespace(encode=fail,tokenizer=SimpleNamespace(encode=lambda *_a,**_k:[1]))
    broker=EmbeddingScheduler(lambda _:model,lambda *_:None,"test",wait_ms=0)
    with pytest.raises(ValueError) as caught:
        broker.submit(["a"],1,"cpu",time()+5,telemetry=True)
    assert any(s["label"]=="encode" for s in caught.value.broker_trace["spans"])
