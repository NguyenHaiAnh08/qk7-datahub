"""How the answer model's weights are loaded: memory-mapped or copied once.
Cách nạp trọng số model trả lời: ánh xạ từ tệp hoặc sao chép một lần.

Measured on Pro (24/12, RTX 3050 Ti 4 GB, 3326 MiB free, --fit keeps 512 MiB): --fit put 31/33 layers on the GPU.
mmap kept the whole file mapped (free RAM -3083 MiB); a copy only kept the CPU share as private memory (free RAM
-1095 MiB, commit +628 MiB). Earlier, with every layer on the GPU, copying gave word-for-word the same answers at the
same speed. So copying pays off once most weights go to the GPU, not only when all do. Light (no GPU) always keeps mmap: there every weight would become private memory.
Đo ở Pro (24/12, RTX 3050 Ti 4 GB, trống 3326 MiB, --fit chừa 512 MiB): --fit đưa 31/33 lớp lên GPU. mmap giữ cả tệp
(RAM trống giảm 3083 MiB); sao chép chỉ giữ phần ở CPU thành bộ nhớ riêng (RAM trống giảm 1095 MiB, commit tăng 628 MiB).
Trước đó, khi mọi lớp lên GPU, sao chép cho câu trả lời giống từng chữ và tốc độ như cũ.
Vì vậy sao chép có lợi khi phần lớn trọng số lên GPU, không cần lên hết. Light (không GPU) luôn giữ mmap: ở đó mọi trọng số sẽ thành bộ nhớ riêng.
"""
import ctypes
import os
from pathlib import Path
import sys

import psutil

# Device memory beside the weights, upper bound: measured 394 MiB at -c 8192 -np 2 (KV 256, recurrent state 100,
# compute 38). / Bộ nhớ thiết bị ngoài trọng số, cận trên: đo 394 MiB ở -c 8192 -np 2 (KV 256, trạng thái hồi quy 100,
# tính toán 38).
OVERHEAD = 1024**3
# Copy only when at least half the weights land on the GPU: the private CPU share then stays below the mapped pages saved.
# Chỉ sao chép khi ít nhất nửa trọng số lên GPU: khi đó phần riêng ở CPU nhỏ hơn phần trang ánh xạ tiết kiệm được.
MIN_GPU_SHARE = .5
# Set once a copied load ran out of memory: later launches keep mmap. / Đặt khi lần nạp sao chép thiếu bộ nhớ: các lần sau giữ mmap.
_copy_failed = False
# Last decision, for diagnostics and tests. / Quyết định gần nhất, cho chẩn đoán và kiểm thử.
last = {}


def commit_free_bytes():
    """Commit charge still available (Windows), or RAM plus swap free elsewhere.
    Commit còn trống (Windows), hoặc RAM cộng swap còn trống ở hệ khác."""
    if os.name == "nt":
        class Info(ctypes.Structure):
            _fields_ = [("cb", ctypes.c_uint32), *((name, ctypes.c_size_t) for name in (
                "CommitTotal", "CommitLimit", "CommitPeak", "PhysicalTotal", "PhysicalAvailable", "SystemCache",
                "KernelTotal", "KernelPaged", "KernelNonpaged", "PageSize")),
                        ("HandleCount", ctypes.c_uint32), ("ProcessCount", ctypes.c_uint32), ("ThreadCount", ctypes.c_uint32)]
        info = Info(cb=ctypes.sizeof(Info))
        if ctypes.windll.psapi.GetPerformanceInfo(ctypes.byref(info), info.cb):
            return (info.CommitLimit - info.CommitTotal) * info.PageSize
    return psutil.virtual_memory().available + psutil.swap_memory().free


def model_bytes(model):
    """Size of the GGUF file. / Kích thước tệp GGUF."""
    return Path(model).stat().st_size


def load_flags(model, profile, help_text, gpu, free_vram_mib, margin_mib):
    """Flags that turn mmap off, or [] to keep it; the reason is logged and kept in `last`.
    Cờ tắt mmap, hoặc [] để giữ; lý do được ghi log và giữ trong `last`.
    gpu: the server has a CUDA backend; free_vram_mib: reader called now. / gpu: server có backend CUDA; free_vram_mib: hàm đọc gọi lúc này."""
    size = model_bytes(model)
    flag = ["--load-mode", "none"] if "--load-mode" in help_text else ["--no-mmap"] if "--no-mmap" in help_text else []
    # Read VRAM right before loading: other applications may be using the card. / Đọc VRAM ngay trước khi nạp: ứng dụng khác có thể đang dùng card.
    free = free_vram_mib() if profile != "cpu" and gpu else None
    if profile == "cpu":
        reason = "cpu_profile"
    elif not flag:
        reason = "unsupported_build"
    elif _copy_failed:
        reason = "earlier_copy_failed"
    elif free is None:
        reason = "no_gpu"
    else:
        reason = None
    # Estimated share of the weights that --fit can place in free VRAM. / Ước phần trọng số --fit đặt được vào VRAM trống.
    share = None if free is None else max(0.0, min(1.0, ((free - margin_mib) * 1024**2 - OVERHEAD) / size))
    if reason is None and share < MIN_GPU_SHARE:
        reason = "mostly_cpu"
    elif reason is None and commit_free_bytes() < size + OVERHEAD:
        reason = "commit_short"
    elif reason is None:
        reason = "offload"
    chosen = flag if reason == "offload" else []
    last.clear()
    last.update(mode="copy" if chosen else "mmap", reason=reason, model_mib=size // 1048576, free_vram_mib=free,
                gpu_share_pct=None if share is None else round(share * 100))
    print(f"llama load: {last['mode']} ({reason}, ~{last['gpu_share_pct']}% weights on GPU, model {last['model_mib']} MiB, "
          f"free VRAM {free} MiB)", file=sys.stderr, flush=True)
    return chosen


def copy_failed():
    """Remember that a copied load ran short; later launches keep mmap. / Ghi nhớ lần nạp sao chép bị thiếu; các lần sau giữ mmap."""
    global _copy_failed
    _copy_failed = True
    print("llama load: copy ran out of memory, retrying with mmap", file=sys.stderr, flush=True)
