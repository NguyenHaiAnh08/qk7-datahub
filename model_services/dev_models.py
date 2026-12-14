"""Stage model choices and worker configuration. / Lựa chọn model theo công đoạn và cấu hình dùng trong worker."""
import json
import os
from importlib.util import find_spec
from pathlib import Path
import shutil

from model_services.ollama_metadata import model_details, tags


STAGES = {
    "scan": "OCR tài liệu scan",
    "correction": "Hiệu chỉnh chữ OCR",
    "layout": "Phân tích bố cục",
    "tables": "Khôi phục cấu trúc bảng",
    "weak": "Đọc lại vùng ảnh khó",
    "order": "Đọc lại thứ tự nhiều cột",
    "formula": "Đọc lại bảng và công thức",
    "embedding": "Embedding nạp và truy vấn",
    "rank": "Xếp hạng lại nguồn",
}


def ollama_catalog(installed=None):
    """List models exposed by the local Ollama service. / Liệt kê model do dịch vụ Ollama cục bộ cung cấp."""
    if installed is None:
        try:
            installed = tags()
        except (OSError, ValueError, KeyError):
            installed = set()
    catalog = {}
    for name in sorted(installed):
        try:
            detail = model_details(name)
        except (OSError, ValueError):
            continue
        if not (detail.get("remote_host") or detail.get("remote_model")):
            catalog[name] = set(detail.get("capabilities") or ("completion",))
    return catalog


def local_models(path, cfg):
    """Discover locally available pipeline model choices. / Tìm model xử lý hiện có trên máy."""
    root = (path.parent / cfg["models"]).resolve()
    exe = Path(cfg["tesseract"])
    if exe.parent != Path("."):
        exe = path.parent / exe
    languages = [lang for lang in ("vie", "eng") if shutil.which(str(exe))
                 and (root / cfg["tessdata"] / (lang+".traineddata")).is_file()]
    artifacts = root / cfg.get("docling_artifacts", "docling")
    return {
        "tesseract": languages,
        "ppocr": all((root / name / "inference.pdiparams").is_file() for name in
                    ("paddleocr_detection", "paddleocr_recognition")),
        "vl": (root / cfg["vl_rec"] / "model.safetensors").is_file(),
        "vl-layout": (root / cfg["vl_rec"] / "model.safetensors").is_file()
                     and (root / cfg["vl_layout"] / "inference.pdiparams").is_file(),
        "protonx": (root / cfg.get("protonx_model", "protonx-tc-v1.4") / "model.safetensors").is_file(),
        "heron": (artifacts / "docling-project--docling-layout-heron/model.safetensors").is_file(),
        "heron-onnx": (artifacts / "docling-project--docling-layout-heron-onnx/model.onnx").is_file(),
        "FAST": any(artifacts.glob("**/tableformer/fast/*.safetensors")),
        "ACCURATE": any(artifacts.glob("**/tableformer/accurate/*.safetensors")),
        "ovis": (root / "OvisOCR2/model.safetensors").is_file(),
        "oxr": (root / "OXR-1.0/model.safetensors").is_file(),
        "embedding": (root / cfg["embedding"] / "model.safetensors").is_file(),
        "rank": (root / "bge-reranker-v2-m3/model.safetensors").is_file(),
    }


def options(path, cfg, selected):
    """Build selectable models for each pipeline stage. / Tạo lựa chọn model cho từng công đoạn."""
    local = local_models(path, cfg)
    catalog = ollama_catalog()
    runtimes = {name: find_spec(package) is not None for name, package in {
        "paddle": "paddleocr", "docling": "docling", "onnx": "onnxruntime",
        "transformers": "transformers", "sentence": "sentence_transformers",
    }.items()}
    def installed(entries):
        """Check local availability for a model option. / Kiểm tra model tùy chọn có sẵn trên máy."""
        return [(key, label) for key, label, ready in entries if ready]

    languages = local["tesseract"]
    readers = installed([
        ("vie+eng", "Tesseract · Việt + Anh", len(languages)==2),
        ("vie", "Tesseract · Việt", "vie" in languages), ("eng", "Tesseract · Anh", "eng" in languages),
        ("ppocr", "PP-OCRv6 medium", local["ppocr"] and runtimes["paddle"]),
        ("vl", cfg["vl_rec"], local["vl"] and runtimes["paddle"]),
        ("ovis", "OvisOCR2 · toàn vùng", local["ovis"] and runtimes["transformers"]),
        ("oxr", "OXR · toàn vùng", local["oxr"] and runtimes["transformers"]),
    ])
    vision = [("ollama:"+name, name+" · Ollama · toàn vùng") for name, caps in catalog.items()
              if {"completion", "vision"} <= caps]
    completion = [("ollama:"+name, name+" · Ollama") for name, caps in catalog.items() if "completion" in caps]
    document_readers = [item for item in readers if item[0] in ("vl", "ovis", "oxr")] + vision
    table_modes = installed([(mode, "TableFormer "+mode.title(), local[mode] and runtimes["docling"])
                             for mode in ("FAST", "ACCURATE")])
    embeddings = installed([("local", cfg["embedding"]+" · cục bộ", local["embedding"] and runtimes["sentence"])])
    embeddings += [("ollama:"+name, name+" · Ollama") for name,caps in catalog.items() if "embedding" in caps]
    stages = {}

    def choices(stage, automatic, entries):
        """Build labeled options for a pipeline stage. / Tạo danh sách model có nhãn theo công đoạn."""
        value = selected.get(stage, "auto")
        if value == "local":
            value = {"weak":"vl", "order":"ovis", "formula":"oxr"}.get(stage, value)
        stages[stage] = {"label": STAGES[stage], "selected": value,
                         "options": [{"id": key, "label": label} for key, label in
                                     [("auto", automatic), *entries]]}

    choices("scan", "Theo cấu hình · Tesseract Việt + Anh", readers + vision)
    choices("correction", "Theo cấu hình · ProtonX",
            installed([("local", cfg.get("protonx_model", "protonx-tc-v1.4"),
                        local["protonx"] and runtimes["transformers"])]) + completion + [("off", "Giữ chữ OCR")])
    choices("layout", "Theo cấu hình · Docling / runner", installed([
        ("local", "Docling Heron", local["heron"] and runtimes["docling"]),
        ("heron-onnx", "Docling Heron ONNX", local["heron-onnx"] and runtimes["docling"] and runtimes["onnx"]),
        ("vl-layout", "PP-DocLayoutV3 + PaddleOCR-VL", local["vl-layout"] and runtimes["paddle"]),
    ]) + [("off", "Bỏ qua phân tích bố cục")])
    choices("tables", "Theo cấu hình · TableFormer Fast", table_modes + document_readers + [("off", "Bỏ qua nhận dạng cấu trúc bảng")])
    choices("weak", "Theo cấu hình · PaddleOCR-VL / runner",
            readers + vision + [("off", "Bỏ qua đọc vùng khó")])
    choices("order", "Theo cấu hình · OvisOCR2 / runner",
            document_readers + [("off", "Giữ thứ tự từ bộ đọc bố cục")])
    choices("formula", "Theo cấu hình · OXR / runner",
            document_readers + [("off", "Giữ kết quả bảng và công thức ban đầu")])
    choices("embedding", "Theo cấu hình · "+(cfg.get("ollama_embedding") or cfg["embedding"]), embeddings)
    choices("rank", "Theo cấu hình · BGE reranker",
            installed([("local", "BGE-reranker-v2-m3", local["rank"] and runtimes["sentence"])])
            + [("off", "Giữ thứ hạng truy xuất")])
    return stages


def apply(base, selected):
    """Apply validated stage selections to a copy of the configuration. / Áp dụng lựa chọn đã kiểm tra vào bản sao cấu hình."""
    config = dict(base, runners=dict(base.get("runners", {})))
    embedding = selected.get("embedding", "auto")
    if embedding == "local":
        config.pop("ollama_embedding", None)
    elif embedding.startswith("ollama:"):
        config["ollama_embedding"] = embedding.removeprefix("ollama:")
    for stage, engine in (("layout", "docling"), ("weak", "paddle_vl"),
                          ("order", "ovis"), ("formula", "oxr")):
        decision = selected.get(stage)
        if decision not in (None, "auto"):
            config["runners"].pop(engine, None)
        if engine in ("ovis", "oxr") and decision not in (None, "auto"):
            config.pop(engine+"_port", None)
            config[engine+"_local"] = decision == "local"
    if selected.get("tables") in ("FAST", "ACCURATE", "off"):
        config["runners"].pop("docling", None)
    config["dev_models"] = selected
    return config


def load(path):
    """Load pipeline configuration and resolve model overrides. / Đọc cấu hình xử lý và ghi đè model."""
    base = json.loads(path.read_text(encoding="utf-8"))
    snapshot = os.getenv("RAG_MODEL_OVERRIDES")
    if snapshot is None:
        try:
            settings = (path.parent / base["data"] / "settings.json").read_text(encoding="utf-8")
            selected = json.loads(settings).get("pipeline_models", {})
        except FileNotFoundError:
            selected = {}
    else:
        selected = json.loads(snapshot)
    return apply(base, selected)
