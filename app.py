"""Local RAG workspace / Không gian làm việc RAG cục bộ."""
import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import sys
import threading
from Luong1_Nap_Tai_Lieu.index import clean_deleted_files, connect
from runtime_support.resource_paths import APP_ROOT as ROOT

# Installed copy: library caches live inside the install folder, so uninstall removes them.
# Bản cài đặt: cache của thư viện nằm trong thư mục cài, gỡ cài đặt sẽ xóa hết.
if (ROOT / "runtime" / "python.exe").is_file():
    for _name, _folder in (("HF_HOME", "huggingface"), ("TORCH_HOME", "torch"), ("PADDLE_PDX_CACHE_HOME", "paddlex"),
                           ("MODELSCOPE_CACHE", "modelscope"), ("XDG_CACHE_HOME", "xdg")):
        os.environ.setdefault(_name, str(ROOT.parent / "cache" / _folder))

from app_server import app_state as s
from app_server.app_http import Handler
from app_server.app_access import create_server
from runtime_support.http_lifecycle import serving

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--browser",action="store_true",help="Phục vụ HTTP để mở bằng trình duyệt")
    p.add_argument("--port",type=int,default=0)
    p.add_argument("--config",type=Path,default=ROOT/"Luong1_Nap_Tai_Lieu/config.json")
    p.add_argument("--lan-host", help="Private IPv4 address for authenticated read-only HTTPS")
    p.add_argument("--lan-users", type=Path, help="JSON with hashed reader tokens and ACLs")
    p.add_argument("--lan-cert", type=Path, help="PEM certificate for LAN HTTPS")
    p.add_argument("--lan-key", type=Path, help="PEM private key for LAN HTTPS")
    args=p.parse_args()
    s.config=args.config.resolve()
    s.cfg=json.loads(s.config.read_text(encoding="utf8"))
    s.data_root=(s.config.parent/s.cfg["data"]).resolve()
    from runtime_support.device_tier import ensure as ensure_device
    ensure_device(s)  # Device tier before any hardware() call / Nhận diện mức máy trước mọi lời gọi hardware().
    s.writers.shutdown(wait=True)
    s.configure_ingestion()
    with create_server(args, Handler) as server:
        from model_services.model_runtime import start as start_models

        model_root = (s.config.parent/s.cfg["models"]).resolve()
        model_config = dict(s.cfg)
        tess = Path(s.cfg["tesseract"])
        if tess.parent != Path("."):
            model_config["tesseract"] = str((s.config.parent/tess).resolve())
        os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1",
                          PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK="True", FLAGS_use_mkldnn="0")
        from storage.database_writer import start as start_writer
        writer_listener = start_writer(s.data_root)
        model_listener = start_models(model_config, model_root, s.data_root)
        from ingestion_services.global_extraction import start as start_cpu_pool
        cpu_pool = start_cpu_pool(s.data_root, model_config)
        s.cpu_pool_workers = cpu_pool.workers
        print(f"Ingestion: {s.document_slots} document slots; {cpu_pool.workers} global CPU workers",
              file=sys.stderr, flush=True)
        # llama-server processes start on first use and unload their weights when idle. / Các llama-server khởi động khi dùng lần đầu và tự nhả trọng số khi rảnh.
        threading.Thread(target=s.gpu_sampler,daemon=True).start()
        with closing(connect(s.data_root)) as db:
            clean_deleted_files(db, s.data_root, legacy=True)
            for row in db.execute("""SELECT id,name,status,error,
                    (SELECT count(*) FROM pages WHERE version=versions.id) AS done
                    FROM versions WHERE status<>'DELETED' ORDER BY id""").fetchall():
                if row["status"] in ("FAILED","NEEDS_REVIEW"):
                    s.new_job("doc-"+str(row["id"]),row["name"]).update(status="needs_review" if row["status"]=="NEEDS_REVIEW" else "failed",stage="Chờ xác minh nguồn" if row["status"]=="NEEDS_REVIEW" else "Xử lý thất bại",error=row["error"] or "",done=row["done"])
                else:
                    with s.LOCK:
                        key = s.schedule(row["id"],row["name"],row["status"])
                        s.jobs[key]["done"] = row["done"]
        host = args.lan_host or "127.0.0.1"
        scheme = "https" if args.lan_host else "http"
        url=f"{scheme}://{host}:{server.server_port}/"
        print(url,flush=True)
        from app_server import app_updates
        app_updates.server = server
        try:
            if args.browser:
                server.serve_forever()
            else:
                import webview
                webview.settings['ALLOW_DOWNLOADS'] = True
                with serving(server):
                    app_updates.window = webview.create_window("Trợ lý Tri Thức Số",url,width=1320,height=850,min_size=(720,540),text_select=True)
                    icon = ROOT.parent / "branding" / "logo_ban.ico"
                    webview.start(gui="edgechromium", icon=str(icon) if icon.is_file() else None)
        finally:
            s.stop.set()
            with s.LOCK:
                for child in s.children:
                    if child.poll() is None:
                        child.terminate()
            for pool in (s.writers,s.readers):
                pool.shutdown(wait=True,cancel_futures=True)
            cpu_pool.close()
            model_listener.close()
            model_listener.close_generator()
            model_listener.resource_sampler.close()
            writer_listener.close()
            # Last step: hand a verified update to the detached applier. / Bước cuối: giao gói cập nhật đã kiểm cho bộ áp tách rời.
            app_updates.finish()

