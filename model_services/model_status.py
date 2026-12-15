"""Check resources against both pipeline configurations. / Kiểm tra tài nguyên đúng với cấu hình của hai luồng."""
from pathlib import Path
import shutil
import socket
from importlib.util import find_spec


def inventory(path, generator="auto"):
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
    for key,label in [("oxr","OXR")]:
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

            folder = root/'OXR-1.0'
            files_present = (folder/'model.safetensors').is_file() and (folder/'config.json').is_file()
            configured = 'Đã cấu hình checkpoint offline · nạp khi cần' if files_present else 'Thiếu checkpoint cục bộ'
            ready, detail = model_health.get(key,(False,configured))
        if installed:
            items.append(dict(name=label,ready=ready,detail=detail))
    from model_services import llama_runtime
    from model_services.llama_embedding import GGUF_FILES, model_file

    server = llama_runtime.server_executable(root)
    items.append(dict(name="llama.cpp",ready=bool(server),
                      detail="Có llama-server cục bộ" if server else "Thiếu tools\\llama.cpp\\llama-server.exe"))
    name = cfg.get("gguf_embedding")
    if name:
        ready = bool(model_file(root, name) and server)
        items.append(dict(name=name+" · GGUF",ready=ready,detail="Embedding chạy bằng llama.cpp" if ready
                          else "Thiếu " + GGUF_FILES.get(name, name)))
    else:
        files("Qwen3 Embedding",root/cfg["embedding"],["model.safetensors","tokenizer.json"],"sentence_transformers")
    if (root/"bge-reranker-v2-m3-int8"/"model.onnx").is_file():
        files("BGE Reranker · ONNX int8",root/"bge-reranker-v2-m3-int8",["model.onnx","tokenizer.json"],"onnxruntime")
    else:
        files("BGE Reranker",root/"bge-reranker-v2-m3",["model.safetensors","config.json"],"sentence_transformers")
    labels = llama_runtime.model_labels(root)
    for name in sorted(llama_runtime.model_files(root), key=str.casefold):
        items.append(dict(name=labels.get(name, name),ready=bool(server),detail="Model GGUF trả lời và rà ngữ pháp"))
    for name in ("Qwen3.5-9B","Qwen3.8-27B"):
        ok = (root/name/"config.json").is_file() and any((root/name).glob("*.safetensors"))
        if ok:
            items.append(dict(name=name,ready=True,detail="Checkpoint GX10 cục bộ"))
    return items

