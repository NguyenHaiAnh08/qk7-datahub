"""Stream pages in source order / Chuyển trang đã trích theo thứ tự nguồn."""
from contextlib import closing, contextmanager
from contextvars import copy_context
from pathlib import Path
from threading import Condition, Thread, Event
import json

from ingestion_services.flow_metrics import position, progress, stage
from .ingestion_state import store_extraction
from .duyet import apply_review


def shared_pages(source, vision, folder, numbers, version, check_pause, *, request=None):
    """Handle extraction fallback locally / Xử lý dự phòng trích trang tại bên gọi."""
    from concurrent.futures import ThreadPoolExecutor, wait, FIRST_COMPLETED
    import os
    from ingestion_services.extraction_client import request_page
    from .document_io import open_document
    from .page_extract import finish_page
    request = request_page if request is None else request
    count = max(1, min(4, int(vision.config.get('ocr_page_workers', 2)), int(os.getenv('RAG_CPU_POOL_COUNT', '1'))))
    iterator = iter(numbers)
    with ThreadPoolExecutor(max_workers=count, thread_name_prefix='rag-cpu-client') as executor:
        pending = {}

        def submit():
            page = next(iterator, None)
            if page is not None:
                pending[page] = executor.submit(copy_context().run, request, source, vision, folder, page, version)

        def finish_ready(doc, ready):
            for page in sorted(p for p, f in pending.items() if f in ready):
                check_pause()
                prepared = pending.pop(page).result()
                submit()
                with position(version=version, page=page, pages_total=doc.page_count, worker='AI fallback'):
                    with stage('Phân tích trang'):
                        regions, reviews = finish_page(vision, doc[page-1], folder, page, prepared)
                yield page, regions, reviews

        for _ in range(count):
            submit()
        try:
            with open_document(source, Path(source).suffix) as doc:
                while pending:
                    check_pause()
                    ready, _ = wait(tuple(pending.values()), timeout=.2, return_when=FIRST_COMPLETED)
                    yield from finish_ready(doc, ready)
        finally:
            for future in pending.values():
                future.cancel()


def pending_pages(doc, vision, folder, completed, max_bytes, corrections=(), check_pause=lambda: None):
    """Bound sequential extraction by JSON size / Giới hạn trích tuần tự theo dung lượng JSON."""
    for index, page in enumerate(doc, start=1):
        # Use one-based page numbers matching checkpoint keys. / Số trang bắt đầu từ 1 và trùng với khóa trang đã lưu trong checkpoint.
        if index in completed:
            continue
        check_pause()
        with position(page=index, pages_total=doc.page_count):
            regions, reviews = vision.extract(page, folder, index)
        from .duyet import apply_review
        apply_review(regions,reviews,corrections,index)
        # Bound UTF-8 region/review JSON size, not raster memory. / Giới hạn tính trên JSON UTF-8 của vùng và phiếu duyệt, không đo bộ nhớ ảnh.
        size = len(json.dumps([regions, reviews], ensure_ascii=False).encode("utf-8"))
        if size > max_bytes:
            raise ValueError(f"Trang {index} vượt prefetch_bytes, hãy tăng giới hạn")
        yield index, regions, reviews, size


def _load_page(db, version, page):
    """Load one page without a waiting cursor / Đọc từng trang, không giữ cursor khi chờ."""
    cursor = db.execute('SELECT regions,reviews FROM extraction_pages WHERE version=? AND page=?',(version,page))
    try:
        row = cursor.fetchone()
    finally:
        cursor.close()
    return (page,*map(json.loads,row)) if row else None


def _producer(root, version, config, vision, folder, extracted, total, notify, check_pause):
    """Isolate extraction handles / Luồng trích tự quản lý PDF và kết nối SQLite."""
    from .index import connect
    from .document_io import open_document
    from .parallel_extract import worker_count, parallel_pages
    from .auto_source_review import accept_page_choices
    from ingestion_services.extraction_client import eligible
    identifier = version['id']
    corrections = json.loads(version['metadata']).get('corrections',[])
    missing = [n for n in range(1,total+1) if n not in extracted]
    if not missing:
        return
    with closing(connect(root)) as db:
        # Global pool only executes the CPU primary stage. AI fallback runs here. / Pool chung chỉ chạy bước CPU chính; dự phòng AI chạy tại đây.
        if eligible(vision,root):
            stream = shared_pages(version['original'],vision,folder,missing,identifier,check_pause)
            _save_stream(db,stream,identifier,config,corrections,extracted,total,notify,check_pause,accept_page_choices)
        else:
            with open_document(version['original'],Path(version['original']).suffix) as doc:
                count = worker_count(version['original'],config,len(missing))
                stream = (parallel_pages(version['original'],vision,folder,missing,count,check_pause) if count>1 else
                          ((p,r,v) for p,r,v,_ in pending_pages(doc,vision,folder,extracted,config['prefetch_bytes'],(),check_pause)))
                _save_stream(db,stream,identifier,config,corrections,extracted,total,notify,check_pause,accept_page_choices)


def _save_stream(db, stream, identifier, config, corrections, extracted, total, notify, check_pause, auto_accept):
    try:
        for page,regions,reviews in stream:
            with position(version=identifier,page=page,pages_total=total):
                apply_review(regions,reviews,corrections,page)
                # Accept exact 100/100 even when optional auto-review is off. / Luôn tự chọn điểm chính xác 100/100 dù tắt tự chọn tùy chọn.

                auto_accept(regions,reviews,page,optional=config.get('auto_source_review',True))
                if config.get('auto_source_review',True) and config.get('vote_source_review',True):
                    # Agreement between readings (A1-A3, B6, B7). / Đồng thuận giữa các bản đọc.
                    from .vote_source_review import library_lexicon, review_page as vote_page
                    vote_page(regions,reviews,page,library_lexicon(db,identifier))
                if config.get('llm_source_review'):
                    # Experimental Dev option: shared LLM checks the remaining cards. / Tùy chọn Dev thử nghiệm: LLM dùng chung soát các thẻ còn lại.
                    from .llm_source_review import review_page
                    review_page(regions,reviews,page,check=check_pause)
                if config.get('defer_source_review'):
                    # C8: publish now with the best readings, look later. / Công bố ngay với bản đọc tốt nhất, rà lại sau.
                    from .vote_source_review import defer_page
                    defer_page(regions,reviews,page)
                if len(json.dumps([regions,reviews],ensure_ascii=False).encode())>config['prefetch_bytes']:
                    raise ValueError('EXTRACTION_PAGE_EXCEEDS_PREFETCH_BYTES')
                check_pause()
                with stage('Extraction checkpoint A'):
                    store_extraction(db,identifier,page,regions,reviews)
                extracted.add(page)
                progress('extraction',len(extracted),total,unit='page',page_type=regions[0].get('page_type','UNKNOWN') if regions else 'DIGITAL')
                notify(any(r.get('status')=='PENDING' and r.get('blocking',True) for r in reviews))
    finally:
        stream.close()


@contextmanager
def streaming_pages(db, root, version, config, vision, folder, extracted, total, check_pause):
    """Stream staged pages in order with one-page lookahead and independent DB connections; never skip missing pages. / Đọc trang đệm theo thứ tự, giữ một trang đọc trước và kết nối DB riêng; không bỏ trang thiếu."""




    signal = Condition()
    state = {'done':False,'error':None}
    identifier = version['id']
    from .quality_gate import pending_count, NeedsReview
    has_pending = Event()
    if pending_count(db,identifier): has_pending.set()
    def notify(blocked=False):
        if blocked: has_pending.set()
        with signal:
            signal.notify_all()
    def produce():
        try:
            _producer(root,version,config,vision,folder,set(extracted),total,notify,check_pause)
        except BaseException as exc:
            state['error']=exc
        finally:
            with signal:
                state['done']=True
                signal.notify_all()
    thread = Thread(target=copy_context().run,args=(produce,),name=f'rag-extraction-{identifier}')
    thread.start()

    def ordered():
        if not config.get('stream_assembly',True):
            thread.join()
            if state['error'] is not None: raise state['error']
        for page in range(1,total+1):
            while True:
                check_pause()
                if state['error'] is not None:
                    raise state['error']
                record = _load_page(db,identifier,page)
                if record is not None:
                    yield record
                    break
                with signal:
                    done = state['done']
                    if not done:
                        signal.wait(timeout=.2)
                if done:
                    if state['error'] is not None: raise state['error']
                    # Re-read after completion to avoid a commit/notification race. / Đọc lại sau hoàn tất để tránh đua giữa commit và thông báo.
                    record = _load_page(db,identifier,page)
                    if record is None: raise ValueError('EXTRACTION_CHECKPOINT_INCOMPLETE')
                    yield record
                    break
        thread.join()
        if state['error'] is not None:
            raise state['error']
    class Window:
        def __init__(self): self.has_pending=has_pending
        def __iter__(self): return ordered()
        def extraction_complete(self): return state['done']
    try:
        yield Window()
    finally:
        # Finish or pause extraction cleanly; retain committed phase A on index errors. / Kết thúc hoặc tạm dừng trích an toàn; giữ pha A đã commit khi lập chỉ mục lỗi.
        thread.join()
