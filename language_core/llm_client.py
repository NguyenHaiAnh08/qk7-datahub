"""Send proofreading prompts to the shared local llama-server. / Gửi yêu cầu rà soát tới llama-server cục bộ dùng chung."""
import atexit
from threading import Lock

import httpx

from runtime_support.resource_paths import MODELS_DIR


class ModelUnavailable(RuntimeError):
    """The local answer model cannot serve review requests. / Model trả lời cục bộ chưa phục vụ được yêu cầu rà soát."""


# Review reuses whichever answer model is resident, so one 4B model serves both. / Rà soát dùng lại model trả lời đang chạy, một model 4B phục vụ cả hai việc.
CURRENT = "current"
# Source verification runs on its own small server. / Xác minh nguồn chạy trên server nhỏ riêng.
VERIFIER = "verifier"
# Names that mean "the shared answer model": auto and the bundled default. / Các tên nghĩa là "model trả lời dùng chung": tự động và model mặc định đóng gói.
SHARED_NAMES = {None, "", "auto", "qwen3.5:4b"}
_STANDALONE = {}
_LOCK = Lock()


def model_name(name):
    """Map a configured review model to a llama runtime name. / Đổi tên model rà soát đã cấu hình sang tên trong runtime llama."""
    return CURRENT if name in SHARED_NAMES else str(name).replace(":", "/", 1)


def check_model(name):
    """Fail early when no local GGUF or server is available. / Báo sớm khi chưa có GGUF hoặc server cục bộ."""
    from model_services.llama_runtime import DEFAULT_MODEL, model_path, server_executable

    resolved = model_name(name)
    if not server_executable(MODELS_DIR):
        raise ModelUnavailable("Chưa có llama-server trong thư mục tools\\llama.cpp.")
    if not model_path(MODELS_DIR, DEFAULT_MODEL if resolved == CURRENT else resolved):
        raise ModelUnavailable(f"Chưa thấy tệp GGUF cho mô hình {name!r} trong thư mục models\\gguf.")


def _endpoint(name, timeout):
    """Shared server via the model host, or a private one in a standalone CLI. / Server dùng chung qua tiến trình model, hoặc server riêng khi chạy CLI độc lập."""
    from model_services.llama_runtime import SHARED_CONTEXT, ResidentGenerator
    from model_services.model_client import available, call
    from runtime_support.rag_policy import budget

    profile = budget().profile
    verify = name == VERIFIER
    if available():
        if verify:
            return call("verifier_endpoint", [profile], timeout=max(75, timeout))
        return call("generator_endpoint", [name, SHARED_CONTEXT, profile], timeout=max(75, timeout))
    with _LOCK:
        # Answers and verification share one standalone server. / Trả lời và xác minh dùng chung một server độc lập.
        if "generator" not in _STANDALONE:
            _STANDALONE["generator"] = ResidentGenerator(MODELS_DIR)
            atexit.register(_STANDALONE["generator"].close)
        generator = _STANDALONE["generator"]
    if verify:
        return generator.endpoint("current", 4096, profile)
    return generator.endpoint(name, SHARED_CONTEXT, profile)


def request_model(endpoint, payload, timeout=8):
    """Run one structured generation; returns {"response", "done_reason"}. / Chạy một lượt sinh có cấu trúc; trả {"response", "done_reason"}."""
    if endpoint != "/api/generate":
        raise ValueError("UNSUPPORTED_REVIEW_ENDPOINT")
    options = payload.get("options") or {}
    body = {"messages": [{"role": "system", "content": payload.get("system", "")},
                         {"role": "user", "content": payload["prompt"]}],
            "temperature": options.get("temperature", 0), "max_tokens": options.get("num_predict", 512),
            "stream": False, "cache_prompt": True, "chat_template_kwargs": {"enable_thinking": False}}
    if payload.get("format"):
        # llama.cpp turns the JSON schema into a grammar, so output always parses. / llama.cpp đổi JSON schema thành grammar nên đầu ra luôn đúng cú pháp.
        body["json_schema"] = payload["format"]
    try:
        model = payload.get("model")
        url, token = _endpoint(VERIFIER if model == VERIFIER else model_name(model), timeout)
        with httpx.Client(trust_env=False, follow_redirects=False,
                          headers={"Authorization": "Bearer " + token}) as client:
            response = client.post(url + "/v1/chat/completions", json=body, timeout=timeout)
    except (httpx.TransportError, TimeoutError, OSError) as exc:
        raise ModelUnavailable("Không nhận được phản hồi từ model cục bộ (llama.cpp). Hãy thử lại sau.") from exc
    if response.status_code >= 400:
        raise RuntimeError(f"llama.cpp báo lỗi {response.status_code}. {response.text[:4096]}")
    choice = response.json()["choices"][0]
    return {"response": choice["message"].get("content") or "",
            "done_reason": "length" if choice.get("finish_reason") == "length" else "stop"}
