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
from model_services.model_status import inventory
from model_services import llama_runtime
from dev_mode import stage_models as dev_models
from app_server import feedback_store
from app_server import app_updates
from runtime_support.resource_paths import APP_ROOT as ROOT

from app_server import app_state as s
from app_server.app_documents import document_reads,duplicate_versions,delete_document,reset_databases,preview_source,approve_source
from app_server.app_documents import preview_claim_source
from app_server.app_access import LOCAL


class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):
        """Suppress the default request log. / Tắt log yêu cầu mặc định."""
        pass

    def send_data(self,status,data,kind,headers=()):
        """Send the response body with its MIME type and length. / Gửi nội dung phản hồi kèm MIME và độ dài."""
        self.send_response(status)
        self.send_header("Content-Type",kind)
        self.send_header("Content-Length",str(len(data)))
        self.send_header("Cache-Control","no-store")
        for name, value in headers:
            self.send_header(name,value)
        self.end_headers()
        try:
            self.wfile.write(data)
        except ConnectionError:
            # WebView may close while model metadata is loading. / WebView có thể đóng trong lúc chờ đọc thông tin model.
            pass

    def respond(self,obj,status=200):
        """Serialize an API response as JSON. / Mã hóa phản hồi API thành JSON."""
        self.send_data(status,json.dumps(obj,ensure_ascii=False).encode(),"application/json; charset=utf-8")

    def principal(self):
        """Authorize the local or explicitly enabled TLS read-only listener. / Kiểm tra quyền truy cập qua loopback hoặc TLS chỉ đọc đã bật."""
        lan = getattr(self.server, "lan_access", None)
        if lan is None:
            return LOCAL
        principal = lan.principal(self.headers.get("Authorization"))
        if principal is None:
            if not lan.admit(("login", self.client_address[0]), 20):
                self.respond({"error": "Quá nhiều lần xác thực."}, 429)
            else:
                self.send_data(401, b"Authentication required", "text/plain",
                               [("WWW-Authenticate", 'Basic realm="Local PDF RAG"')])
            return None
        if not lan.admit(("http", principal.name), 480):
            self.respond({"error": "Quá nhiều yêu cầu."}, 429)
            return None
        return principal

    def do_GET(self):
        """Serve assets, job status and authorized source previews. / Phục vụ tài nguyên, trạng thái tác vụ và trang nguồn có quyền đọc."""
        principal = self.principal()
        if principal is None:
            return
        remote = principal != LOCAL
        route=urlsplit(self.path).path
        if remote and route.startswith("/api/") and not route.startswith(
            ("/api/task/", "/api/evidence/", "/api/preview/")
        ):
            if route in {"/api/docs", "/api/duplicates", "/api/models"}:
                return self.respond([])
            if route == "/api/settings/generator":
                return self.respond({"connected": True, "models": [], "selected": "auto"})
            return self.respond({"error": "Chỉ có quyền hỏi đáp và đọc nguồn."}, 403)
        # The two header logos (they flip). / Hai logo ở header (lật qua lại).
        if route in ("/branding/logo_ban.svg", "/branding/logo-local.svg"):
            return self.send_data(200,(ROOT.parent/"branding"/route.rsplit("/",1)[1]).read_bytes(),"image/svg+xml")
        if route=="/api/update":
            return self.respond(app_updates.status())
        if route=="/api/models":
            return self.respond(inventory(s.config, s.selected_generator()))
        if route=="/api/dev/pipeline-models":
            if self.headers.get("X-RAG-Dev")!="1":
                return self.respond({"error":"Cần bật Dev mode."},403)
            return self.respond(s.pipeline_model_settings())
        if route in ("/api/dev/feedback", "/api/dev/feedback-export"):
            # Wrong-answer reports: a count, or the whole file for download. / Báo cáo trả lời sai: số lượng hoặc cả tệp để tải.
            if self.headers.get("X-RAG-Dev")!="1":
                return self.respond({"error":"Cần bật Dev mode."},403)
            if route == "/api/dev/feedback":
                return self.respond({"count": feedback_store.count(s.data_root)})
            name = "bao-cao-tra-loi-sai-" + time.strftime("%Y%m%d-%H%M%S") + ".jsonl"
            return self.send_data(200, feedback_store.export(s.data_root), "application/x-ndjson; charset=utf-8",
                                  [("Content-Disposition", f'attachment; filename="{name}"')])
        if route=="/api/settings/generator":
            root = (s.config.parent / s.cfg["models"]).resolve()
            external = bool(llama_runtime.external_host())
            models = sorted(llama_runtime.model_files(root))
            # Ready = llama-server present (or an external host); models are GGUF files in models\gguf.
            # Sẵn sàng = có llama-server (hoặc máy chủ ngoài); model là tệp GGUF trong models\gguf.
            connected = external or bool(llama_runtime.server_executable(root))
            return self.respond({"connected": connected,
                                 "models": [llama_runtime.DEFAULT_MODEL, *([] if external else models)] if external or models else [],
                                 "labels": {} if external else llama_runtime.model_labels(root),
                                 "selected": llama_runtime.DEFAULT_MODEL if external else s.selected_generator()})
        if route.startswith("/api/reads/") and route.rsplit("/",1)[1].isdigit():
            reads = document_reads(route.rsplit("/",1)[1])
            return self.respond(reads if reads else {"error":"Tài liệu chưa sẵn sàng"},200 if reads else 404)
        if route=="/api/duplicates":
            return self.respond(duplicate_versions())
        claim = re.fullmatch(r"/api/evidence/(\d+)/(\d+)", route)
        if claim:
            try:
                data = preview_claim_source(*claim.groups(), acl=principal.acl)
            except sqlite3.Error:
                data = None
            return self.respond(data or {"error": "Đoạn nguồn không còn khả dụng."}, 200 if data else 404)
        preview = re.fullmatch(r"/api/preview/(\d+)(?:/(\d+))?", route)
        if preview:
            version, page = preview.groups()
            try:
                data = preview_source(version, int(page) if page else None, acl=principal.acl, active_only=remote)
            except (OSError, RuntimeError, ValueError):
                data = None
            if data is None:
                return self.respond({"error":"Không mở được nguồn này."},404)
            return self.send_data(200,data,"image/png") if page else self.respond(data)
        if route=="/api/docs":
            with s.LOCK:
                from app_server.review_visibility import visible_jobs
                return self.respond([s.public_job(v) for v in visible_jobs(s.data_root,s.jobs)])
        if route.startswith("/api/task/"):
            with s.LOCK:
                job=s.jobs.get(route.rsplit("/",1)[1])
                if remote and job and job.get("_owner") != principal:
                    job = None
                return self.respond(s.public_job(job, include_runs=True) if job else {"error":"Không tìm thấy tác vụ"},200 if job else 404)
        assets={"/":("index.html","text/html; charset=utf-8"),"/ui.css":("ui.css","text/css"),
                "/ui.js":("ui.js","text/javascript; charset=utf-8"),
                "/ui-review.css":("ui-review.css","text/css"),
                "/ui-intake.js":("ui-intake.js","text/javascript; charset=utf-8"),
                "/ui-chat.js":("ui-chat.js","text/javascript; charset=utf-8"),
                "/ui-feedback.js":("ui-feedback.js","text/javascript; charset=utf-8"),
                "/ui-update.js":("ui-update.js","text/javascript; charset=utf-8"),
                "/ui-progress.js":("ui-progress.js","text/javascript; charset=utf-8"),
                "/ui-review.js":("ui-review.js","text/javascript; charset=utf-8"),
                "/ui-timeline.js":("ui-timeline.js","text/javascript; charset=utf-8"),
                # Dev mode scripts. / Script của Dev mode.
                "/dev/ui-dev-models.js":("dev/ui-dev-models.js","text/javascript; charset=utf-8"),
                "/dev/ui-dev-metrics.js":("dev/ui-dev-metrics.js","text/javascript; charset=utf-8")}
        if route in assets:
            file,mime=assets[route]
            content = (ROOT/"web"/file).read_bytes()
            if remote and route == "/":
                content = content.replace(b'<html lang="vi">', b'<html lang="vi" data-readonly>')
                content = content.replace("Máy cục bộ".encode(), "Chỉ đọc qua LAN".encode())
            return self.send_data(200,content,mime)
        self.send_error(404)

    def do_POST(self):
        """Validate the request and dispatch a chat or document action. / Kiểm tra yêu cầu rồi điều phối hỏi đáp hoặc thao tác tài liệu."""
        try:
            principal = self.principal()
            if principal is None:
                return
            remote = principal != LOCAL
            scheme = "https://" if remote else "http://"
            size=int(self.headers.get("Content-Length","0"))
            # Browser uploads and chat must originate from the authenticated page. / Tải tệp và hỏi đáp phải xuất phát từ trang đã xác thực.
            if self.headers.get("Origin") != scheme+self.headers.get("Host","") or self.headers.get("X-RAG")!="1":
                if remote and 0 < size <= 65536:
                    self.rfile.read(size)
                return self.respond({"error":"Yêu cầu không hợp lệ"},403)
            cancel = re.fullmatch(r"/api/task/([a-f0-9]{32})/cancel", self.path)
            if remote and self.path not in ("/api/chat", "/api/feedback") and not cancel:
                # Drain bounded bodies so Windows can deliver the TLS error before closing. / Đọc hết phần thân có giới hạn để Windows gửi lỗi TLS trước khi đóng.
                if 0 < size <= 65536:
                    self.rfile.read(size)
                return self.respond({"error": "Chỉ có quyền hỏi đáp và đọc nguồn."}, 403)
            if size<=0:
                raise ValueError("Dữ liệu trống")
            update = re.fullmatch(r"/api/update/(check|download|apply|open-page)", self.path)
            if update and size<=4096:
                self.rfile.read(size)
                try:
                    return self.respond(app_updates.act(update[1]))
                except ValueError as exc:
                    return self.respond({"error": str(exc)}, 409)
            if self.path=="/api/settings/generator" and size<=4096:
                name = json.loads(self.rfile.read(size))["model"]
                return self.respond({"selected": s.save_generator(name)})
            if self.path=="/api/dev/pipeline-models" and size<=4096:
                if self.headers.get("X-RAG-Dev")!="1":
                    return self.respond({"error":"Cần bật Dev mode."},403)
                request = json.loads(self.rfile.read(size))
                return self.respond(s.save_pipeline_model(request["stage"], request["value"]))
            if self.path=="/api/dev/reset" and size<=4096:
                request = json.loads(self.rfile.read(size))
                if self.headers.get("X-RAG-Dev")!="1":
                    return self.respond({"error":"Cần bật Dev mode."},403)
                return self.respond(reset_databases(request))
            remove = re.fullmatch(r"/api/documents/(\d+)/delete", self.path)
            if remove:
                self.rfile.read(size)
                return self.respond({"removed":delete_document(remove[1])})
            every = re.fullmatch(r"/api/documents/(pause|resume)-all", self.path)
            if every:
                self.rfile.read(size)
                if self.headers.get("X-RAG-Dev")!="1":
                    return self.respond({"error":"Cần bật Dev mode."},403)
                return self.respond(s.control_all(every[1]))
            control = re.fullmatch(r"/api/documents/(\d+)/(pause|resume)", self.path)
            if control:
                request = json.loads(self.rfile.read(size))
                return self.respond(s.control_read(*control.groups(), dev=request.get("dev") is True))
            approval=re.fullmatch(r'/api/documents/(\d+)/approve-source',self.path)
            if approval and size<=1024*1024:
                return self.respond(approve_source(approval[1],json.loads(self.rfile.read(size))))
            if self.path=="/api/upload":
                if size>int(s.cfg.get('max_upload_mb',250))*1024**2:
                    raise ValueError('Tệp vượt giới hạn tải lên.')
                dev = self.headers.get("X-RAG-Dev")=="1"
                generation = s.reset_generation
                name=Path(unquote(self.headers["X-Filename"])).name
                document = unquote(self.headers.get("X-Document", "")) or name
                if Path(name).suffix.lower() not in IMAGE_EXTENSIONS|{".pdf"}:
                    raise ValueError("Định dạng chưa được hỗ trợ")
                if dev:
                    start=time.perf_counter()
                    cpu=time.process_time()
                    io_start=psutil.Process().io_counters()
                with tempfile.TemporaryDirectory() as temp:
                    path=Path(temp)/name
                    with path.open("wb") as out:
                        remaining=size
                        while remaining:
                            block=self.rfile.read(min(1048576,remaining))
                            if not block:
                                raise ValueError("Tải tệp bị gián đoạn")
                            out.write(block)
                            remaining-=len(block)
                    with s.LOCK, closing(connect(s.data_root)) as db:
                        if generation!=s.reset_generation:
                            raise ValueError("Kho vừa được làm trống. Hãy chọn lại tài liệu cần nạp.")
                        effective = dev_models.apply(s.cfg, s.settings().get("pipeline_models", {}))
                        row=enqueue(db,s.data_root,path,document,["noi-bo"],dict(number=None,date=None,embedding=embedding_revision(effective)))
                        key=s.schedule(row["id"],name,row["status"],dev)
                if dev:
                    with s.LOCK:
                        seconds=time.perf_counter()-start
                        io_end=psutil.Process().io_counters()
                        if key in s.jobs:
                            s.record(s.jobs[key],dict(kind="metric",label="Tiếp nhận và xếp hàng",seconds=seconds,
                                 cpu=(time.process_time()-cpu)*100/seconds,ram=psutil.Process().memory_info().rss/1048576,
                                 io=(io_end.read_bytes+io_end.write_bytes-io_start.read_bytes-io_start.write_bytes)/1048576,ok=True))
                return self.respond({"id":key})
            if self.path=="/api/feedback" and size<=8192:
                # Report a finished answer of this user's own job. / Báo cáo câu trả lời đã xong thuộc tác vụ của chính người dùng.
                req=json.loads(self.rfile.read(size))
                with s.LOCK:
                    job=s.jobs.get(str(req.get("job","")))
                    if not job or (remote and job.get("_owner") != principal) or job["status"] != "ready":
                        return self.respond({"error":"Không còn câu trả lời này trong phiên."},404)
                    question, answer, model = job["name"], job["text"], job.get("generator")
                total = feedback_store.record(s.data_root, user=principal.name, job=job["id"], question=question,
                                              answer=answer, model=model, note=str(req.get("note","")))
                return self.respond({"saved": True, "count": total})
            if cancel and size<=256:
                self.rfile.read(size)
                job = s.cancel_chat(cancel.group(1), principal)
                if job is None:
                    return self.respond({"error":"Không còn câu hỏi này trong phiên."},404)
                return self.respond(job)
            if self.path=="/api/chat" and size<=65536:
                req=json.loads(self.rfile.read(size))
                question=req["question"].strip()
                if not question:
                    raise ValueError("Nhập câu hỏi trước khi gửi")
                session = str(req["session"])
                if remote and (not re.fullmatch(r"[a-f0-9-]{36}", session) or len(question) > 4000):
                    raise ValueError("INVALID_CHAT_REQUEST")
                key=uuid4().hex
                with s.LOCK:
                    pending = [job for job in s.jobs.values() if job.get("_owner")
                               and job["status"] in {"queued", "running"}]
                    if remote and (len(pending) >= 12 or any(job["_owner"] == principal for job in pending)
                                   or not self.server.lan_access.admit(("chat", principal.name), 12)):
                        return self.respond({"error":"Hàng đợi hỏi đáp đang bận."},429)
                    if remote:
                        finished = [old for old, job in s.jobs.items() if job.get("_owner") not in (None, LOCAL)
                                    and job["status"] in {"ready", "failed"}]
                        for old in finished[:-127]:
                            s.jobs.pop(old)
                    current = s.settings()
                    generator = llama_runtime.DEFAULT_MODEL if llama_runtime.external_host() else s.selected_generator()
                    job = s.new_job(key, question, not remote and req.get("dev") is True)
                    job["_owner"] = principal
                    job["pipeline_models"] = current.get("pipeline_models", {})
                    job["generator"] = generator
                grants = [arg for label in principal.acl for arg in ("--acl", label)]
                s.readers.submit(s.run,key,"query",["--config",str(s.config),*grants,"--user",principal.name,
                               "--session",session,"--model",generator,"--",question])
                return self.respond({"id":key})
            self.send_error(404)
        except (ValueError,KeyError,OSError,RuntimeError,sqlite3.Error) as exc:
            self.respond({"error":str(exc)},400)

