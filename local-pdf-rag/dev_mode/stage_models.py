"""Stage model choices and worker configuration. / Lựa chọn model theo công đoạn và cấu hình dùng trong worker."""
import json
import os
from importlib.util import find_spec
from pathlib import Path
import shutil

from model_services.llama_embedding import GGUF_FILES, model_file
from model_services.llama_runtime import VERIFIER_MODEL, model_path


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
    "verify": "Tự xác minh nguồn bằng LLM (thử nghiệm)",
    "intent": "LLM đọc câu hỏi trước khi truy xuất (thử nghiệm)",
}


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
        "oxr": (root / "OXR-1.0/model.safetensors").is_file(),
        "embedding": (root / cfg["embedding"] / "model.safetensors").is_file(),
        "gguf-embedding": [name for name in GGUF_FILES if model_file(root, name)],
        "rank": (root / "bge-reranker-v2-m3/model.safetensors").is_file(),
        "rank-int8": (root / "bge-reranker-v2-m3-int8/model.onnx").is_file(),
        "llm": model_path(root, VERIFIER_MODEL) is not None,
    }


def options(path, cfg, selected):
    """Build selectable models for each pipeline stage. / Tạo lựa chọn model cho từng công đoạn."""
    local = local_models(path, cfg)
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
        ("ppocr", "PP-OCRv6_medium · det + rec", local["ppocr"] and runtimes["paddle"]),
        ("vl", cfg["vl_rec"], local["vl"] and runtimes["paddle"]),
        ("oxr", "OXR-1.0 · toàn vùng", local["oxr"] and runtimes["transformers"]),
    ])
    document_readers = [item for item in readers if item[0] in ("vl", "oxr")]
    table_modes = installed([(mode, "TableFormer · "+mode.lower(), local[mode] and runtimes["docling"])
                             for mode in ("FAST", "ACCURATE")])
    embeddings = installed([("local", cfg["embedding"]+" · cục bộ", local["embedding"] and runtimes["sentence"])])
    # GGUF encoders run on the bundled llama-server. / Encoder GGUF chạy trên llama-server đóng gói.
    embeddings += [("gguf:"+name, name+" · GGUF · llama.cpp") for name in local["gguf-embedding"]]
    stages = {}

    def choices(stage, automatic, entries):
        """Build labeled options for a pipeline stage. / Tạo danh sách model có nhãn theo công đoạn."""
        value = selected.get(stage, "auto")
        if value == "local":
            value = {"weak":"vl", "order":"auto", "formula":"oxr"}.get(stage, value)
        stages[stage] = {"label": STAGES[stage], "selected": value,
                         "options": [{"id": key, "label": label} for key, label in
                                     [("auto", automatic), *entries]]}

    protonx = cfg.get("protonx_model", "protonx-tc-v1.4")
    choices("scan", "Mặc định · Tesseract · Việt", readers)
    choices("correction", "Mặc định · "+protonx,
            installed([("local", protonx,
                        local["protonx"] and runtimes["transformers"])]) + [("off", "Giữ chữ OCR")])
    choices("layout", "Mặc định · docling-layout-heron / runner", installed([
        ("local", "docling-layout-heron", local["heron"] and runtimes["docling"]),
        ("heron-onnx", "docling-layout-heron-onnx", local["heron-onnx"] and runtimes["docling"] and runtimes["onnx"]),
        ("vl-layout", cfg["vl_layout"]+" + "+cfg["vl_rec"], local["vl-layout"] and runtimes["paddle"]),
    ]) + [("off", "Bỏ qua phân tích bố cục")])
    choices("tables", "Mặc định · TableFormer · fast", table_modes + document_readers + [("off", "Bỏ qua nhận dạng cấu trúc bảng")])
    choices("weak", "Mặc định · "+cfg["vl_rec"]+" / runner",
            readers + [("off", "Bỏ qua đọc vùng khó")])
    choices("order", "Mặc định · thứ tự từ docling-layout-heron",
            document_readers + [("off", "Giữ thứ tự từ bộ đọc bố cục")])
    choices("formula", "Mặc định · OXR-1.0 / runner",
            document_readers + [("off", "Giữ kết quả bảng và công thức ban đầu")])
    embedder = cfg.get("gguf_embedding")
    choices("embedding", "Mặc định · "+(embedder+" · GGUF · llama.cpp" if embedder else cfg["embedding"]+" · cục bộ"), embeddings)
    # The loader prefers the int8 ONNX copy when present. / Bộ nạp ưu tiên bản ONNX int8 khi có.
    ranker = "bge-reranker-v2-m3 · ONNX int8" if local["rank-int8"] and runtimes["onnx"] else "bge-reranker-v2-m3"
    choices("rank", "Mặc định · "+ranker,
            installed([("local", ranker, local["rank"] and runtimes["sentence"] or local["rank-int8"] and runtimes["onnx"])])
            + [("off", "Giữ thứ hạng truy xuất")])
    # Off by default; its own small server, separate from the answer model. / Mặc định tắt; server nhỏ riêng, tách khỏi model trả lời.
    choices("verify", "Mặc định · Tắt",
            installed([("llm", "qwen3.5:4b · Q4_K_M · llama.cpp · dùng chung server trả lời", local["llm"])]))
    # Rules recognise the question by default; the LLM reading is an experiment. / Mặc định nhận dạng câu hỏi bằng luật; LLM đọc câu hỏi là thử nghiệm.
    choices("intent", "Mặc định · Nhận dạng câu hỏi bằng luật",
            installed([("llm", "qwen3.5:4b · thể loại, ý nghĩa, nội dung cần tìm", local["llm"])]))
    return stages


def apply(base, selected):
    """Apply validated stage selections to a copy of the configuration. / Áp dụng lựa chọn đã kiểm tra vào bản sao cấu hình."""
    config = dict(base, runners=dict(base.get("runners", {})))
    # Ollama readers are gone; stages saved with one fall back to the configured default.
    # Đã bỏ bộ đọc Ollama; công đoạn còn lưu lựa chọn đó quay về mặc định Mặc định.
    selected = {stage: "auto" if stage != "embedding" and str(value).startswith("ollama:") else value
                for stage, value in selected.items()}
    embedding = selected.get("embedding", "auto")
    if embedding == "local":
        config.pop("gguf_embedding", None)
    elif embedding.startswith(("gguf:", "ollama:")):
        # Choices saved as "ollama:<name>" map to the same GGUF weights. / Lựa chọn cũ "ollama:<tên>" ứng với cùng trọng số GGUF.
        name = embedding.split(":", 1)[1]
        if name in GGUF_FILES:
            config["gguf_embedding"] = name
    for stage, engine in (("layout", "docling"), ("weak", "paddle_vl"), ("formula", "oxr")):
        decision = selected.get(stage)
        if decision not in (None, "auto"):
            config["runners"].pop(engine, None)
        if engine == "oxr" and decision not in (None, "auto"):
            config.pop(engine+"_port", None)
            config[engine+"_local"] = decision == "local"
    if selected.get("tables") in ("FAST", "ACCURATE", "off"):
        config["runners"].pop("docling", None)
    if selected.get("verify") not in (None, "auto"):
        # Only an explicit Dev choice overrides the library setting. / Chỉ lựa chọn Dev rõ ràng mới ghi đè cấu hình thư viện.
        config["llm_source_review"] = selected["verify"] == "llm"
    config.setdefault("llm_source_review", False)
    if selected.get("intent") not in (None, "auto"):
        config["llm_question_intent"] = selected["intent"] == "llm"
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
