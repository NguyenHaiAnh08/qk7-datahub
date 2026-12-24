"""Run the GGUF embedding model on a resident llama-server. / Chạy model embedding GGUF trên llama-server thường trú."""
import atexit
from contextlib import ExitStack
from functools import lru_cache
import hashlib
import os
from pathlib import Path
import socket
from threading import Lock

import httpx


# Tag kept from the Ollama era: the same GGUF weights give matching vectors (cosine ≥ 0.999), so indexes stay valid.
# Giữ tag cũ thời Ollama: cùng trọng số GGUF cho vector khớp (cosine ≥ 0,999), chỉ mục đã nạp vẫn dùng được.
LEGACY_TAG = "ollama"
# Known GGUF encoders, relative to the models folder. / Các encoder GGUF đã biết, tính từ thư mục models.
GGUF_FILES = {"qwen3-embedding:0.6b": "Qwen3-Embedding-0.6B-GGUF/qwen3-embedding-0.6b-Q8_0.gguf"}
# Each of the 2 slots gets 1024 tokens: longest chunk is ~320 tokens; about 0.7 GB RAM in total.
# Mỗi suất trong 2 suất có 1024 token: đoạn dài nhất ~320 token; tổng khoảng 0,7 GB RAM.
CONTEXT, SLOTS, BATCH = 2048, 2, 512
# Questions get their own 1-slot server so they never queue behind a document batch; the GGUF is
# memory-mapped, so both servers share the weight pages and the query lane adds only ~60 MB of buffers.
# Câu hỏi có server 1 suất riêng để không xếp hàng sau lô tài liệu; GGUF được map bộ nhớ nên hai
# server dùng chung trang trọng số, làn câu hỏi chỉ thêm khoảng 60 MB bộ đệm.
LANES = {"document": (CONTEXT, SLOTS, BATCH), "query": (512, 1, 512)}
REQUEST_SECONDS = 300


def embedding_model(config):
    """Configured GGUF encoder name, or None for the local checkpoint. / Tên encoder GGUF đã cấu hình, hoặc None khi dùng checkpoint cục bộ."""
    return config.get("gguf_embedding") or None


def embedding_revision(config):
    """Identify the embedding model for index compatibility. / Định danh model embedding để kiểm tra tương thích chỉ mục."""
    model = embedding_model(config)
    return f'{config["embedding_revision"]}:{LEGACY_TAG}:{model}' if model else config["embedding_revision"]


def model_file(root, name):
    """Resolve the GGUF file of a known encoder. / Tìm tệp GGUF của encoder đã biết."""
    path = Path(root) / GGUF_FILES[name] if name in GGUF_FILES else None
    return path if path and path.is_file() else None


@lru_cache(maxsize=4)
def _digest(path, size, mtime):
    """Hash the weights once per file version. / Băm trọng số một lần cho mỗi phiên bản tệp."""
    digest = hashlib.sha256()
    with open(path, "rb") as stream:
        for block in iter(lambda: stream.read(8 * 1024 * 1024), b""):
            digest.update(block)
    return "sha256:" + digest.hexdigest()


def identity(root, name):
    """Immutable weight digest used to scope cached vectors. / Digest trọng số bất biến để ràng buộc vector cache."""
    path = model_file(root, name)
    if not path:
        return None
    stat = path.stat()
    return _digest(str(path), stat.st_size, stat.st_mtime_ns)


def document_layers(profile, free, weights, mode):
    """Reserve VRAM for OCR and queries. / Chừa VRAM cho OCR và truy vấn."""
    if profile == "cpu" or mode in ("cpu", "0", "false") or not free:
        return 0
    reserve = 1536
    if mode != "partial" and free >= reserve + weights + 512:
        return 99
    return 14 if free >= reserve + weights // 2 + 384 else 0


class ResidentEncoder:
    """One llama-server per process; it unloads weights itself when idle. / Một llama-server mỗi tiến trình; tự nhả trọng số khi rảnh."""

    def __init__(self, root, lane="document"):
        """Remember where models live and which lane this server serves. / Ghi nhớ thư mục model và làn phục vụ."""
        self.root = Path(root)
        self.lane = lane
        self.lock = Lock()
        self.stack = ExitStack()
        self.cpu_only = False
        self.key = self.url = self.client = None

    def endpoint(self, name):
        """Return a healthy server for this encoder, starting it if needed. / Trả server còn hoạt động, khởi động khi cần."""
        from secrets import token_urlsafe
        from model_services.llama_runtime import help_output, launch_process, resource_flags, server_executable, gpu_environment
        from runtime_support.rag_policy import hardware
        from runtime_support.threads import llama_threads
        from runtime_support.device_tier import tier_budget
        import tempfile

        from model_services.llama_runtime import free_vram_mib
        with self.lock:
            path = model_file(self.root, name)
            if not path:
                raise RuntimeError("EMBEDDING_GGUF_MISSING")
            profile = hardware()
            # A tier change restarts the server once with the new GPU/thread settings. / Đổi mức thì khởi động lại server một lần theo GPU/luồng mới.
            key = (str(path), path.stat().st_mtime_ns, profile)
            if self.key == key:
                try:
                    if self.client.get(self.url + "/health", timeout=2).is_success:
                        return self.client, self.url
                except httpx.RequestError:
                    pass
            self.stack.close()
            self.key = None
            executable = server_executable(self.root)
            if not executable:
                raise RuntimeError("EMBEDDING_SERVER_MISSING")
            revision = executable.stat().st_mtime_ns
            if self.lane == "document":
                mode = os.getenv("RAG_DOCUMENT_GPU", "auto").lower()
                layers = 0 if self.cpu_only or profile == "cpu" else document_layers(
                    profile, free_vram_mib(), path.stat().st_size // 1048576, mode)
                gpu = gpu_environment(str(executable), profile, document=True) if layers else None
            else:
                layers = 99
                gpu = gpu_environment(str(executable), profile) if profile == "balanced" else None
            context, slots, batch = LANES[self.lane]
            # One short question needs few threads; leave the cores to the document lane. / Một câu hỏi ngắn cần ít luồng; chừa lõi cho làn tài liệu.
            threads = str(llama_threads() if self.lane == "document" else min(tier_budget().query_threads_max, llama_threads()))
            if self.lane == "document":
                override = os.getenv("RAG_DOCUMENT_THREADS", "")
                if override.isdigit():
                    threads = str(max(1, min(int(override), os.cpu_count() or 1)))
                if os.getenv("RAG_DOCUMENT_BATCH") == "1024":
                    batch = 1024
            token = token_urlsafe(32)
            with socket.socket() as sock:
                sock.bind(("127.0.0.1", 0))
                port = sock.getsockname()[1]
            command = [str(executable), "-m", str(path), "--embedding", "--pooling", "last",
                       "-c", str(context), "-np", str(slots), "-b", str(batch), "-ub", str(batch),
                       "-t", threads, "-tb", threads, "-ngl", str(layers) if gpu else "0",
                       "--host", "127.0.0.1", "--port", str(port), "--api-key", token]
            command += resource_flags(str(executable), revision)
            if gpu and self.lane == "document" and "--no-warmup" in help_output(str(executable), revision):
                command.append("--no-warmup")
            with ExitStack() as startup:
                client = startup.enter_context(httpx.Client(trust_env=False, follow_redirects=False,
                                                            headers={"Authorization": "Bearer " + token}))
                stderr = startup.enter_context(tempfile.TemporaryFile())
                address = f"http://127.0.0.1:{port}"
                try:
                    url = startup.enter_context(launch_process(command, address, client, stderr, gpu))
                except (RuntimeError, OSError):
                    if not gpu or self.lane != "document":
                        raise
                    # Retry the identical weights on CPU. / Thử lại cùng trọng số trên CPU.
                    self.cpu_only = True
                    command[command.index("-ngl")+1] = "0"
                    url = startup.enter_context(launch_process(command, address, client, stderr, None))
                self.stack = startup.pop_all()
            self.key, self.url, self.client = key, url, client
            return client, url

    def embed(self, name, texts):
        """Encode texts in order; halve the batch once on a timeout. / Mã hóa theo thứ tự; chia đôi lô một lần khi quá giờ."""
        client, url = self.endpoint(name)

        def encode(batch):
            """Post one batch to the server. / Gửi một lô tới server."""
            response = client.post(url + "/v1/embeddings", json={"input": batch}, timeout=REQUEST_SECONDS)
            response.raise_for_status()
            rows = sorted(response.json()["data"], key=lambda row: row["index"])
            if len(rows) != len(batch):
                raise ValueError("EMBEDDING_COUNT_MISMATCH")
            return [row["embedding"] for row in rows]

        texts = list(texts)
        try:
            return encode(texts)
        except httpx.ReadTimeout as error:
            if len(texts) < 2:
                raise TimeoutError(f"Embedding {name} không phản hồi khi mã hóa một đoạn.") from error
            middle = len(texts) // 2
            try:
                return encode(texts[:middle]) + encode(texts[middle:])
            except httpx.TimeoutException as retry:
                raise TimeoutError(f"Embedding {name} hết thời gian chờ cả khi đã giảm lô.") from retry

    def close(self):
        """Stop the server. / Dừng server."""
        with self.lock:
            self.stack.close()
            self.key = None


_RESIDENT = {}
_RESIDENT_LOCK = Lock()


def resident(root, lane="document"):
    """Per-process encoder for a models folder and lane. / Encoder dùng chung trong tiến trình theo thư mục model và làn."""
    if lane not in LANES:
        raise ValueError("EMBEDDING_LANE_UNKNOWN")
    key = (str(Path(root).resolve()), lane)
    with _RESIDENT_LOCK:
        if key not in _RESIDENT:
            _RESIDENT[key] = ResidentEncoder(root, lane)
            atexit.register(_RESIDENT[key].close)
        return _RESIDENT[key]


def close_all(root, lanes=tuple(LANES)):
    """Stop the encoder servers of the given lanes. / Dừng server encoder của các làn đã chọn."""
    for lane in lanes:
        resident(root, lane).close()


def embed(root, name, texts, lane="document"):
    """Encode via the shared model host, or a local server in a standalone CLI. / Mã hóa qua tiến trình model dùng chung, hoặc server riêng khi chạy CLI độc lập."""
    from model_services.model_client import available, call

    if available():
        timeout = 60 if lane == "query" else REQUEST_SECONDS + 75
        return call("gguf_embedding", [name, list(texts), lane], timeout=timeout)
    return resident(root, lane).embed(name, texts)
