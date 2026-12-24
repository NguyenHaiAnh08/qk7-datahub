"""Bound native CPU pools / Giới hạn các pool luồng CPU nội bộ."""
import os
from threading import Lock

_LOCK = Lock()
_POLICY = None
_NATIVE_LIMIT = None


def cpu_budget(config=None):
    """Share one physical-core calculation / Dùng chung phép tính ngân sách lõi vật lý."""
    import psutil
    config=config or {}
    physical=psutil.cpu_count(logical=False) or 1
    affinity=len(psutil.Process().cpu_affinity())
    usable=min(physical,affinity)
    requested=int(config.get("model_cpu_threads",os.getenv("RAG_MODEL_CPU_THREADS","4")))
    reserve=min(max(1,int(config.get("global_page_workers",4))),max(1,usable-1))
    model_cores=max(1,usable-reserve)
    slots=model_slots(config,model_cores)
    # Split model cores between concurrent slots instead of oversubscribing them. / Chia lõi model cho các suất chạy đồng thời, không cấp vượt số lõi.
    threads=max(1,min(requested,model_cores//slots))
    extraction=min(reserve,max(1,usable-threads*slots))
    return dict(physical_cores=physical,logical_cpus=psutil.cpu_count(),affinity_cpus=affinity,
                usable_cores=usable,intra_op=threads,reserved_extraction_workers=extraction,
                cpu_model_slots=max(1,min(slots,(usable-extraction)//threads)))


def model_slots(config,model_cores):
    """Match concurrent model slots to active documents / Số suất model theo số tài liệu chạy song song."""
    value=config.get("cpu_model_slots","auto")
    if value in (None,"auto"):
        # Two slots let ProtonX, reranking or layout run beside another document without halving every model below two cores. / Hai suất cho ProtonX, rerank hoặc bố cục chạy cạnh tài liệu khác mà mỗi model vẫn có từ hai lõi.
        value=min(2,max(1,int(config.get("active_documents",1))))
    return max(1,min(int(value),model_cores))


def configure(config=None):
    """Configure once before model loading / Thiết lập trước khi nạp model."""
    global _POLICY, _NATIVE_LIMIT
    with _LOCK:
        if _POLICY is not None:
            return dict(_POLICY)
        budget=cpu_budget(config)
        threads=budget["intra_op"]
        for name in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS", "NUMEXPR_NUM_THREADS"):
            os.environ[name] = str(threads)
        os.environ["TOKENIZERS_PARALLELISM"] = "false"
        # Apply to libraries already imported / Áp dụng cả thư viện đã được import.
        from threadpoolctl import threadpool_limits
        _NATIVE_LIMIT = threadpool_limits(limits=threads)
        import torch
        torch.set_num_threads(threads)
        # Inter-op is process-wide and can only be set once / Inter-op chỉ đặt được một lần.
        try:
            torch.set_num_interop_threads(1)
        except RuntimeError:
            pass
        _POLICY = dict(budget,intra_op=torch.get_num_threads(),inter_op=torch.get_num_interop_threads())
        return dict(_POLICY)


def llama_threads(physical=None):
    """Threads per llama-server: half the usable physical cores, at most the tier ceiling. / Số luồng mỗi llama-server: nửa số lõi vật lý dùng được, tối đa bằng trần của mức.

    Token generation is memory-bound, so more threads stop helping past 4 on laptops; e.g. Ryzen 7 4800H (8 cores) → 4,
    leaving the other cores for OCR, layout and the second server. Usable cores follow CPU affinity (Light emulation).
    Sinh token bị giới hạn bởi băng thông bộ nhớ nên trên laptop quá 4 luồng không nhanh hơn; ví dụ Ryzen 7 4800H (8 lõi) → 4,
    chừa các lõi còn lại cho OCR, bố cục và server thứ hai. Số lõi dùng được theo CPU affinity (giả lập Light).
    """
    override = os.getenv("RAG_LLAMA_THREADS", "").strip()
    if override.isdigit() and int(override) > 0:
        return int(override)
    if physical is None:
        from runtime_support.device_tier import cpu_ram
        physical = cpu_ram()["physical_cores"]
    from runtime_support.device_tier import tier_budget
    return max(1, min(tier_budget().llama_threads_max, physical // 2))
