"""Check resources against both pipeline configurations. / Kiểm tra tài nguyên đúng với cấu hình của hai luồng."""
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import time
import urllib.request
from importlib.util import find_spec
from runtime_support.resource_paths import TOOLS_DIR
from runtime_support.rag_policy import budget, ollama_host
from model_services.ollama_metadata import LocalRedirect, HTTP, ollama_url, tags, model_details, supports_chat


DEFAULT_OLLAMA_MODEL = "qwen3.5:4b"


def start_ollama(models):
    """Start the bundled local service when needed. / Khởi động dịch vụ cục bộ đóng gói khi cần."""
    try:
        tags()
    except (OSError,ValueError,KeyError):
        pass
    else:
        return None
    exe = TOOLS_DIR / "ollama/ollama.exe"
    if not exe.exists():
        return None
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        host = f"http://127.0.0.1:{sock.getsockname()[1]}"
    env = dict(os.environ, OLLAMA_HOST=host, OLLAMA_MODELS=str(models/"ollama"), OLLAMA_NO_CLOUD="1")
    proc = subprocess.Popen([exe,"serve"],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,
                            creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
    os.environ["OLLAMA_HOST"] = host
    for _ in range(40):
        try:
            tags()
            break
        except OSError:
            if proc.poll() is not None:
                break
            time.sleep(.25)
    return proc


def warm_ollama(config, generator=DEFAULT_OLLAMA_MODEL):
    """Request preloading of the selected local model. / Yêu cầu nạp sẵn model cục bộ đã chọn."""
    from httpx import TimeoutException
    from ollama import ResponseError
    from model_services.ollama_local import client, embed, keep_alive

    try:
        ready = tags()
    except (OSError, RuntimeError, ValueError) as exc:
        print(f"Không lấy được danh sách model Ollama: {exc}", flush=True)
        return
    if generator in ready:
        try:
            client().generate(model=generator, prompt="", keep_alive=keep_alive(),
                              options=budget().options())
        except (OSError, RuntimeError, ValueError, TimeoutException, ResponseError) as exc:
            print(f"Không nạp sẵn được model sinh {generator}: {exc}", flush=True)
    model = config.get("ollama_embedding")
    if model and model in ready:
        try:
            embed(model, ["Khởi động bộ mã hóa"])
        except (OSError, RuntimeError, ValueError, TimeoutException, ResponseError) as exc:
            print(f"Không nạp sẵn được encoder {model}: {exc}", flush=True)


def inventory(path, generator=DEFAULT_OLLAMA_MODEL):
    """Report availability of configured runtimes and models. / Báo tình trạng sẵn sàng của runtime và model đã cấu hình."""
    from model_services.dev_models import load, local_models

    cfg = load(path)
    root = (path.parent/cfg["models"]).resolve()
    items = []

    def files(label, folder, names, package=None):
        """Check for the expected files in a model directory. / Kiểm tra các tệp cần có trong thư mục model."""
        missing = [str(n) for n in names if not (folder/n).is_file()]
        if missing or (not names and package and not find_spec(package)):
            return
        if package and not find_spec(package):
            missing.append(package)
        items.append(dict(name=label,ready=not missing,detail="Có runtime và tệp cục bộ" if not missing
                          else "Thiếu " + ", ".join(missing)))

    files("PyMuPDF",root,[],"pymupdf")
    local = local_models(path,cfg)
    if local["tesseract"]:
        items.append(dict(name="Tesseract",ready=True,detail="Ngôn ngữ: "+", ".join(local["tesseract"])))
    files("ProtonX Text Correction v1.4", root/cfg.get("protonx_model","protonx-tc-v1.4"),
          ["config.json", "model.safetensors", "tokenizer.json"], "transformers")
    doc = root/cfg["docling_artifacts"]
    files("Docling Heron",doc,["docling-project--docling-layout-heron/model.safetensors"],"docling")
    files("Docling Heron ONNX",doc,["docling-project--docling-layout-heron-onnx/model.onnx"],"onnxruntime")
    files("TableFormer",doc,["docling-project--docling-models/model_artifacts/tableformer/fast/tableformer_fast.safetensors"],"docling")
    files("TableFormer Accurate",doc,["docling-project--docling-models/model_artifacts/tableformer/accurate/tableformer_accurate.safetensors"],"docling")
    files("PaddleOCR-VL",root,[Path(cfg["vl_rec"])/"model.safetensors"],"paddleocr")
    files("PP-DocLayoutV3",root,[Path(cfg["vl_layout"])/"inference.pdiparams"],"paddleocr")
    files("PP-OCRv6 medium",root,[Path(name)/"inference.pdiparams" for name in
                                 ("paddleocr_detection","paddleocr_recognition")],"paddleocr")
    for key,label in [("ovis","OvisOCR2"),("oxr","OXR")]:
        cmd = cfg.get("runners",{}).get(key)
        installed = local[key] or bool(cmd and shutil.which(cmd[0]))
        ready = bool(cmd and shutil.which(cmd[0]))
        detail = "Có runner đã cấu hình" if ready else "Chưa có runner hoặc dịch vụ khả dụng"
        if not cmd and cfg.get(key+"_port"):
            try:
                with socket.create_connection(("127.0.0.1",int(cfg[key+"_port"])),timeout=1):
                    ready = key!="oxr" or bool(shutil.which("somark"))
                    installed = installed or ready
                    detail = "Cổng dịch vụ phản hồi" if ready else "Thiếu CLI somark"
            except OSError:
                pass
        if not ready and local[key]:
            from model_services.model_client import model_health

            folder = root/('OvisOCR2' if key=='ovis' else 'OXR-1.0')
            files_present = (folder/'model.safetensors').is_file() and (folder/'config.json').is_file()
            configured = 'Đã cấu hình checkpoint offline · nạp khi cần' if files_present else 'Thiếu checkpoint cục bộ'
            ready, detail = model_health.get(key,(False,configured))
        if installed:
            items.append(dict(name=label,ready=ready,detail=detail))
    files("Qwen3 Embedding",root/cfg["embedding"],["model.safetensors","tokenizer.json"],"sentence_transformers")
    files("BGE Reranker",root/"bge-reranker-v2-m3",["model.safetensors","config.json"],"sentence_transformers")
    try:
        available = tags()
    except (ValueError,KeyError,OSError):
        available = set()
    for tag in sorted(available,key=str.casefold):
        items.append(dict(name=tag,ready=True,detail="Model đã cài trong Ollama"))
    for name in ("Qwen3.5-9B","Qwen3.8-27B"):
        ok = (root/name/"config.json").is_file() and any((root/name).glob("*.safetensors"))
        if ok:
            items.append(dict(name=name,ready=True,detail="Checkpoint GX10 cục bộ"))
    return items

