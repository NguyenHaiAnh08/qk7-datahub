"""Run the GGUF embedding model on a resident llama-server. / Chạy model embedding GGUF trên llama-server thường trú."""
import atexit
from contextlib import ExitStack
from functools import lru_cache
import hashlib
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


class ResidentEncoder:
    """One llama-server per process; it unloads weights itself when idle. / Một llama-server mỗi tiến trình; tự nhả trọng số khi rảnh."""

    def __init__(self, root):
        """Remember where models live. / Ghi nhớ thư mục model."""
        self.root = Path(root)
        self.lock = Lock()
        self.stack = ExitStack()
        self.key = self.url = self.client = None

    def endpoint(self, name):
        """Return a healthy server for this encoder, starting it if needed. / Trả server còn hoạt động, khởi động khi cần."""
        from secrets import token_urlsafe
        from model_services.llama_runtime import help_output, launch_process, resource_flags, server_executable, gpu_environment
        from runtime_support.rag_policy import hardware
        from runtime_support.threads import llama_threads
        import tempfile

        with self.lock:
            path = model_file(self.root, name)
            if not path:
                raise RuntimeError("EMBEDDING_GGUF_MISSING")
            key = (str(path), path.stat().st_mtime_ns)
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
            # The small encoder fits beside the answer model only on a dedicated GPU. / Encoder nhỏ chỉ lên GPU khi có GPU rời đủ chỗ.
            profile = hardware()
            gpu = gpu_environment(str(executable), profile) if profile == "balanced" else None
            threads = str(llama_threads())
            token = token_urlsafe(32)
            with socket.socket() as sock:
                sock.bind(("127.0.0.1", 0))
                port = sock.getsockname()[1]
            command = [str(executable), "-m", str(path), "--embedding", "--pooling", "last",
                       "-c", str(CONTEXT), "-np", str(SLOTS), "-b", str(BATCH), "-ub", str(BATCH),
                       "-t", threads, "-tb", threads, "-ngl", "99" if gpu else "0",
                       "--host", "127.0.0.1", "--port", str(port), "--api-key", token]
            command += resource_flags(str(executable), revision)
            with ExitStack() as startup:
                client = startup.enter_context(httpx.Client(trust_env=False, follow_redirects=False,
                                                            headers={"Authorization": "Bearer " + token}))
                stderr = startup.enter_context(tempfile.TemporaryFile())
                url = startup.enter_context(launch_process(command, f"http://127.0.0.1:{port}", client, stderr, gpu))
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


def resident(root):
    """Per-process encoder for a models folder. / Encoder dùng chung trong tiến trình cho một thư mục model."""
    key = str(Path(root).resolve())
    with _RESIDENT_LOCK:
        if key not in _RESIDENT:
            _RESIDENT[key] = ResidentEncoder(root)
            atexit.register(_RESIDENT[key].close)
        return _RESIDENT[key]


def embed(root, name, texts):
    """Encode via the shared model host, or a local server in a standalone CLI. / Mã hóa qua tiến trình model dùng chung, hoặc server riêng khi chạy CLI độc lập."""
    from model_services.model_client import available, call

    if available():
        return call("gguf_embedding", [name, list(texts)], timeout=REQUEST_SECONDS + 75)
    return resident(root).embed(name, texts)
