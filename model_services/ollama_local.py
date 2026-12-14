"""Shared Ollama client for both CLI flows. / Máy khách Ollama dùng chung cho hai luồng CLI."""

import os
import threading
import time

import httpx
from runtime_support.rag_policy import hardware, ollama_host


def client():
    """Construct a client for the configured loopback endpoint. / Tạo client cho địa chỉ loopback đã cấu hình."""
    import ollama
    return ollama.Client(host=ollama_host(), timeout=300, trust_env=False, follow_redirects=False)


def embedding_revision(config):
    """Identify the embedding model used for index compatibility. / Định danh model embedding để kiểm tra tương thích chỉ mục."""
    model = config.get("ollama_embedding")
    return f'{config["embedding_revision"]}:ollama:{model}' if model else config["embedding_revision"]


def model_digest(model):
    """Read Ollama's immutable model digest to scope reusable vectors. / Đọc digest model Ollama bất biến để ràng buộc vector dùng lại."""
    # Optional backend: lexical and SQL routes do not need the Ollama package.
    # Backend tùy chọn: tuyến từ khóa và SQL không cần gói Ollama.
    try:
        import ollama
    except ImportError:
        return None
    requested = model if ":" in model else model + ":latest"
    try:
        response = ollama.Client(host=ollama_host(), timeout=3, trust_env=False, follow_redirects=False).list()
        return next((item.digest for item in response.models if item.model == requested), None)
    except (httpx.HTTPError, ollama.ResponseError, ConnectionError):
        return None


def keep_alive():
    """Resolve the local model residency duration. / Xác định thời gian model cục bộ thường trú."""
    return -1 if os.getenv("RAG_OLLAMA_RESIDENT") == "1" else ("5m" if hardware() == "balanced" else "1m")


_DEVICE = {"gpu": False, "checked": 0.0}
_DEVICE_LOCK = threading.Lock()
# Enter GPU with room for weights and batch buffers; leave only under real pressure, because our own resident weights reduce free VRAM. / Lên GPU khi đủ chỗ cho trọng số và bộ đệm lô; chỉ rời GPU khi thật sự thiếu, vì chính trọng số đang thường trú làm giảm VRAM trống.
GPU_ENTER_MIB, GPU_LEAVE_MIB, GPU_RECHECK_SECONDS = 1536, 512, 5


def loaded_on_gpu(model):
    """Read where Ollama already holds the model; None when it is not resident. / Đọc vị trí Ollama đang giữ model; None khi model chưa thường trú."""
    if not model:
        return None
    requested = model if ":" in model else model + ":latest"
    try:
        for item in client().ps().models:
            if requested in (getattr(item, "model", None), getattr(item, "name", None)):
                return bool(getattr(item, "size_vram", 0))
    except Exception:
        return None
    return None


def free_vram_mib():
    """Read free NVIDIA VRAM; None without a usable driver. / Đọc VRAM NVIDIA còn trống; None khi không có driver dùng được."""
    import shutil
    import subprocess
    executable = shutil.which("nvidia-smi")
    if not executable:
        return None
    try:
        result = subprocess.run([executable, "--query-gpu=memory.free", "--format=csv,noheader,nounits"],
                                capture_output=True, text=True, timeout=2, check=True,
                                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, subprocess.SubprocessError):
        return None
    values = [int(line.strip()) for line in result.stdout.splitlines() if line.strip().isdigit()]
    return max(values) if values else None


def embedding_options(policy=None, model=None):
    """Choose GPU or CPU per batch from free VRAM, with hysteresis. / Chọn GPU hoặc CPU theo VRAM trống từng lô, có ngưỡng trễ."""
    policy = str(policy or os.getenv("RAG_OLLAMA_EMBED_GPU") or ("on" if os.getenv("RAG_OLLAMA_GPU") == "1" else "auto")).lower()
    if policy in ("off", "cpu", "0", "false"):
        return {"num_gpu": 0}
    if policy in ("on", "gpu", "1", "true"):
        return None
    with _DEVICE_LOCK:
        now = time.monotonic()
        if now - _DEVICE["checked"] >= GPU_RECHECK_SECONDS:
            free = free_vram_mib()
            _DEVICE["checked"] = now
            # Worker processes share Ollama's placement; disagreeing options would reload the model on every switch. / Các tiến trình dùng chung vị trí model trong Ollama; lựa chọn lệch nhau sẽ nạp lại model mỗi lần đổi.
            resident = loaded_on_gpu(model) if free is not None else None
            current = _DEVICE["gpu"] if resident is None else resident
            if free is None:
                _DEVICE["gpu"] = False
            elif current:
                _DEVICE["gpu"] = free >= GPU_LEAVE_MIB
            else:
                _DEVICE["gpu"] = free >= GPU_ENTER_MIB
        return None if _DEVICE["gpu"] else {"num_gpu": 0}


def unload(model):
    """Release a resident Ollama model under memory pressure. / Nhả model Ollama đang thường trú khi thiếu bộ nhớ."""
    try:
        httpx.post(ollama_host().rstrip("/")+"/api/generate", json={"model": model, "keep_alive": 0},
                   timeout=10, trust_env=False)
    except httpx.HTTPError:
        pass


def release_vram(needed_mib):
    """Unload Ollama's idle models when the answer model needs the VRAM. / Nhả model Ollama đang rảnh khi model trả lời cần VRAM."""
    free = free_vram_mib()
    if free is None or free >= needed_mib:
        return []
    try:
        names = [getattr(m, "model", None) or getattr(m, "name", "") for m in client().ps().models if getattr(m, "size_vram", 0)]
    except Exception:
        return []
    for name in names:
        unload(name)  # Ollama reloads it on the next Luồng 1 request. / Ollama tự nạp lại ở yêu cầu Luồng 1 tiếp theo.
    return names


def embed(model, texts, gpu=None):
    """Encode texts with the configured local Ollama model. / Mã hóa chữ bằng model Ollama cục bộ đã cấu hình."""
    options = embedding_options(gpu, model)
    service = client()

    def encode(batch):
        """Submit a batch of input texts for embedding. / Gửi một lô chữ đầu vào để tạo embedding."""
        # The small encoder stays resident between pages; Ollama still evicts it when the answer model needs memory. / Encoder nhỏ thường trú giữa các trang; Ollama vẫn nhả khi model trả lời cần bộ nhớ.
        residency = -1 if os.getenv("RAG_OLLAMA_RESIDENT") == "1" else "5m"
        return service.embed(model=model, input=batch, truncate=False, keep_alive=residency,
                             options=options).embeddings

    try:
        return encode(texts)
    except httpx.ReadTimeout as error:
        if len(texts) < 2:
            raise TimeoutError(f"Ollama · embedding {model} không phản hồi khi mã hóa một đoạn.") from error
        # Retry with two smaller batches, preserve order and return only when both finish. / Thử lại với hai lô nhỏ hơn, giữ thứ tự vector và chỉ trả khi cả hai lô hoàn tất.
        middle = len(texts) // 2
        try:
            return encode(texts[:middle]) + encode(texts[middle:])
        except httpx.TimeoutException as retry_error:
            raise TimeoutError(f"Ollama · embedding {model} hết thời gian chờ cả khi đã giảm lô.") from retry_error
    except httpx.TimeoutException as error:
        raise TimeoutError(f"Ollama · embedding {model} hết thời gian chờ kết nối hoặc gửi yêu cầu.") from error
