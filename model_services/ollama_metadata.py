"""Loopback-only Ollama metadata probes, independent of model inventory. / Thăm dò metadata Ollama chỉ qua loopback, độc lập với danh sách model."""
import json
import urllib.request
from runtime_support.rag_policy import ollama_host


class LocalRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        """Control redirects for local service probes. / Kiểm soát chuyển hướng khi thăm dò dịch vụ cục bộ."""
        return None


HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}), LocalRedirect())


def ollama_url(route):
    """Resolve the local Ollama service URL. / Xác định URL dịch vụ Ollama cục bộ."""
    return ollama_host() + route


def tags():
    """Read installed model tags from the local service. / Đọc tag model đã cài từ dịch vụ cục bộ."""
    with HTTP.open(ollama_url("/api/tags"),timeout=2) as response:
        return {m["name"] for m in json.load(response)["models"]
                if not m.get("remote_host") and not m.get("remote_model")
                and not m["name"].casefold().endswith((":cloud", "-cloud"))}


def model_details(name):
    """Fetch metadata for a selected Ollama model. / Lấy metadata của model Ollama đã chọn."""
    request = urllib.request.Request(ollama_url("/api/show"), json.dumps({"model": name}).encode(),
                                     {"Content-Type": "application/json"})
    with HTTP.open(request, timeout=5) as response:
        return json.load(response)


def supports_chat(name, model=None):
    """Check whether the model advertises chat capability. / Kiểm tra model có công bố khả năng hội thoại."""
    if model is None:
        model = model_details(name)
    capabilities = model.get("capabilities")
    return not (model.get("remote_host") or model.get("remote_model")
                or name.casefold().endswith((":cloud", "-cloud"))) and (
        capabilities is None or "completion" in capabilities
    )

