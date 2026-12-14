"""Shared RAG budgets independent of model runtimes. / Ngân sách RAG dùng chung, không phụ thuộc runtime của các model."""

from dataclasses import dataclass
from functools import lru_cache
import os
import re
from urllib.parse import urlsplit


def local_endpoint(value, schemes):
    """Validate a service URL against the local endpoint policy. / Kiểm tra URL dịch vụ theo chính sách địa chỉ cục bộ."""
    url = urlsplit(value)
    return url.scheme in schemes and url.hostname in {"localhost", "127.0.0.1", "::1"}


def ollama_host():
    """Resolve the allowed local Ollama endpoint. / Xác định địa chỉ Ollama cục bộ được phép."""
    value = os.getenv("OLLAMA_HOST", "http://127.0.0.1:11434").rstrip("/")
    host = value if "://" in value else "http://" + value
    url = urlsplit(host)
    if (not local_endpoint(host, {"http", "https"})
            or url.username or url.password or url.path or url.query or url.fragment):
        raise ValueError("RAG offline yêu cầu Ollama trên địa chỉ loopback.")
    return host


@lru_cache(maxsize=1)
def hardware():
    """Select a resource profile from available hardware. / Chọn cấu hình tài nguyên theo phần cứng hiện có."""
    import psutil
    import shutil
    import subprocess

    vram = 0
    executable = shutil.which("nvidia-smi")
    if executable:
        try:
            result = subprocess.run(
                [executable, "--query-gpu=memory.total", "--format=csv,noheader,nounits"],
                capture_output=True, text=True, timeout=2, check=True,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            vram = max((int(line.strip()) for line in result.stdout.splitlines() if line.strip().isdigit()), default=0)
        except (OSError, subprocess.SubprocessError):
            pass
    ram = psutil.virtual_memory().total / 1024**3
    requested = os.getenv("RAG_PROFILE", "auto").strip().lower()
    if requested in {"cpu", "light", "balanced"}:
        return requested
    if not vram:
        return "cpu"
    return "light" if vram < 5120 or ram < 16 else "balanced"


@dataclass(frozen=True)
class Budget:
    profile: str
    candidates: int
    rerank: int
    evidence: int
    context: int
    output: int

    def options(self):
        """Convert the profile budget into generator options. / Chuyển ngân sách cấu hình thành tùy chọn sinh câu."""
        result = {"temperature": 0, "num_ctx": self.context, "num_predict": self.output}
        if self.profile == "cpu":
            result["num_gpu"] = 0
        return result


def budget(complex_query=False):
    """Allocate retrieval, context and output limits for the query. / Phân bổ giới hạn truy xuất, ngữ cảnh và đầu ra cho truy vấn."""
    profile = hardware()
    if profile == "balanced":
        return Budget(profile, 24, 12 if complex_query else 0, 2900 if complex_query else 1700,
                      6144, 900 if complex_query else 480)
    return Budget(profile, 16, 0, 1800 if complex_query else 1100, 4096, 700 if complex_query else 420)


def complex_question(question, *, overview=False, image=False):
    """Detect questions requiring a larger retrieval budget. / Nhận diện câu hỏi cần ngân sách truy xuất lớn hơn."""
    return bool(overview or image or len(question.split()) > 42 or re.search(
        r"\b(?:so sánh|đối chiếu|phân tích|tổng hợp|đồng thời)\b", question, re.I
    ))
