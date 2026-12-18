"""Relay exact child-process stage locations to the parent flow worker. / Chuyển vị trí công đoạn chính xác từ tiến trình con về worker cha."""
from contextlib import contextmanager
from itertools import count
import os
import time


def child_collector(queue):
    serial=count(1)
    dev=os.getenv('RAG_DEV_MODE')=='1'
    @contextmanager
    def collect(label):
        from ingestion_services.flow_metrics import context,position
        location=context()
        span=f'cpu:{os.getpid()}:{next(serial)}'
        start=time.perf_counter()
        cpu=time.process_time()
        queue.put(dict(kind='stage',label=label,invocation=span,started_at=time.time(),context=location))
        ok=False
        try:
            with position(parent_span_id=span):
                yield
            ok=True
        finally:
            seconds=time.perf_counter()-start
            ram=None
            if dev:
                import psutil
                ram=psutil.Process().memory_info().rss/1048576
            queue.put(dict(kind='metric',label=label,invocation=span,seconds=seconds,ok=ok,
                           cpu=100*(time.process_time()-cpu)/max(seconds,1e-9) if dev else None,
                           ram=ram,io=None,context=location))
    return collect
