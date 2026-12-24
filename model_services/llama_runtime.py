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

from model_services.llama_load_mode import copy_failed, load_flags
from model_services import generation_usage  # Token timings per call for turn metrics / Số token, thời gian mỗi lần gọi cho số đo lượt
from runtime_support.rag_policy import local_endpoint

DEFAULT_MODEL = "auto"


# Bundled GGUF files keep their earlier model names, so saved choices and prompt rules still apply.
# Tệp GGUF đóng gói giữ tên model cũ để lựa chọn đã lưu và quy tắc prompt vẫn áp dụng.
BUNDLED = {"qwen3.5-4b-Q4_K_M.gguf": "qwen3.5/4b", "qwen3-4b-instruct-2507-Q4_K_M.gguf": "qwen3/4b-instruct-2507",
           "qwen3-4b-Q4_K_M.gguf": "qwen3/4b", "qwen3.5-2b-Q4_K_M.gguf": "qwen3.5/2b"}
# Source verification uses the answer model's server (qwen3.5:4b Q4): one copy in RAM, its second slot serves reviews
# so answers never wait for a model swap. / Xác minh nguồn dùng server của model trả lời (qwen3.5:4b Q4): một bản trong RAM,
# suất thứ hai phục vụ rà soát nên câu trả lời không phải chờ đổi model.
VERIFIER_MODEL = "qwen3.5/4b"
# The former 2B verifier is no longer offered. / Model 2B xác minh cũ không còn được đưa vào lựa chọn.
RETIRED = {"qwen3.5/2b"}


def model_files(root):
    """Discover local GGUF weights in models/ and models/gguf/. / Tìm trọng số GGUF cục bộ trong models/ và models/gguf/."""
    root = Path(root)
    files = {}
    for path in [*root.glob("*.gguf"), *(root / "gguf").glob("*.gguf")]:
        if not path.name.startswith("mmproj"):
            files[BUNDLED.get(path.name, path.name)] = path
    return files


def model_labels(root):
    """Readable names with quantization, e.g. "qwen3.5:4b · Q4_K_M". / Tên dễ đọc kèm mức lượng tử hóa."""
    labels = {}
    files = model_files(root)
    for name, path in files.items():
        if name in RETIRED:
            continue
        if "/" not in name:
            labels[name] = Path(name).stem
            continue
        quant = path.stem.rsplit("-", 1)[-1]
        labels[name] = name.replace("/", ":", 1) + (f" · {quant}" if quant.upper().startswith(("Q", "F", "BF")) else "")
    chosen = automatic_name(files)
    labels[DEFAULT_MODEL] = "Tự động" + (f" · {labels[chosen]}" if chosen else "")
    return labels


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
    return models.get(automatic_name(models) if name == DEFAULT_MODEL else name)


# Bundled models ranked by measured answer quality. / Model đóng gói xếp theo chất lượng trả lời đã đo.
PREFERRED = ("qwen3.5/4b", "qwen3/4b-instruct", "qwen3/4b")


def automatic_name(models):
    """Pick the model behind "auto" / Chọn model ứng với chế độ Tự động."""
    # User GGUF files first, smallest wins. / Ưu tiên tệp GGUF người dùng đặt vào, nhỏ nhất trước.
    files = sorted((path.stat().st_size, name) for name, path in models.items() if "/" not in name)
    if files:
        return files[0][1]
    ranked = sorted((next((i for i, p in enumerate(PREFERRED) if name.startswith(p)), len(PREFERRED)), name)
                    for name in models)
    return ranked[0][1] if ranked else None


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
    from runtime_support.threads import llama_threads

    threads = str(min(getattr(budget, "threads", None) or llama_threads(), llama_threads()))
    # Two slots on one unified KV pool: an answer need not wait for a grammar review sharing this model.
    # Hai suất dùng chung một vùng KV: câu trả lời không phải chờ lượt rà ngữ pháp dùng chung model này.
    command = [str(executable), "-m", str(model), "--host", "127.0.0.1",
               "-c", str(max(budget.context, getattr(budget, "floor", SHARED_CONTEXT))),
               "-np", str(getattr(budget, "slots", 2)), "-kvu", "-b", "256", "-ub", "128",
               "-t", threads, "-tb", threads,
               "-ngl", gpu_layers(budget.profile, str(executable), executable.stat().st_mtime_ns)]
    command += compatible_flags(str(executable), executable.stat().st_mtime_ns)
    projector = os.getenv("RAG_LLAMA_MMPROJ")
    if projector:
        command += ["--mmproj", str(Path(projector).resolve())]
    if token:
        command += ["--api-key", token]
    env = gpu_environment(str(executable), budget.profile)
    gpu = env is not None or any(executable.parent.glob("ggml-cuda*.dll"))
    load = load_flags(model, budget.profile, help_output(str(executable), executable.stat().st_mtime_ns), gpu,
                      free_vram_mib, FIT_MARGIN_MIB)
    # A copied load that runs short is retried once with mmap on a fresh port.
    # Lần nạp sao chép bị thiếu bộ nhớ được thử lại một lần với mmap trên cổng mới.
    for flags in ((load, []) if load else ([],)):
        with socket.socket() as port:
            port.bind(("127.0.0.1", 0))
            number = str(port.getsockname()[1])
        url, started = f"http://127.0.0.1:{number}", False
        # Preserve a bounded diagnostic category, not raw document/server output.
        # Giữ mã lỗi khởi động, không ghi nội dung tài liệu vào telemetry.
        with tempfile.TemporaryFile() as stderr:
            try:
                with launch_process(command + ["--port", number] + flags, url, client, stderr, env) as endpoint:
                    started = True
                    yield endpoint
                return
            except RuntimeError as error:
                if started or not flags or str(error) != "GENERATOR_RAM_INSUFFICIENT":
                    raise
                copy_failed()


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
    return flags + resource_flags(executable, revision)


# Grammar review sends up to ~8k tokens; answers use less. / Rà ngữ pháp gửi tới ~8k token; câu trả lời dùng ít hơn.
SHARED_CONTEXT = 8192
# Unload weights after this idle time; the server reloads them on the next request (~1-8 s).
# Nhả trọng số sau thời gian rảnh này; server tự nạp lại ở yêu cầu kế tiếp (~1-8 giây).
IDLE_SECONDS = 300


def resource_flags(executable, revision):
    """Memory-saving options shared by every llama-server. / Tùy chọn tiết kiệm bộ nhớ dùng chung cho mọi llama-server."""
    help_text = help_output(executable, revision)
    flags = []
    # CPU repacking keeps a second copy of the weights (4B: 4.7 GB vs 3.0 GB) without being faster here.
    # Repack cho CPU giữ thêm một bản trọng số (4B: 4,7 GB so với 3,0 GB) mà không nhanh hơn.
    if "--no-repack" in help_text: flags.append("--no-repack")
    if "--sleep-idle-seconds" in help_text:
        flags += ["--sleep-idle-seconds", os.getenv("RAG_LLAMA_IDLE_SECONDS", str(IDLE_SECONDS))]
    if "--no-webui" in help_text: flags.append("--no-webui")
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


def gpu_environment(executable, profile, *, document=False):
    """Load a bundled CUDA backend kept in a subfolder. / Nạp backend CUDA đóng gói trong thư mục con."""
    if profile == "cpu":
        return None
    backend = cuda_backend(executable, document=True) if document else cuda_backend(executable)
    if not backend:
        return None
    env = dict(os.environ, GGML_BACKEND_PATH=str(backend))
    env["PATH"] = str(backend.parent) + os.pathsep + env.get("PATH", "")
    return env


@lru_cache(maxsize=4)
def cuda_backend(executable, *, document=False):
    """Pick the first bundled CUDA build that sees a GPU. / Chọn bản CUDA đóng gói đầu tiên nhận được GPU."""
    folder = Path(executable).parent
    if any(folder.glob("ggml-cuda*.dll")) or not shutil.which("nvidia-smi"):
        return None
    # Avoid long cold starts on laptop GPUs. / Tránh khởi động chậm trên GPU laptop.
    builds = ("cuda_v12", "cuda_v13", "cuda_v11") if document else ("cuda_v13", "cuda_v12", "cuda_v11")
    for name in builds:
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


def free_vram_mib():
    """Read free NVIDIA VRAM; None without a usable driver. / Đọc VRAM NVIDIA còn trống; None khi không có driver dùng được."""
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


def ram_needed(model, profile):
    """RAM for the layers kept on CPU plus 1 GiB for KV and buffers. / RAM cho phần lớp ở lại CPU cộng 1 GiB cho KV và bộ đệm."""
    size = Path(model).stat().st_size
    if profile == "cpu":
        # Without repacking, CPU weights stay file-mapped pages Windows can drop and reread; half must stay hot.
        # Không repack, trọng số là trang ánh xạ từ tệp, Windows nhả và đọc lại được; cần giữ nóng khoảng một nửa.
        size //= 2
    else:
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

    def __init__(self, root, lane=None):
        """Track the resident generator lifetime / Theo dõi vòng đời model sinh thường trú.
        lane overrides floor context, slots and threads (the verifier). / lane đổi ngữ cảnh tối thiểu, số suất và luồng (server xác minh)."""
        self.root = root
        self.lane = dict(lane or {"floor": SHARED_CONTEXT})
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

        if context not in (4096, 6144, SHARED_CONTEXT) or profile not in ("cpu", "light", "balanced"):
            raise ValueError("INVALID_GENERATOR_PROFILE")
        with self.lock:
            if self.closed:
                raise RuntimeError("GENERATOR_SHUT_DOWN")
            if name == "current":
                # Background review reuses the resident answer model instead of swapping it. / Rà soát nền dùng lại model trả lời đang chạy, không đổi model.
                if self.identity and self.identity[3] >= context and self.identity[4] == profile:
                    try:
                        if self.client.get(self.url + "/health", timeout=1).is_success:
                            return self.url, self.token
                    except httpx.RequestError:
                        pass
                name = DEFAULT_MODEL
            path = model_path(self.root, name)
            if not path:
                raise RuntimeError("GENERATOR_GGUF_MISSING")
            stat = path.stat()
            # Record the context the server really gets. / Ghi ngữ cảnh server thực sự được cấp.
            identity = (path, stat.st_size, stat.st_mtime_ns, max(context, self.lane["floor"]), profile, os.getenv("RAG_LLAMA_MMPROJ"))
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
                    launch(self.root, name, SimpleNamespace(context=context, profile=profile, **self.lane), client, token)
                )
                self.stack = startup.pop_all()
            self.url, self.token, self.client, self.identity = url, token, client, identity
            return url, token

    def running(self, name, context, profile):
        """True when a healthy server would be reused as is. / Đúng khi server đang chạy được dùng lại ngay, không nạp lại."""
        with self.lock:
            if self.closed or not self.identity:
                return False
            if name != "current":
                path = model_path(self.root, name)
                if not path or self.identity[0] != path:
                    return False
            if self.identity[3] < context or self.identity[4] != profile:
                return False
            try:
                return self.client.get(self.url + "/health", timeout=1).is_success
            except httpx.RequestError:
                return False

    def close(self):
        """Stop the model on app exit / Dừng model khi đóng ứng dụng."""
        with self.lock:
            self.closed = True
            self.stack.close()


def output_limit(budget):
    """Token cap sent to llama.cpp; -1 means no cap. / Trần token gửi llama.cpp; -1 là không giới hạn."""
    return -1 if getattr(budget, "unlimited", False) else budget.output


def stream(root, name, budget, prompt, image):
    """Stream local generation adaptively / Sinh câu cục bộ theo runtime phù hợp."""
    automatic = name == DEFAULT_MODEL
    if automatic and not external_host():
        # Use the real model's name, so its own prompt rules apply. / Dùng tên model thật để áp đúng quy tắc prompt.
        name = automatic_name(model_files(root)) or name
    # Qwen's embedded templates may ignore enable_thinking / Template Qwen có thể bỏ qua enable_thinking.
    if not image and (name.startswith('qwen3/') or automatic and "/" not in name):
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
            "max_tokens": output_limit(budget), "stream": True, "cache_prompt": True,
            "chat_template_kwargs": {"enable_thinking": False}}
    if not image and not external_host():
        # Every local model writes its own sentence plus verbatim source quotes the verifier can check.
        # Mọi model cục bộ viết câu của mình kèm trích nguyên văn nguồn để bộ kiểm chứng đối chiếu.
        # Sources are copied into JSON strings: quote marks and control characters made safe first.
        # Nguồn được chép vào chuỗi JSON: làm an toàn ngoặc kép và ký tự điều khiển trước.
        from model_services.gguf_claim_protocol import CLAIM_NOTE, GRAMMAR, json_safe
        body["messages"][0]["content"] = json_safe(prompt) + CLAIM_NOTE
        body["grammar"] = GRAMMAR
    if name != DEFAULT_MODEL and external_host():
        body["model"] = name
    with service(root, name, budget) as (client, url), generation_usage.call(name) as usage:
        selected=model_path(root,name) if not external_host() else None
        thinking_qwen=any(k.startswith('qwen3/') and 'instruct' not in k and p==selected
                          for k,p in model_files(root).items()) if selected else False
        if thinking_qwen and not image:
            # Its chat template returns nothing under grammar; prefill the end of thought instead.
            # Template của model này trả rỗng khi có grammar; điền sẵn phần kết thúc suy nghĩ.
            from model_services.gguf_claim_protocol import stream_claims
            yield from stream_claims(client,url,prompt,output_limit(budget),usage.see)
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
                        for choice in usage.see(json.loads(line[6:])).get("choices", []):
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
