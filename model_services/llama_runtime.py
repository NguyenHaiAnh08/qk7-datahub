"""Local GGUF with bounded KV memory / GGUF cục bộ, giới hạn bộ nhớ KV."""
from contextlib import ExitStack, contextmanager
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
from threading import Lock
import time
import tempfile
from functools import lru_cache

import httpx

from runtime_support.rag_policy import local_endpoint


DEFAULT_MODEL = "auto"


def model_files(root):
    """Discover local GGUF weights / Tìm trọng số GGUF cục bộ."""
    root = Path(root)
    files = {path.name: path for path in root.glob("*.gguf") if not path.name.startswith("mmproj")}
    files.update({path.name: path for path in (root / "gguf").glob("*.gguf") if not path.name.startswith("mmproj")})
    store = root / "ollama"
    library = store / "manifests" / "registry.ollama.ai" / "library"
    candidates = [*library.glob("qwen3/*instruct*"), library / "qwen3" / "4b", library / "qwen3.5" / "4b"]
    for path in candidates:
        try:
            layers = json.loads(path.read_text(encoding="utf-8"))["layers"]
            digest = next(layer["digest"] for layer in layers if layer["mediaType"] == "application/vnd.ollama.image.model")
            blob = store / "blobs" / digest.replace(":", "-")
            with blob.open("rb") as stream:
                if stream.read(4) == b"GGUF":
                    files[f"{path.parent.name}/{path.name}"] = blob
        except (OSError, ValueError, KeyError, StopIteration):
            continue
    return files


def server_executable(root):
    """Locate llama-server locally / Tìm chương trình llama-server cục bộ."""
    configured = os.getenv("RAG_LLAMA_SERVER")
    if configured:
        return Path(configured).resolve() if Path(configured).is_file() else None
    for folder in (Path(root) / "llama.cpp", Path(root).parent / "tools" / "llama.cpp"):
        executable = folder / ("llama-server.exe" if os.name == "nt" else "llama-server")
        if executable.is_file():
            return executable.resolve()
    name = shutil.which("llama-server")
    return Path(name).resolve() if name else None


def model_path(root, name):
    """Resolve the selected GGUF / Xác định tệp GGUF đã chọn."""
    models = model_files(root)
    if name == DEFAULT_MODEL:
        # Prefer models in the official GGUF folder. / Chọn trong các model người dùng đặt vào thư mục GGUF chính thức trước.
        candidates = sorted(models.values(), key=lambda path: (path.suffix != ".gguf", path.stat().st_size))
        return candidates[0] if candidates else None
    return models.get(name)


def external_host():
    """Validate the configured local endpoint / Kiểm tra địa chỉ llama cục bộ đã cấu hình."""
    value = os.getenv("RAG_LLAMA_URL", "").rstrip("/")
    if value and not local_endpoint(value, {"http", "https"}):
        raise ValueError("llama-server phải chạy trên loopback.")
    return value


@contextmanager
def service(root, name, budget, *, resident=True):
    """Connect to the selected local runtime / Kết nối runtime cục bộ đã chọn."""
    url = external_host()
    with httpx.Client(timeout=httpx.Timeout(90, connect=2), trust_env=False, follow_redirects=False) as client:
        if url:
            yield client, url
            return
        from model_services.model_client import available, call

        if resident and available():
            url, token = call("generator_endpoint", [name, budget.context, budget.profile], timeout=75)
            client.headers["Authorization"] = "Bearer " + token
            yield client, url
        else:
            with launch(root, name, budget, client) as url:
                yield client, url


@contextmanager
def launch(root, name, budget, client, token=None):
    """Own and health-check the server / Quản lý tiến trình server và kiểm tra sẵn sàng."""
    executable, model = server_executable(root), model_path(root, name)
    if not executable or not model:
        raise RuntimeError("GENERATOR_SERVER_MISSING" if not executable else "GENERATOR_GGUF_MISSING")
    max_bytes = (5 if budget.context < 4096 else 8) * 1024**3
    if model.stat().st_size > max_bytes:
        raise ValueError("GENERATOR_MODEL_TOO_LARGE")
    import psutil

    if psutil.virtual_memory().available < ram_needed(model, budget.profile):
        raise MemoryError("GENERATOR_RAM_INSUFFICIENT")
    with socket.socket() as port:
        port.bind(("127.0.0.1", 0))
        number = port.getsockname()[1]
    command = [str(executable), "-m", str(model), "--host", "127.0.0.1", "--port", str(number),
               "-c", str(budget.context), "-np", "1", "-b", "256", "-ub", "128",
               "-t", str(min(6, max(1, (os.cpu_count() or 2) // 2))),
               "-ngl", gpu_layers(budget.profile, str(executable), executable.stat().st_mtime_ns)]
    command += compatible_flags(str(executable), executable.stat().st_mtime_ns)
    projector = os.getenv("RAG_LLAMA_MMPROJ")
    if projector:
        command += ["--mmproj", str(Path(projector).resolve())]
    if token:
        command += ["--api-key", token]
    url = f"http://127.0.0.1:{number}"
    # Preserve a bounded diagnostic category, not raw document/server output.
    # Giữ mã lỗi khởi động, không ghi nội dung tài liệu vào telemetry.
    with tempfile.TemporaryFile() as stderr:
        with launch_process(command, url, client, stderr, gpu_environment(str(executable), budget.profile)) as endpoint:
            yield endpoint


@lru_cache(maxsize=8)
def compatible_flags(executable, revision):
    """Only use options advertised by the installed binary / Chỉ dùng cờ bản build hỗ trợ."""
    help_text=help_output(executable,revision)
    if not help_text:
        return []
    flags=[]
    if "--cache-ram" in help_text: flags += ["--cache-ram","0"]
    if "--reasoning-budget" in help_text: flags += ["--reasoning-budget","0"]
    # Avoid spending the answer budget on hidden thoughts / Không dùng ngân sách đáp án cho suy nghĩ ẩn.
    if "--reasoning [" in help_text: flags += ["--reasoning","off"]
    # Keep VRAM headroom for the resident query encoder. / Chừa VRAM cho encoder truy vấn đang thường trú.
    if "--fit-target" in help_text: flags += ["--fit-target",str(FIT_MARGIN_MIB)]
    return flags


FIT_MARGIN_MIB = 512


def gpu_layers(profile, executable, revision):
    """Offload what fits in free VRAM instead of running all layers on CPU. / Đẩy lên GPU phần vừa VRAM trống thay vì chạy toàn bộ trên CPU."""
    if profile == "cpu":
        return "0"
    if "--fit" in help_output(executable, revision):
        return "auto"
    return "99" if profile == "balanced" else "0"


@lru_cache(maxsize=8)
def help_output(executable, revision):
    """Read the binary's option list once. / Đọc danh sách tùy chọn của bản build một lần."""
    try:
        result = subprocess.run([executable, "--help"], capture_output=True, text=True, errors="replace", timeout=5,
                                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        return result.stdout + result.stderr
    except (OSError, subprocess.SubprocessError):
        return ""


def gpu_environment(executable, profile):
    """Load a bundled CUDA backend kept in a subfolder. / Nạp backend CUDA đóng gói trong thư mục con."""
    if profile == "cpu":
        return None
    backend = cuda_backend(executable)
    if not backend:
        return None
    env = dict(os.environ, GGML_BACKEND_PATH=str(backend))
    env["PATH"] = str(backend.parent) + os.pathsep + env.get("PATH", "")
    return env


@lru_cache(maxsize=4)
def cuda_backend(executable):
    """Pick the first bundled CUDA build that sees a GPU. / Chọn bản CUDA đóng gói đầu tiên nhận được GPU."""
    folder = Path(executable).parent
    if any(folder.glob("ggml-cuda*.dll")) or not shutil.which("nvidia-smi"):
        return None
    for name in ("cuda_v13", "cuda_v12", "cuda_v11"):
        dll = folder / name / "ggml-cuda.dll"
        if not dll.is_file():
            continue
        env = dict(os.environ, GGML_BACKEND_PATH=str(dll), PATH=str(dll.parent) + os.pathsep + os.environ.get("PATH", ""))
        try:
            result = subprocess.run([executable, "--list-devices"], capture_output=True, text=True, errors="replace",
                                    timeout=20, env=env, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except (OSError, subprocess.SubprocessError):
            continue
        if "CUDA0" in result.stdout + result.stderr:
            return dll
    return None


def ram_needed(model, profile):
    """RAM for the layers kept on CPU plus 1 GiB for KV and buffers. / RAM cho phần lớp ở lại CPU cộng 1 GiB cho KV và bộ đệm."""
    size = Path(model).stat().st_size
    if profile != "cpu":
        from model_services.ollama_local import free_vram_mib
        size -= max(0, (free_vram_mib() or 0) - FIT_MARGIN_MIB) * 1024**2
    return max(0, size) + 1024**3


def startup_error(stderr, process):
    """Classify startup failures without exposing stderr / Phân loại lỗi, không phát log thô."""
    stderr.seek(max(0,stderr.seek(0,os.SEEK_END)-16384))
    text=stderr.read().decode("utf-8","replace").casefold()
    if any(w in text for w in ("unknown argument","unrecognized option","invalid argument","unknown option")):
        return "GENERATOR_INCOMPATIBLE_BUILD"
    if any(w in text for w in ("out of memory","failed to allocate","cannot allocate")):
        return "GENERATOR_RAM_INSUFFICIENT"
    if any(w in text for w in ("unknown model architecture","unsupported model","failed to load model","error loading model")):
        return "GENERATOR_GGUF_LOAD_FAILED"
    return "GENERATOR_START_TIMEOUT" if process.poll() is None else "GENERATOR_PROCESS_EXIT"


@contextmanager
def launch_process(command,url,client,stderr,env=None):
    """Own server lifetime and health check / Quản lý vòng đời và kiểm tra trạng thái server."""
    process = subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=stderr, env=env,
                               creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    try:
        deadline = time.monotonic() + 65
        while time.monotonic() < deadline and process.poll() is None:
            try:
                healthy = client.get(url + "/health", timeout=1).is_success
            except httpx.RequestError:
                healthy = False
            if healthy:
                yield url
                return
            time.sleep(.25)
        raise RuntimeError(startup_error(stderr,process))
    finally:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


class ResidentGenerator:
    """Reuse one healthy generator / Dùng lại một model sinh còn hoạt động."""

    def __init__(self, root):
        """Track the resident generator lifetime / Theo dõi vòng đời model sinh thường trú."""
        self.root = root
        self.lock = Lock()
        self.stack = ExitStack()
        self.identity = None
        self.url = None
        self.token = None
        self.client = None
        self.closed = False

    def endpoint(self, name, context, profile):
        """Return a ready private endpoint / Trả địa chỉ riêng sau khi kiểm tra sẵn sàng."""
        from secrets import token_urlsafe
        from types import SimpleNamespace

        if context not in (4096, 6144) or profile not in ("cpu", "light", "balanced"):
            raise ValueError("INVALID_GENERATOR_PROFILE")
        with self.lock:
            if self.closed:
                raise RuntimeError("GENERATOR_SHUT_DOWN")
            path = model_path(self.root, name)
            if not path:
                raise RuntimeError("GENERATOR_GGUF_MISSING")
            stat = path.stat()
            identity = (path, stat.st_size, stat.st_mtime_ns, context, profile, os.getenv("RAG_LLAMA_MMPROJ"))
            # A running server with a larger context serves a smaller request without a reload.
            # Server đang chạy có ngữ cảnh lớn hơn phục vụ luôn yêu cầu nhỏ hơn, không nạp lại.
            if self.identity and self.identity[:3] + self.identity[4:] == identity[:3] + identity[4:] and self.identity[3] >= context:
                try:
                    if self.client.get(self.url + "/health", timeout=1).is_success:
                        return self.url, self.token
                except httpx.RequestError:
                    pass
            # Close the previous model before checking memory for the replacement. / Đóng model trước đó trước khi kiểm tra RAM cho model thay thế.
            self.stack.close()
            self.identity = None
            token = token_urlsafe(32)
            with ExitStack() as startup:
                client = startup.enter_context(httpx.Client(trust_env=False, headers={"Authorization": "Bearer " + token}))
                url = startup.enter_context(
                    launch(self.root, name, SimpleNamespace(context=context, profile=profile), client, token)
                )
                self.stack = startup.pop_all()
            self.url, self.token, self.client, self.identity = url, token, client, identity
            return url, token

    def close(self):
        """Stop the model on app exit / Dừng model khi đóng ứng dụng."""
        with self.lock:
            self.closed = True
            self.stack.close()


def stream(root, name, budget, prompt, image):
    """Stream local generation adaptively / Sinh câu cục bộ theo runtime phù hợp."""
    # Qwen's embedded templates may ignore enable_thinking / Template Qwen có thể bỏ qua enable_thinking.
    if not image and (name.startswith('qwen3/') or name == DEFAULT_MODEL):
        prompt += '\n/no_think'
    content = prompt
    if image:
        import base64
        import mimetypes

        if not external_host() and not os.getenv("RAG_LLAMA_MMPROJ"):
            raise RuntimeError("Cần GGUF đa phương thức và projector để hỏi ảnh.")
        encoded = base64.b64encode(image.read_bytes()).decode("ascii")
        mime = mimetypes.guess_type(image)[0] or "image/png"
        content = [{"type": "text", "text": prompt},
                   {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{encoded}"}}]
    body = {"messages": [{"role": "user", "content": content}], "temperature": 0,
            "max_tokens": budget.output, "stream": True, "cache_prompt": True,
            "chat_template_kwargs": {"enable_thinking": False}}
    if not image and not external_host():
        # Every local model writes its own sentence plus verbatim source quotes the verifier can check.
        # Mọi model cục bộ viết câu của mình kèm trích nguyên văn nguồn để bộ kiểm chứng đối chiếu.
        from model_services.gguf_claim_protocol import CLAIM_NOTE, GRAMMAR
        body["messages"][0]["content"] = prompt + CLAIM_NOTE
        body["grammar"] = GRAMMAR
    if name != DEFAULT_MODEL and external_host():
        body["model"] = name
    with service(root, name, budget) as (client, url):
        selected=model_path(root,name) if not external_host() else None
        thinking_qwen=any(k.startswith('qwen3/') and 'instruct' not in k and p==selected
                          for k,p in model_files(root).items()) if selected else False
        if thinking_qwen and not image:
            # Its chat template returns nothing under grammar; prefill the end of thought instead.
            # Template của model này trả rỗng khi có grammar; điền sẵn phần kết thúc suy nghĩ.
            from model_services.gguf_claim_protocol import stream_claims
            yield from stream_claims(client,url,prompt,budget.output)
            return
        # Chat template belongs to the model, not a hard-coded Qwen prompt.
        # Dùng chat template của model, không ép đường trích nguyên văn.
        visible=False
        for attempt in range(2):
            with client.stream("POST", url + "/v1/chat/completions", json=body) as response:
                if attempt == 0 and response.status_code in (400, 422) and "chat_template_kwargs" in body:
                    body.pop("chat_template_kwargs",None)
                    continue
                response.raise_for_status()
                for line in response.iter_lines():
                    if line.startswith("data: ") and line != "data: [DONE]":
                        for choice in json.loads(line[6:]).get("choices", []):
                            text=choice.get("delta", {}).get("content") or ""
                            visible=visible or bool(text.strip())
                            yield text, choice.get("finish_reason")
                break
        if not visible: raise RuntimeError('GENERATOR_EMPTY_ANSWER')


def error_reason(exc):
    """Return safe failure category for Dev Mode / Mã lỗi an toàn cho Dev Mode."""
    import re
    match=re.search(r"\bGENERATOR_[A-Z_]+\b",str(exc))
    if match: return match.group()
    if isinstance(exc,httpx.HTTPStatusError): return f"GENERATOR_HTTP_{exc.response.status_code}"
    if isinstance(exc,(TimeoutError,httpx.TimeoutException)): return "GENERATOR_TIMEOUT"
    if isinstance(exc,httpx.RequestError): return "GENERATOR_CONNECTION_FAILED"
    if isinstance(exc,MemoryError): return "GENERATOR_RAM_INSUFFICIENT"
    if isinstance(exc,ValueError) and str(exc)=="PROMPT_BUDGET_EXCEEDED":return str(exc)
    return type(exc).__name__
