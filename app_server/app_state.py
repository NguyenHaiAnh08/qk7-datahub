"""Local RAG WebView2 workspace. / Không gian làm việc WebView2 cho hai luồng RAG cục bộ."""
import argparse
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from math import ceil
import os
import re
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import unquote, urlsplit
from uuid import uuid4

import psutil
from Luong1_Nap_Tai_Lieu.index import clean_deleted_files, connect, enqueue, queue_deleted_files
from Luong1_Nap_Tai_Lieu.pipeline import IMAGE_EXTENSIONS, open_document, worker_lock
from model_services.llama_embedding import embedding_revision
from model_services import llama_runtime
from app_server import turn_metrics
from dev_mode import stage_models as dev_models
from runtime_support.resource_paths import APP_ROOT as ROOT

LOCK = threading.RLock()
jobs = {}
writers = ThreadPoolExecutor(max_workers=1)  # Reconfigured before any document is queued. / Cấu hình lại trước khi xếp tài liệu vào hàng đợi.
document_slots = 1
cpu_pool_workers = 0
readers = ThreadPoolExecutor(max_workers=1)
gpu = None
stop = threading.Event()
children = set()
reset_confirmation = None
reset_generation = 0
PAUSE_STAGE = "Tạm dừng đọc"
active_ingest = {}
recent_ingest = deque(maxlen=256)
overlap_delays = deque(maxlen=256)

def configure_ingestion():
    """Configure document admission independently of the CPU pool / Tách điều phối tài liệu khỏi pool CPU."""
    global writers, document_slots
    from ingestion_services.ingestion_scheduler import document_capacity, document_executor
    document_slots = document_capacity(cfg)
    writers = document_executor(cfg)

def assessment(job, label, values):
    """Replace or append a diagnostic entry for this job. / Thêm hoặc thay thông tin chẩn đoán của tác vụ."""
    details = job.setdefault("details", [])
    entry = {"label":label,"values":values}
    for i, old in enumerate(details):
        if old["label"] == label:
            details[i] = entry
            return
    details.append(entry)

def record_retrieval(job, event):
    """Aggregate retrieval latency during ingestion. / Tổng hợp độ trễ truy xuất khi đang nạp tài liệu."""
    start, end = event["started"], event["finished"]
    duration = end-start
    overlaps = (any(t < end for t in active_ingest.values()) or
                any(a < end and b > start for a,b in recent_ingest))
    if overlaps:
        overlap_delays.append(duration)
    n = len(overlap_delays)
    assessment(job,"Độ trễ truy xuất",{"Giây truy xuất":duration,
        "Truy xuất khi đang nạp": "Có" if overlaps else "Không",
        "p95 khi đang nạp (giây)":sorted(overlap_delays)[ceil(.95*n)-1] if n else None,
        "Số mẫu p95":n})

def settings():
    """Read persisted local application preferences. / Đọc tùy chọn ứng dụng đã lưu cục bộ."""
    try:
        return json.loads((data_root / "settings.json").read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}

def selected_generator():
    """Resolve the selected generator or its default. / Xác định model sinh đã chọn hoặc mặc định."""
    return settings().get("llama_model", llama_runtime.DEFAULT_MODEL)

def write_settings(values):
    """Replace the settings file after writing the complete JSON. / Chỉ thay tệp cấu hình sau khi ghi đủ JSON."""
    path = data_root / "settings.json"
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(values, ensure_ascii=False), encoding="utf-8")
    temporary.replace(path)

def save_generator(name):
    """Validate and persist a local generator selection. / Kiểm tra và lưu lựa chọn model sinh cục bộ."""
    root = (config.parent / cfg["models"]).resolve()
    if not isinstance(name, str) or (name != llama_runtime.DEFAULT_MODEL and name not in llama_runtime.model_files(root)):
        raise ValueError("Chọn một model GGUF cục bộ.")
    with LOCK:
        write_settings({**settings(), "llama_model": name})
    return name

def pipeline_model_settings():
    """Build the settings view for pipeline model choices. / Tạo danh sách lựa chọn model theo công đoạn."""
    selected = settings().get("pipeline_models", {})
    with closing(connect(data_root)) as db:
        occupied = db.execute("SELECT 1 FROM versions WHERE status<>'DELETED' LIMIT 1").fetchone()
    return {"stages": dev_models.options(config, cfg, selected), "embedding_locked": bool(occupied)}


def save_pipeline_model(stage, value):
    """Validate and save the model selected for a pipeline stage. / Kiểm tra và lưu model của từng công đoạn."""
    if not isinstance(stage, str) or not isinstance(value, str):
        raise ValueError("Model hoặc công đoạn không hợp lệ.")
    with LOCK:
        values = settings()
        previous = values.get("pipeline_models", {})
        choices = dev_models.options(config, cfg, previous)
        if stage not in choices or not any(item["id"] == value for item in choices[stage]["options"]):
            raise ValueError("Model hoặc chế độ không khả dụng ở công đoạn này.")
        selected = {**previous, stage: value}
        old = dev_models.apply(cfg, previous)
        new = dev_models.apply(cfg, selected)
        if embedding_revision(old) != embedding_revision(new):
            with closing(connect(data_root)) as db:
                if db.execute("SELECT 1 FROM versions WHERE status<>'DELETED' LIMIT 1").fetchone():
                    raise ValueError("Kho đang có tài liệu. Chọn embedding khác khi dùng kho trống.")
        write_settings({**values, "pipeline_models": selected})
        return {"selected": value}


def gpu_sampler():
    """Refresh the device utilization reported on job metrics. / Cập nhật mức sử dụng thiết bị trong số đo tác vụ."""
    global gpu
    exe = shutil.which("nvidia-smi")
    while exe and not stop.is_set():
        with LOCK:
            measuring = any(j.get("dev") and j["status"] in {"running","pausing"} for j in jobs.values())
        if not measuring:
            gpu = None
            stop.wait(1)
            continue
        try:
            result = subprocess.check_output([exe,"--query-gpu=utilization.gpu","--format=csv,noheader,nounits"],
                       text=True,timeout=4,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
            gpu = max(float(v) for v in result.splitlines())
        except (OSError,ValueError,subprocess.SubprocessError):
            gpu = None
        stop.wait(1)


def new_job(key, label, dev=False):
    """Register a job with its initial state. / Đăng ký tác vụ với trạng thái ban đầu."""
    jobs[key] = dict(id=key,name=label,dev=dev,status="queued",stage="Đang chờ",rows={},runs={},text="",done=0,total=0,error="",_t0=time.perf_counter())
    return jobs[key]


def public_job(job, include_runs=False):
    """Project internal job state into an API response. / Chuyển trạng thái nội bộ thành phản hồi API."""
    result={key:value for key,value in job.items() if not key.startswith('_')
            and (include_runs or key not in ('runs','details'))}
    if job.get('id','').startswith('doc-'):
        # Expose real admission capacity, not the requested CPU count / Công suất thực tế.
        result['ingestion_capacity'] = dict(active=len(active_ingest), documents=document_slots, cpu_workers=cpu_pool_workers)
    result['activities']=[dict(item,stage=label) for label,item,_ in job.get('_live',{}).values()]
    if not include_runs:
        result['activities']=result['activities'][:24]
    return result


def peak(*values):
    """Find the largest available resource measurement. / Lấy số đo tài nguyên lớn nhất hiện có."""
    return max((value for value in values if value is not None), default=None)


def start_metric(job, label, invocation, started_at, sample=None):
    """Track a stage invocation independently of overlapping work. / Theo dõi riêng từng lượt công đoạn khi chạy chồng lấp."""
    runs = job.setdefault("runs", {}).setdefault(label, [])
    item = dict(number=len(runs)+1,status="running",started_at=started_at,
                seconds=0,cpu=None,ram=None,gpu=gpu,io=None,errors=0)
    runs.append(item)
    if invocation is not None:
        job.setdefault("_live", {})[invocation] = label, item, sample
    return item


def sample_metrics(job, sample):
    """Attribute resource samples to active invocations. / Gắn mẫu tài nguyên với các lượt đang chạy."""
    live = job.get("_live", {})
    for invocation, (label, item, baseline) in live.items():
        item["gpu"] = peak(item["gpu"],gpu)
        item["ram"] = peak(item["ram"],sample.get("ram"))
        if baseline is None:
            live[invocation] = label, item, sample
            continue
        if sample["sampled_at"] >= item["started_at"]:
            duration = sample["seconds"] - baseline["seconds"]
            if duration > 0:
                item["cpu"] = 100 * max(0,sample["cpu_seconds"]-baseline["cpu_seconds"])/duration
                item["io"] = max(0,sample["io"]-baseline["io"])


def record(job, event):
    """Apply a worker event to the corresponding job. / Áp dụng sự kiện worker vào đúng tác vụ."""
    kind = event["kind"]
    if "worker" in event:
        worker = dict(event["worker"])
        for key in ("seconds","cpu_seconds","io"):
            worker[key] += job.get("_prior_worker", {}).get(key, 0)
        job["worker"] = worker
        if "sampled_at" in worker:
            sample_metrics(job,worker)
    if kind == "stage":
        if job["status"] != "pausing":
            job["stage"] = event["label"]
        if "invocation" in event:
            item=start_metric(job,event['label'],event['invocation'],event['started_at'],job.get('worker'))
            item['context']=event.get('context',{})
            item['attempt_id']=job.get('attempt_id',1)
    elif kind == "metric":
        name = event["label"]
        active = job.get("_live", {}).pop(event.get("invocation"),None)
        item = active[1] if active else start_metric(job,name,None,None)
        item.update(status="done" if event["ok"] else "failed",seconds=event["seconds"],cpu=event["cpu"],
                    ram=peak(item["ram"],event["ram"]),gpu=peak(item["gpu"],gpu),
                    io=event["io"],errors=int(not event["ok"]))
        item['context']=event.get('context',item.get('context',{}))
        if not job.get('dev'):
            # Normal mode needs live activities but not an unbounded metrics history. / Chế độ thường giữ hoạt động trực tiếp, không tích lũy lịch sử số đo vô hạn.
            job.get('runs',{}).pop(name,None)
            return
        row = job["rows"].setdefault(name,dict(count=0,seconds=0,cpu=None,ram=None,io=None,gpu=None,errors=0))
        elapsed = event["seconds"]
        if item["cpu"] is not None:
            measured = row.get("cpu_duration",0)
            row["cpu"] = ((row["cpu"] or 0)*measured+item["cpu"]*elapsed)/max(measured+elapsed,1e-9)
            row["cpu_duration"] = measured+elapsed
        if item["io"] is not None:
            row["io"] = (row["io"] or 0)+item["io"]
        row.update(seconds=row["seconds"]+elapsed,count=row["count"]+1,ram=peak(row["ram"],item["ram"]),
                   errors=row["errors"]+item["errors"],gpu=peak(row["gpu"],item["gpu"]))
    elif kind == 'progress':
        from ingestion_services.ingestion_progress import apply_progress
        apply_progress(job,event)
    elif kind == 'outcome':
        job['_outcome']=event
    elif kind == "detail":
        if job.get('dev'):
            details=job.setdefault('details',[])
            details.append({'label':event['label'],'values':event['values']})
            if len(details)>2000: del details[:-2000]
    elif kind == "assessment":
        assessment(job,event["label"],event["values"])
    elif kind == "throughput":
        work = event["work"]
        units, seconds = job.setdefault("throughput",{}).get(work,(0,0.0))
        units += event["units"]
        seconds += event["seconds"]
        job["throughput"][work] = units,seconds
        if work == "ocr":
            assessment(job,"Tốc độ OCR",{"Trang chạy OCR":units,"Giây/trang OCR":seconds/units if units else None,
                "Trang/phút OCR":60*units/seconds if seconds else None})
        else:
            assessment(job,"Tốc độ embedding",{"Đoạn embedding":units,
                "Đoạn embedding/giây":units/seconds if seconds else None})
    elif kind == "retrieval":
        record_retrieval(job,event)
    elif kind == "typing_rate":
        job["typing_rate"] = event["value"]
    elif kind == "verified_preview":
        job.update(text=event["text"], _verified_preview=True)
    elif kind == "answer":
        if job.pop("_verified_preview", False): job["text"] = ""
        job["text"] += event["text"]+"\n"
    elif kind in {"page","total"}:
        job.update({k:v for k,v in event.items() if k!="kind"})


def finish_metrics(job, ok):
    """Finalize outstanding stage and pause measurements. / Chốt số đo công đoạn và tạm dừng còn mở."""
    pause_start = job.pop("_pause_start", None)
    for invocation, (label,item,_) in list(job.get("_live", {}).items()):
        elapsed = (time.perf_counter()-pause_start if invocation == "pause" and pause_start is not None
                   else max(0,time.time()-item["started_at"]))
        record(job,dict(kind="metric",label=label,invocation=invocation,seconds=elapsed,
                        cpu=item["cpu"],ram=item["ram"],io=item["io"],ok=ok and invocation=="pause"))


def run(key,mode,args,ticket=None):
    """Launch a flow worker and record its events and exit status. / Chạy worker và ghi sự kiện cùng mã thoát."""
    with LOCK:
        job = jobs.get(key)
        if not job or job["status"]!="queued" or (ticket is not None and ticket!=job.get("ticket")):
            return
        job.update(status="running",stage="Khởi tạo tiến trình",attempt_id=job.get("attempt_id",0)+1)
        job.pop("_outcome",None)
        job["_live"]={}
        for field in ("_partial_pages","_page_types","progress","batch_progress"):
            job.pop(field,None)
        job["percent"]=0
        if job["dev"]:
            job["_prior_worker"] = job.get("worker", {})
            job["worker"] = {**job["_prior_worker"],"sampled_at":time.time()}
        if mode == "index":
            job.setdefault("timeline", [{}])[-1]["running_at"] = time.time()
            active_ingest[key] = time.perf_counter()
    log = deque(maxlen=10)
    try:
        with subprocess.Popen([sys.executable,"-u","-m","ingestion_services.flow_worker",mode,*args],
               cwd=ROOT,env=dict(os.environ,PYTHONUTF8="1",RAG_DEV_MODE="1" if job["dev"] else "0",
                                 RAG_MODEL_OVERRIDES=json.dumps(job.get("pipeline_models", {}))),stdout=subprocess.PIPE,stderr=subprocess.PIPE,
               text=True,encoding="utf8",errors="replace",creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0)) as proc:
            with LOCK:
                children.add(proc)
                job["_proc"] = proc
                if stop.is_set() or job.get("_cancelled"):
                    proc.terminate()
            # Stdout is reserved for structured telemetry. Drain logs separately. / Stdout dành cho sự kiện có cấu trúc; đọc log ở luồng riêng.
            def drain_logs():
                """Consume worker diagnostics while the process runs. / Đọc chẩn đoán trong khi worker chạy."""
                for line in proc.stderr:
                    if line.strip(): log.append(line.strip())
            log_thread=threading.Thread(target=drain_logs,daemon=True)
            log_thread.start()
            try:
                for line in proc.stdout:
                    if line.startswith("@flow "):
                        with LOCK:
                            try: record(job,turn_metrics.observe(job,json.loads(line[6:])))
                            except (ValueError,KeyError,TypeError): log.append("Invalid telemetry frame")
                    elif line.strip():
                        log.append(line.strip())
                exit_code=proc.wait()
                log_thread.join(timeout=2)
                if exit_code not in (0,3) or (exit_code==3 and mode!='index'):
                    raise RuntimeError(job.get('_outcome',{}).get('error') or "\n".join(log)[-1700:] or "Tiến trình đã dừng")
            finally:
                with LOCK:
                    children.discard(proc)
                    job.pop("_proc", None)
        with LOCK:
            finish_metrics(job,True)
            if job.get("_cancelled"):
                job.update(status="cancelled",stage="Đã hủy")
            elif job["status"]=="pausing":
                job.update(status="paused",stage="Đã tạm dừng")
            elif mode=='index':
                # DB publication is authoritative, never infer READY from exit code alone. / Trạng thái công bố trong DB mới quyết định READY, không chỉ mã thoát.
                with closing(sqlite3.connect((data_root/'index.sqlite3').as_uri()+'?mode=ro',uri=True)) as db:
                    row=db.execute('SELECT status,error FROM versions WHERE id=?',(int(key[4:]),)).fetchone()
                    # Choices saved during this run still wait: run again to apply them. / Còn lựa chọn ghi nhận trong lượt này: chạy tiếp để áp dụng.
                    from Luong1_Nap_Tai_Lieu.review_queue import has_queued
                    # Pages finished by review during this run also need one more run. / Trang được duyệt xong trong lượt này cũng cần chạy thêm một lượt.
                    waiting=bool(row) and row[0]=='NEEDS_REVIEW' and (job.get('_rerun') or has_queued(db,int(key[4:])))
                state,error=row if row else ('FAILED','VERSION_NOT_FOUND')
                job["timeline"][-1].update(finished_at=time.time(), status=state)
                if waiting:
                    queue_read(job,int(key[4:]))
                elif state=='NEEDS_REVIEW':
                    job.update(status='needs_review',stage='Chờ xác minh nguồn',error=error or '')
                elif state=='READY':
                    job.update(status='ready',stage='Đã lập chỉ mục',error='',percent=100)
                elif state=='PAUSED':
                    job.update(status='paused',stage='Đã tạm dừng')
                else:
                    job.update(status='failed',stage='Chưa công bố chỉ mục',error=error or state)
            else:
                job.update(status='ready',stage='Đã trả lời')
    except Exception as exc:
        with LOCK:
            if job.pop("_verified_preview", False): job["text"] = ""
            finish_metrics(job,False)
            if job.get("_cancelled"):
                job.update(status="cancelled",stage="Đã hủy")
            elif job["status"]=="pausing":
                job.update(status="paused",stage="Đã tạm dừng")
            else:
                job.update(status="failed",stage="Xử lý thất bại",error=str(exc))
    finally:
        if mode == "index":
            with LOCK:
                recent_ingest.append((active_ingest.pop(key,time.perf_counter()),time.perf_counter()))


def cancel_chat(key, owner):
    """Stop a question that is waiting or being answered. / Dừng câu hỏi đang chờ hoặc đang được trả lời."""
    with LOCK:
        job = jobs.get(key)
        # Only the asker can cancel, and only questions (documents use pause). / Chỉ người hỏi được hủy, chỉ áp dụng cho câu hỏi.
        if not job or key.startswith("doc-") or job.get("_owner") != owner:
            return None
        if job["status"] in {"queued", "running"}:
            job["_cancelled"] = True
            if job["status"] == "queued":
                job.update(status="cancelled", stage="Đã hủy")
                turn_metrics.finish(job)
        proc = job.get("_proc")
        result = public_job(job)
    if proc is not None and proc.poll() is None:
        # Closing the worker drops its stream, so llama-server stops generating. / Đóng worker làm đứt luồng nên llama-server dừng sinh.
        proc.terminate()
    return result


def schedule(version,name,status,dev=False,*,image=False):
    """Schedule an ingestion version according to its current state. / Xếp lịch nạp theo trạng thái phiên bản hiện tại."""
    key = "doc-"+str(version)
    with LOCK:
        if key in jobs and jobs[key]["status"]!="failed":
            return key
        job = new_job(key,name,dev)
        if status=="READY":
            job.update(status="ready",stage="Đã lập chỉ mục")
        elif status=="NEEDS_REVIEW":
            job.update(status="needs_review",stage="Chờ xác minh nguồn")
        elif status=="PAUSED":
            job.update(status="paused",stage="Đã tạm dừng")
        else:
            queue_read(job,version,image=image)
    return key


def queue_read(job, version, *, image=False):
    """Submit an ingestion job with a fresh scheduling ticket. / Gửi tác vụ nạp với vé điều phối mới."""
    ticket = uuid4().hex
    job.setdefault("timeline", []).append(dict(queued_at=time.time()))
    job.update(status="queued",stage="Đang chờ",ticket=ticket,error="",_rerun=False,
               pipeline_models=settings().get("pipeline_models", {}))
    args=(run,job["id"],"index",["--config",str(config),"run","--version",str(version)],ticket)
    if hasattr(writers, "dispatch"):
        writers.dispatch(*args,image=image)
    else:
        writers.submit(*args)


def control_read(version, action, dev=False):
    """Apply an authorized pause or resume transition. / Áp dụng chuyển trạng thái tạm dừng hoặc tiếp tục đã được phép."""
    started, started_at = time.perf_counter(), time.time()
    key = "doc-" + version
    with LOCK:
        job = jobs.get(key)
        if not job:
            raise ValueError("Không tìm thấy tài liệu trong hàng chờ.")
        if action == "pause" and job["status"] in {"queued","running"}:
            source, target = ("QUEUED","RUNNING"), "PAUSED"
            ui_status = "paused" if job["status"]=="queued" else "pausing"
        elif action == "resume" and job["status"] in {"paused","failed"}:
            state = "PAUSED" if job["status"]=="paused" else "FAILED"
            source, target = (state,state), "QUEUED"
            ui_status = "queued"
        else:
            raise ValueError("Trạng thái tài liệu đã thay đổi. Hãy tải lại hàng chờ.")
        queued_pause = action == "pause" and ui_status == "paused" and (job["dev"] or dev)
        if queued_pause:
            process = psutil.Process()
            cpu_start, io_start = time.process_time(), process.io_counters()
        with closing(connect(data_root)) as db, db:
            changed = db.execute("""UPDATE versions SET status=? WHERE id=? AND status IN (?,?)
                AND 'noi-bo' IN (SELECT value FROM json_each(acl))""", (target,version,*source)).rowcount
        if not changed:
            raise ValueError("Tài liệu đã đổi trạng thái.")
        job["status"] = ui_status
        if action == "pause":
            job["stage"] = "Đã tạm dừng" if ui_status == "paused" else PAUSE_STAGE
            if queued_pause:
                elapsed = time.perf_counter()-started
                io = process.io_counters()
                start_metric(job,PAUSE_STAGE,"pause",started_at)
                record(job,dict(kind="metric",label=PAUSE_STAGE,invocation="pause",seconds=elapsed,ok=True,
                    cpu=100*(time.process_time()-cpu_start)/max(elapsed,1e-9),
                    ram=process.memory_info().rss/1048576,
                    io=(io.read_bytes+io.write_bytes-io_start.read_bytes-io_start.write_bytes)/1048576))
            elif ui_status == "pausing" and (job["dev"] or dev):
                job["_pause_start"] = started
                baseline = job.get("worker")
                start_metric(job,PAUSE_STAGE,"pause",started_at,baseline if baseline and "seconds" in baseline else None)
            job["dev"] = dev or job["dev"]
        if action=="resume":
            job["dev"] = dev or job["dev"]
            queue_read(job,version)
        return {"status":ui_status}


def control_all(action, dev=True):
    """Dev mode: pause every waiting/running document, or resume every paused one. / Dev mode: tạm dừng mọi tài liệu đang chờ/chạy, hoặc tiếp tục mọi tài liệu đã dừng."""
    wanted = {"pause": {"queued", "running"}, "resume": {"paused"}}[action]
    with LOCK:
        versions = [key[4:] for key, job in jobs.items() if key.startswith("doc-") and job["status"] in wanted]
    changed, skipped = 0, 0
    for version in versions:
        try:
            control_read(version, action, dev)
            changed += 1
        except ValueError:
            # The document moved on meanwhile (finished or deleted). / Tài liệu đã đổi trạng thái trong lúc đó.
            skipped += 1
    return {"changed": changed, "skipped": skipped}

