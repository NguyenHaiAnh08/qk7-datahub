"""Share a bounded CPU extraction pool / Dùng chung pool CPU trích trang có giới hạn."""
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from multiprocessing import get_context
from multiprocessing.connection import Listener, AuthenticationError
from pathlib import Path
from queue import Queue, Empty
from threading import Thread, Event, Lock, BoundedSemaphore
import json
import os
import secrets
import sqlite3
import warnings
import time
from uuid import uuid4

from ingestion_services.extraction_client import MAX_FRAME, available, eligible, _send, request_page
_EVENTS = None


def _init(events):
    """Keep CPU extraction workers lean / Worker CPU không nạp model tùy chọn."""
    global _EVENTS
    _EVENTS = events
    os.environ.update(OMP_NUM_THREADS='1', MKL_NUM_THREADS='1', OMP_THREAD_LIMIT='1',
                      OPENBLAS_NUM_THREADS='1', NUMEXPR_NUM_THREADS='1')


class _EventSink:
    def __init__(self, task):
        """Bind telemetry to its task / Gắn sự kiện đo với đúng tác vụ."""
        self.task = task

    def put(self, item):
        """Namespace relayed worker spans / Tách định danh khoảng đo theo worker."""
        item=dict(item)
        if 'invocation' in item: item['invocation']=self.task+':'+str(item['invocation'])
        if item.get('context',{}).get('parent_span_id') is not None:
            item['context']=dict(item['context'],parent_span_id=self.task+':'+str(item['context']['parent_span_id']))
        _EVENTS.put((self.task, item))


def _prepare(task, source, folder, config, models, page, version, dev):
    """Isolate PDF handles per task / Mỗi tác vụ mở PDF riêng, chỉ chuyển kết quả CPU."""
    from Luong1_Nap_Tai_Lieu.document_io import open_document
    from Luong1_Nap_Tai_Lieu.vision import Vision
    from Luong1_Nap_Tai_Lieu.page_extract import prepare_page
    from Luong1_Nap_Tai_Lieu.worker_telemetry import child_collector
    from ingestion_services import flow_metrics as fm
    sink = _EventSink(task)
    os.environ['RAG_DEV_MODE'] = '1' if dev else '0'
    fm.collector = child_collector(sink)
    fm.event_reporter = lambda kind, **values: sink.put(dict(kind=kind, **values))
    fm.reporter = lambda label, values: sink.put(dict(kind='detail', label=label, values={**fm.context(), **values})) if dev else None
    try:
        with open_document(Path(source), Path(source).suffix) as doc, fm.position(
                version=version, page=page, pages_total=doc.page_count, worker=f'Global CPU-{os.getpid()}'):
            with fm.stage('CPU extraction'):
                vision = Vision(config, Path(models), shared=True)
                result = prepare_page(vision, doc[page-1], Path(folder), page)
            return result
    finally:
        sink.put({'kind':'_end'})


def capacity(config):
    """Bound workers by CPU and RAM / Giới hạn worker theo CPU và RAM xử lý ảnh."""
    requested = max(1, min(8, int(config.get('global_page_workers', config.get('ocr_page_workers', 2)))))
    cpu = max(1, (os.cpu_count() or 1) - 1)
    budget = max(1, int(config.get('parallel_source_budget_mb', 1536))) * 1024**2
    try:
        import psutil
        # Reserve physical capacity for inference / Dành lõi vật lý cho suy luận.
        from runtime_support.threads import cpu_budget
        cpu=min(cpu,cpu_budget(config)["reserved_extraction_workers"])
        budget = min(budget, int(psutil.virtual_memory().available * .4))
    except ImportError:
        pass
    pixels = int(config.get('ocr2docx', {}).get('max_page_pixels', 8500000))
    return max(1, min(requested, cpu, budget // max(1, pixels*24 + 128*1024**2)))


def start(root, config):
    """Start the shared pool before intake / Khởi động pool chung trước khi nạp tài liệu."""
    root = Path(root).resolve()
    count = capacity(config)
    ctx = get_context('spawn')
    events = ctx.Queue(maxsize=256)
    pool = ProcessPoolExecutor(max_workers=count, mp_context=ctx, initializer=_init, initargs=(events,))
    # A bounded admission queue limits pending pages as well as active workers. / Hàng đợi nhận có giới hạn khống chế cả trang chờ lẫn worker đang chạy.
    from ingestion_services.ingestion_scheduler import PageAdmission, document_capacity
    admission = PageAdmission(count)
    # Reserve request handlers for all admitted documents, even with one CPU worker.
    # Dành chỗ nhận yêu cầu cho mọi tài liệu, kể cả khi chỉ có một CPU worker.
    requests = max(count * 3, document_capacity(config) * min(4, count))
    slots = BoundedSemaphore(requests)
    handlers = ThreadPoolExecutor(max_workers=requests, thread_name_prefix='rag-cpu-request')
    stopping = Event()
    relay_stop = Event()
    routes = {}
    lock = Lock()
    key = secrets.token_bytes(32)
    listener = Listener(('127.0.0.1', 0), backlog=32, authkey=key)
    os.environ.update(RAG_CPU_POOL_PORT=str(listener.address[1]), RAG_CPU_POOL_KEY=key.hex(),
                      RAG_CPU_POOL_ROOT=str(root), RAG_CPU_POOL_COUNT=str(count))

    from .page_lookahead import Lookahead
    ahead = Lookahead(root, pool, _prepare)

    def relay():
        """Relay events to waiting clients / Chuyển sự kiện tới bên gọi đang chờ."""
        while not relay_stop.is_set():
            try:
                task, item = events.get(timeout=.1)
            except Empty:
                continue
            with lock:
                target = routes.get(task)
            if target is not None:
                target.put(item)

    def serve_one(link):
        """Handle one page extraction request / Xử lý một yêu cầu trích trang."""
        task = uuid4().hex
        inbox = Queue()
        future = None
        admitted = None
        try:
            request = json.loads(link.recv_bytes(MAX_FRAME))
            source = Path(request['source']).resolve()
            folder = Path(request['folder']).resolve()
            version = int(request['version'])
            if (not source.is_relative_to(root/'originals') or folder != (root/'versions'/str(version)).resolve()
                    or not source.is_file() or not folder.is_dir()):
                raise ValueError('CPU_POOL_SOURCE_SCOPE')
            # A failed speculative read falls through to normal, measured extraction.
            # Trích trước thất bại thì chạy lại theo luồng có đo đạc.
            try:
                cached = ahead.take(source, folder, version, request)
            except Exception as error:
                cached = None
                _send(link, {"event": dict(kind="detail", label="Prefetch retry", values={"reason":type(error).__name__})})
            if cached:
                value, started = cached
                _send(link, {"event": dict(kind="detail", label="CPU prefetch", values={
                    "version":version,"page":request["page"],"submitted_at":started})})
                _send(link, {"value":value})
                return
            with lock:
                routes[task] = inbox
            # Do not build a FIFO backlog inside ProcessPoolExecutor / Không dồn FIFO vào pool.
            slot = admission.slot(version)
            slot.__enter__()
            admitted = slot
            future = pool.submit(_prepare,task,str(source),str(folder),request['config'],request['models'],
                                 int(request['page']),version,bool(request['dev']))
            while True:
                try:
                    item = inbox.get(timeout=.15)
                except Empty:
                    if future.done() and future.exception() is not None:
                        future.result()
                    continue
                if item.get('kind') == '_end':
                    break
                _send(link, {'event':item})
            _send(link, {'value':future.result()})

        except Exception as exc:
            try:
                _send(link, {'error':str(exc)})
            except (OSError, ValueError):
                pass
        finally:
            # Never release a slot while a disconnected client's raster task is active. / Không trả lượt khi tác vụ ảnh của client mất kết nối vẫn đang chạy.
            if future is not None:
                if not future.cancel():
                    try: future.result()
                    except Exception: pass
            if admitted is not None:
                admitted.__exit__(None, None, None)
            with lock:
                routes.pop(task,None)
            slots.release()
            link.close()
            if not stopping.is_set() and "request" in locals() and isinstance(request, dict) and "config" in request:
                try:
                    if int(request["page"]) <= 3:
                        ahead.schedule(request)
                except (KeyError, ValueError, OSError, RuntimeError, sqlite3.Error) as error:
                    warnings.warn("CPU prefetch: " + type(error).__name__, RuntimeWarning)

    def accept():
        """Accept extraction clients / Nhận kết nối tới dịch vụ trích trang."""
        while not stopping.is_set():
            if not slots.acquire(timeout=.2):
                continue
            try:
                link = listener.accept()
            except (OSError,EOFError,AuthenticationError):  # One bad client must not end the loop. / Một client hỏng không được dừng vòng lặp.
                slots.release()
                if stopping.is_set(): return
                continue
            if stopping.is_set():
                link.close(); slots.release(); return
            try:
                handlers.submit(serve_one,link)
            except RuntimeError:
                link.close(); slots.release(); return

    pump = Thread(target=relay,daemon=True,name='rag-cpu-telemetry')
    pump.start()
    Thread(target=accept,daemon=True,name='rag-cpu-admission').start()

    class Service:
        workers = count
        def close(self):
            """Stop the extraction service and workers / Dừng dịch vụ trích trang và các worker."""
            stopping.set()
            listener.close()
            handlers.shutdown(wait=True,cancel_futures=False)
            pool.shutdown(wait=True,cancel_futures=True)
            ahead.close()
            relay_stop.set()
            pump.join(timeout=3)
            events.close()
    return Service()


def shared_pages(source, vision, folder, numbers, version, check_pause):
    """Reuse caller-side extraction fallback / Dùng lại xử lý trích trang dự phòng phía gọi."""
    from Luong1_Nap_Tai_Lieu.assembly_window import shared_pages as stream
    return stream(source, vision, folder, numbers, version, check_pause, request=request_page)
