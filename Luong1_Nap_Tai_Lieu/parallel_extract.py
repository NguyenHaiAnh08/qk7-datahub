"""Bound CPU-only page extraction; leave AI models in the shared runtime. / Giới hạn trích trang CPU; giữ model AI trong runtime dùng chung."""
from concurrent.futures import ProcessPoolExecutor, wait, FIRST_COMPLETED
from multiprocessing import get_context
from pathlib import Path
import os
import time
import json

_SOURCE = None
_VISION = None
_EVENTS = None


def worker_count(path, config, remaining):
    """Reuse OCR2DOCX's PDF-copy budget and also account for raster workspaces. / Dùng lại ngân sách bản sao PDF của OCR2DOCX và tính thêm vùng làm việc ảnh."""
    if Path(path).suffix.lower() != '.pdf' or remaining < 2:
        return 1
    choices = config.get('dev_models', {})
    from model_services.model_client import available
    # Explicit non-shared backends must not create model replicas in every process. / Backend không dùng chung không được nhân bản model trong từng tiến trình.
    scan=choices.get('scan','auto')
    if scan not in ('auto','vie','eng','vie+eng'):
        return 1
    heavy=any(choices.get(k,'auto')!='off' for k in ('layout','weak','order','formula','tables'))
    if heavy and (not available() or config.get('runners') or config.get('oxr_port') or
                  scan!='auto' or choices.get('layout','auto')!='auto' or
                  choices.get('tables','auto') not in ('auto','off') or
                  choices.get('weak','auto') not in ('auto','off','vl') or
                  choices.get('order','auto') not in ('auto','local','off') or
                  choices.get('formula','auto') not in ('auto','local','off')):
        return 1
    from runtime_support.threads import cpu_budget
    budget_cpu=cpu_budget(config)
    spare=max(1,budget_cpu["usable_cores"]-budget_cpu["intra_op"]*budget_cpu["cpu_model_slots"])
    count = min(8, max(1,int(config.get('ocr_page_workers',1))),
                max(1,spare//max(1,int(config.get('active_documents',1)))), remaining)
    active=max(1,int(config.get('active_documents',1)))
    budget = max(1,int(config.get('parallel_source_budget_mb',1536)))*1024**2//active
    raster = int(config.get('ocr2docx',{}).get('max_page_pixels',8_500_000))*16
    per_worker = Path(path).stat().st_size*2 + raster + 64*1024**2
    try:
        import psutil
        budget=min(budget,int(psutil.virtual_memory().available*.5/active))
    except ImportError:
        pass
    return min(count,max(1,budget//max(1,per_worker)))


def _init(path, config, models, events):
    """Spawn-safe worker: one immutable source copy, no shared PyMuPDF object. / Worker an toàn với spawn: một bản nguồn bất biến, không chia sẻ đối tượng PyMuPDF."""
    global _SOURCE, _VISION, _EVENTS
    # Bound native pools before loading readers / Giới hạn luồng trước khi nạp bộ đọc.
    os.environ.update(OMP_NUM_THREADS='1', MKL_NUM_THREADS='1', OPENBLAS_NUM_THREADS='1',
                      NUMEXPR_NUM_THREADS='1', OMP_THREAD_LIMIT='1')
    from .vision import Vision
    _SOURCE=Path(path).read_bytes()
    _EVENTS=events
    _VISION=Vision(config,Path(models),shared=True)
    # Worker events include their actual page and process, not invocation guesses. / Sự kiện worker mang trang và tiến trình thật, không đoán từ lượt gọi.
    from ingestion_services import flow_metrics
    from .worker_telemetry import child_collector
    flow_metrics.collector=child_collector(events)
    flow_metrics.event_reporter=lambda kind,**values: events.put(dict(kind=kind,**values))
    if os.getenv('RAG_DEV_MODE')=='1':
        flow_metrics.reporter=lambda label,values: events.put(dict(kind='detail',label=label,values={**flow_metrics.context(),**values}))


def _read(number, folder):
    import pymupdf
    started=time.perf_counter()
    from ingestion_services.flow_metrics import position, stage
    with pymupdf.open(stream=_SOURCE,filetype='pdf') as doc, position(page=number,pages_total=doc.page_count,worker=f'CPU-{os.getpid()}'):
        with stage('Phân tích trang'):
            regions,reviews=_VISION.extract(doc[number-1],Path(folder),number)
    return number,regions,reviews,time.perf_counter()-started


def parallel_pages(path, vision, folder, numbers, count, check_pause):
    """Yield finished pages out of order; bound outstanding work and IPC payloads. / Trả trang theo thứ tự hoàn tất, giới hạn tác vụ chờ và payload IPC."""
    from ingestion_services.flow_metrics import report,event
    from queue import Empty
    from threading import Thread, Event
    ctx=get_context('spawn')
    events=ctx.Queue(maxsize=256)
    stopping=Event()
    def relay():
        while not stopping.is_set() or not events.empty():
            try:
                item=events.get(timeout=.1)
            except Empty:
                continue
            event(item.pop('kind'),**item)
    pump=Thread(target=relay,daemon=True)
    pump.start()
    remaining=iter(numbers)
    try:
        yield from _parallel_run(path,vision,folder,remaining,count,check_pause,ctx,events)
    finally:
        stopping.set()
        pump.join(timeout=5)
        events.close()
        events.join_thread()


def _parallel_run(path,vision,folder,remaining,count,check_pause,ctx,events):
    from ingestion_services.flow_metrics import report
    with ProcessPoolExecutor(max_workers=count,mp_context=ctx,
                             initializer=_init,initargs=(str(path),vision.config,str(vision.models),events)) as pool:
        pending=set()
        def submit():
            number=next(remaining,None)
            if number is not None: pending.add(pool.submit(_read,number,str(folder)))
        try:
            for _ in range(count): submit()
            while pending:
                check_pause()
                done,_=wait(pending,timeout=.25,return_when=FIRST_COMPLETED)
                for future in done:
                    pending.remove(future)
                    number,regions,reviews,seconds=future.result()
                    check_pause()
                    report('OCR page worker',{'page':number,'worker_seconds':seconds,'workers':count})
                    yield number,regions,reviews
                    submit()
        finally:
            for future in pending: future.cancel()
