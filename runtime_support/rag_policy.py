"""Shared RAG budgets independent of model runtimes. / Ngân sách RAG dùng chung, không phụ thuộc runtime của các model."""

from dataclasses import dataclass
from functools import lru_cache
import re
from urllib.parse import urlsplit


def local_endpoint(value, schemes):
    """Validate a service URL against the local endpoint policy. / Kiểm tra URL dịch vụ theo chính sách địa chỉ cục bộ."""
    url = urlsplit(value)
    return url.scheme in schemes and url.hostname in {"localhost", "127.0.0.1", "::1"}


@lru_cache(maxsize=1)
def hardware():
    """Map the effective device tier to a resource profile. / Ánh xạ mức cấu hình hiệu lực sang hồ sơ tài nguyên.

    Order: RAG_PROFILE → manual tier → stored detection (inherited via RAG_DEVICE_TIER, no nvidia-smi per question).
    Thứ tự: RAG_PROFILE → mức chọn tay → kết quả nhận diện đã lưu (kế thừa qua RAG_DEVICE_TIER, không gọi nvidia-smi mỗi câu).
    """
    from runtime_support.device_tier import PROFILE, current_tier

    return PROFILE[current_tier()]


@dataclass(frozen=True)
class Budget:
    profile: str
    candidates: int
    rerank: int
    evidence: int
    context: int
    output: int
    # No output ceiling: generate until the answer ends or the context fills. / Bỏ trần đầu ra: sinh tới khi xong câu trả lời hoặc hết ngữ cảnh.
    unlimited: bool = False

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
