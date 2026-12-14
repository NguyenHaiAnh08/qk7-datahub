"""Instrument actual CLI call boundaries in separate processes. / Đo tại ranh giới lời gọi thật của hai CLI trong tiến trình riêng."""
from contextlib import contextmanager
from collections import Counter
from ingestion_services import flow_metrics
import functools
from hashlib import sha256
from itertools import count
import json
import os
from pathlib import Path
import runpy
import sys
import threading
import time

import psutil

ROOT = Path(__file__).resolve().parents[1]  # App root above ingestion_services/. / Thư mục gốc app trên ingestion_services/.
LOCK = threading.Lock()
DEV = os.getenv("RAG_DEV_MODE")=="1"
PROCESS = psutil.Process()
START = time.perf_counter()
CPU_START = time.process_time()
IO_START = PROCESS.io_counters() if DEV else None
INVOCATIONS = count(1)
TELEMETRY = sys.stdout


def tree_rss():
    """Sample the worker tree; resident model service is a separate process. / Đo cây tiến trình worker; dịch vụ model thường trú chạy riêng."""
    total=0
    for proc in [PROCESS,*PROCESS.children(recursive=True)]:
        try: total+=proc.memory_info().rss
        except (psutil.NoSuchProcess,psutil.AccessDenied): pass
    return total/1048576

def emit(kind, **data):
    """Serialize worker events for the parent process. / Mã hóa sự kiện worker để gửi về tiến trình cha."""
    with LOCK:
        if DEV and kind in {"stage", "metric", "sample", "finished"}:
            io = PROCESS.io_counters()
            data["worker"] = dict(seconds=time.perf_counter()-START, cpu_seconds=time.process_time()-CPU_START,
                                  io=(io.read_bytes+io.write_bytes-IO_START.read_bytes-IO_START.write_bytes)/1048576,
                                  ram=PROCESS.memory_info().rss/1048576, sampled_at=time.time(),
                                  tree_rss=tree_rss())
        print("@flow " + json.dumps(dict(kind=kind, **data), ensure_ascii=False), file=TELEMETRY, flush=True)


@contextmanager
def sample(label):
    """Measure elapsed time and resources for a named stage. / Đo thời gian và tài nguyên của công đoạn có tên."""
    location=flow_metrics.context()
    if not DEV:
        invocation=next(INVOCATIONS)
        started=time.perf_counter()
        emit('stage',label=label,invocation=invocation,started_at=time.time(),context=location)
        ok=False
        try:
            with flow_metrics.position(parent_span_id=invocation):
                yield
            ok=True
        finally:
            emit('metric',label=label,invocation=invocation,seconds=time.perf_counter()-started,ok=ok,cpu=None,ram=None,io=None,context=location)
        return

    def begin():
        """Capture wall time, CPU time and I/O counters. / Ghi thời gian thực, thời gian CPU và bộ đếm I/O."""
        return time.perf_counter(), time.process_time(), PROCESS.io_counters()

    def finish(start, ok):
        """Emit resource deltas and completion status. / Gửi chênh lệch tài nguyên và trạng thái hoàn tất."""
        elapsed = time.perf_counter() - start[0]
        io = PROCESS.io_counters()
        emit("metric", label=label, invocation=invocation, seconds=elapsed, ok=ok,
             cpu=100 * (time.process_time()-start[1]) / max(elapsed, 1e-9),
             ram=PROCESS.memory_info().rss / 1048576,context=location,
             io=(io.read_bytes+io.write_bytes-start[2].read_bytes-start[2].write_bytes)/1048576)

    start = begin()
    invocation = next(INVOCATIONS)
    emit("stage", label=label, invocation=invocation, started_at=time.time(),context=location)
    ok = False
    try:
        with flow_metrics.position(parent_span_id=invocation):
            yield
        ok = True
    finally:
        finish(start, ok)


def measured(module, name, label, *, iterator=False, after=None, mark=None):
    """Instrument a function or streaming iterator. / Gắn đo đạc vào hàm hoặc iterator truyền dòng."""
    original = getattr(module, name)

    @functools.wraps(original)
    def call(*args, **kwargs):
        """Measure the wrapped function and its completion hook. / Đo hàm được bọc và hook hoàn tất của nó."""
        if mark:
            mark()
        with sample(label):
            started = time.perf_counter()
            result = original(*args, **kwargs)
            elapsed = time.perf_counter()-started
        if after:
            after(args, result, elapsed)
        return result

    @functools.wraps(original)
    def stream(*args, **kwargs):
        """Measure consumption of the wrapped iterator. / Đo quá trình đọc iterator được bọc."""
        with sample(label):
            yield from original(*args, **kwargs)

    setattr(module, name, stream if iterator else call)


def main():
    """Attach flow instrumentation and run the requested worker. / Gắn đo đạc rồi chạy worker được yêu cầu."""
    flow_metrics.collector = sample
    flow_metrics.event_reporter = emit
    flow_metrics.rate_reporter = lambda value: emit('typing_rate', value=value)
    if DEV:
        flow_metrics.reporter = lambda label, values: emit('detail', label=label, values={**flow_metrics.context(),**values})
    mode, *arguments = sys.argv[1:]
    if DEV:
        from app_server.evaluation import OcrScores, normalize, rank_scores, read_reference

        try:
            reference = read_reference()
        except (OSError, ValueError) as error:
            emit("detail", label="Bản chuẩn đánh giá", values={"Trạng thái":str(error)})
            reference = {"k":10,"ocr":{},"retrieval":{}}
    if mode == "index":
        from Luong1_Nap_Tai_Lieu import __main__ as cli, pipeline
        from Luong1_Nap_Tai_Lieu import special
        from Luong1_Nap_Tai_Lieu.vision import Vision
        extraction = threading.local()
        page_scores = {}
        if DEV:
            emit("assessment",label="Tốc độ OCR",values={"Trang chạy OCR":0,"Giây/trang OCR":None,"Trang/phút OCR":None})
            emit("assessment",label="Tốc độ embedding",values={"Đoạn embedding":0,"Đoạn embedding/giây":None})

        def mark_ocr():
            """Flag the current page as using OCR. / Đánh dấu trang hiện tại có dùng OCR."""
            extraction.used_ocr = True

        def measured_page(args, result, elapsed):
            """Report OCR throughput for a completed page. / Báo tốc độ OCR của trang đã xong."""
            if extraction.used_ocr:
                emit("throughput", work="ocr", units=1, seconds=elapsed)

        def committed(args, result, elapsed):
            """Report indexed page progress after a successful checkpoint. / Báo tiến độ trang đã lập chỉ mục sau checkpoint thành công."""
            db, version, page = args[:3]
            done = db.execute("SELECT count(*) FROM pages WHERE version=?", (version,)).fetchone()[0]
            emit("page", page=page, done=done)
            if not DEV:
                return
            row = db.execute("SELECT name,sha FROM versions WHERE id=?", (version,)).fetchone()
            pages = reference["ocr"].get(row["sha"], reference["ocr"].get(row["name"], {}))
            if version not in page_scores:
                page_scores[version] = OcrScores()
                if pages:
                    for previous, regions in db.execute("SELECT page,regions FROM page_reads WHERE version=? AND page<>?",
                                                       (version,page)):
                        if str(previous) in pages:
                            page_scores[version].add(pages[str(previous)],json.loads(regions))
            scores = page_scores[version]
            if str(page) in pages:
                scores.add(pages[str(page)], args[6] or [])
            values = scores.values()
            if not pages:
                values["Trạng thái"] = "Chưa có bản chuẩn cho tài liệu."
            elif str(page) not in pages:
                values["Trạng thái"] = f"Trang {page} chưa có bản chuẩn."
            emit("assessment", label="Độ đúng đọc tài liệu", values=values)

        def pages(doc, *args):
            """Publish the total page count before iteration. / Công bố tổng số trang trước khi duyệt."""
            emit("total", total=doc.page_count)
            return original_pages(doc,*args)

        original_pages = pipeline.pending_pages
        pipeline.pending_pages = pages
        for module, name, label in [
            (pipeline.Embedder, "__init__", "Nạp encoder"),
            (pipeline, "normalize", "Chuẩn hóa và chia đoạn"),
            (pipeline, "publish", "Kiểm tra chỉ mục và công bố")]:
            measured(module,name,label)
        measured(Vision,"extract","Phân tích trang", after=measured_page if DEV else None,
                 mark=(lambda: setattr(extraction,"used_ocr",False)) if DEV else None)
        for module, name, label in [
            (Vision,"tesseract","OCR · Tesseract"),(Vision,"correct_scan","Hiệu chỉnh OCR · ProtonX"),
            (Vision,"external","Đọc lại vùng khó"),(Vision,"read_layout","Phân tích bố cục và bảng"),
            (Vision,"read_choice","OCR · Bộ đọc đã chọn"),(Vision,"read_vl","OCR · PaddleOCR-VL"),
            (Vision,"local_special","OCR · Bộ đọc tổng hợp"),(special,"ordered","OCR · Thứ tự đọc"),
        ]:
            measured(module,name,label,mark=mark_ocr if DEV and name!="correct_scan" else None)
        def embedded(args, result, elapsed):
            """Report throughput for the encoded batch. / Báo tốc độ của lô đã mã hóa."""
            emit("throughput", work="embedding", units=len(args[1]), seconds=elapsed)

        measured(pipeline.Embedder,"encode","Tạo embedding",after=embedded if DEV else None)
        measured(pipeline,"checkpoint","Ghi checkpoint trang",after=committed)
        sys.argv = ["ingest", *arguments]
        return cli.main()

    sys.path.insert(0,str(ROOT / "Luong2_Truy_Van"))
    import evidence, kiem, kho, models_local
    if DEV:
        rankings = {}
        documents = set()
        retrieval_done = False
        cohort = sha256(json.dumps(reference["retrieval"],sort_keys=True).encode()).hexdigest()
        def record_ranking(query, sources, scope):
            """Keep per-query source rankings for evaluation. / Giữ xếp hạng nguồn từng truy vấn để đánh giá."""
            rankings[query] = sources
            documents.update(scope)

        flow_metrics.rank_reporter = record_ranking

        def retrieved(question, started, finished):
            """Score the completed retrieval against its reference set. / Chấm lượt truy xuất hoàn tất theo bộ tham chiếu."""
            nonlocal retrieval_done
            retrieval_done = True
            fused = Counter()
            for rank in rankings.values():
                for i, source in enumerate(dict.fromkeys(rank),1):
                    fused[source] += 1/(60+i)
            k = reference["k"]
            ranked = [source for source,_ in fused.most_common()]
            expected = reference["retrieval"].get(normalize(question), [])
            by_name = {}
            for doc in documents:
                by_name.setdefault(doc.replace("\\","/").rsplit("/",1)[-1].casefold(), []).append(doc)
            resolved = {}
            for label in expected:
                doc = label["doc"]
                matches = by_name.get(doc.replace("\\","/").rsplit("/",1)[-1].casefold(), [])
                if doc not in documents and len(matches) == 1:
                    doc = matches[0]
                key = doc, label["page"]
                resolved[key] = max(resolved.get(key, 0), label["grade"])
            scores = rank_scores(ranked, [dict(doc=doc,page=page,grade=grade)
                                          for (doc,page),grade in resolved.items()], k)
            if scores is not None:
                scores[f"Nguồn xếp hạng Top {k}"] = [f"{doc} · tr. {page}" for doc,page in ranked[:k]]
            emit("retrieval", started=started, finished=finished, k=k, cohort=cohort, scores=scores)

        flow_metrics.retrieval_reporter = retrieved
    for module,name,label in [
        (kho.Kho,"scope","Lọc tài liệu READY"),
        (models_local.Models,"vector","Mã hóa câu hỏi"),
        (kho.Kho,"search","Tra FTS, HNSW và hợp nhất"),
        (evidence,"gather","Xếp hạng và ghép bằng chứng"),
        (kiem,"verify","Đối chiếu trích dẫn")]:
        measured(module,name,label)
    measured(models_local.Models,"stream","Sinh câu trả lời",iterator=True)
    sys.argv = ["hoi.py", *arguments]
    # Only CLI answers enter chat; library logs use a separate channel. / Chỉ lời đáp do CLI phát được chuyển vào hội thoại, log thư viện ở kênh riêng.
    runpy.run_path(str(ROOT / "Luong2_Truy_Van/hoi.py"),run_name="__main__",
                   init_globals={"print":lambda value, **kw: emit("answer", text=value)})
    if DEV and not retrieval_done:
        k = reference["k"]
        emit("assessment",label="Độ đúng truy xuất",values={
            f"Recall@{k}":None,f"Precision@{k}":None,"nDCG@10":None,f"MRR@{k}":None,
            f"Tỷ lệ tìm đủ nguồn trong Top {k}":None,"p95 khi đang nạp (giây)":None,
            "Trạng thái":"Lượt này không chạy truy xuất nguồn."})
    return 0


if __name__ == "__main__":
    # Reserve a duplicated stdout descriptor for structured events, including native library logs. / Giữ bản sao descriptor stdout cho sự kiện có cấu trúc, kể cả log thư viện native.
    TELEMETRY = os.fdopen(os.dup(sys.stdout.fileno()), "w", encoding="utf-8", buffering=1)
    os.dup2(sys.stderr.fileno(),sys.stdout.fileno())
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1",
                      PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK="True", FLAGS_use_mkldnn="0")
    sampling_done = threading.Event()
    if DEV:
        def heartbeat():
            """Emit periodic samples until the worker finishes. / Gửi mẫu tài nguyên định kỳ đến khi worker kết thúc."""
            while not sampling_done.wait(.75):
                emit("sample")

        emit("sample")
        sampling_thread = threading.Thread(target=heartbeat, daemon=True)
        sampling_thread.start()
    try:
        sys.exit(main())
    finally:
        sampling_done.set()
        if DEV:
            sampling_thread.join()
        emit("finished")

