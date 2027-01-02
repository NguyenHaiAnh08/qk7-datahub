"""Dò cấu hình máy chạy AI (chỉ đọc) để màn hình "Cài đặt AI" chọn mức phù hợp."""
import os
import subprocess
import sys
from typing import Any, Dict

import requests


def _ram_gb() -> float:
    try:
        if sys.platform == "win32":
            import ctypes

            class _Mem(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong)] + [
                    (name, ctypes.c_ulonglong) for name in (
                        "ullTotalPhys", "ullAvailPhys", "ullTotalPageFile", "ullAvailPageFile",
                        "ullTotalVirtual", "ullAvailVirtual", "ullAvailExtendedVirtual")
                ]

            mem = _Mem()
            mem.dwLength = ctypes.sizeof(_Mem)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(mem))
            return round(mem.ullTotalPhys / 1024 ** 3, 1)
        return round(os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 1024 ** 3, 1)
    except Exception:
        return 0.0


def _gpu() -> Dict[str, Any]:
    """Card NVIDIA lớn nhất qua nvidia-smi. Không có (hoặc card hãng khác) thì coi như không có GPU."""
    try:
        out = subprocess.run(
            ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=5,
        )
        cards = [line.rsplit(",", 1) for line in out.stdout.splitlines() if "," in line]
        if out.returncode == 0 and cards:
            name, mib = max(cards, key=lambda c: float(c[1]))
            return {"gpu": name.strip(), "vram_gb": round(float(mib) / 1024, 1), "gpu_count": len(cards)}
    except Exception:
        pass
    return {"gpu": None, "vram_gb": 0, "gpu_count": 0}


def detect(ollama_url: str) -> Dict[str, Any]:
    models = []
    try:
        resp = requests.get(f"{ollama_url}/api/tags", timeout=(1.0, 3.0))
        if resp.status_code == 200:
            models = sorted(m.get("name", "") for m in resp.json().get("models", []))
    except Exception:
        pass
    return {"cpu_cores": os.cpu_count() or 0, "ram_gb": _ram_gb(), **_gpu(), "models": models}
