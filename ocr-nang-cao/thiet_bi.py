"""Nhận phần cứng của máy: chạy GPU hay CPU, đọc cùng lúc bao nhiêu tài liệu.

Đặt tay bằng biến môi trường khi cần:
  OCR_THIET_BI=cpu    không dùng card đồ họa
  OCR_SO_BO_DOC=1     số tài liệu đọc cùng lúc (mặc định tự tính)
  OCR_CHUA_NHAN=8     số nhân thật chừa cho web, SQL, AI
"""
import os

NHAN_MOI_BO = 4      # nhân thật cho mỗi bộ đọc
GB_RAM_CHUA, GB_RAM_MOI_BO = 8, 3
GB_VRAM_CHUA, GB_VRAM_MOI_BO = 4, 3  # chừa cho chat AI đang chạy chung card
TOI_DA = 6


def dung_gpu():
    if os.environ.get("OCR_THIET_BI", "auto").strip().lower() == "cpu":
        return False
    try:
        import torch
        return torch.cuda.is_available()
    except Exception:
        return False


def nhan_that():
    try:
        import psutil
        return psutil.cpu_count(logical=False) or 1
    except ImportError:
        return max(1, (os.cpu_count() or 2) // 2)  # máy thường có 2 luồng mỗi nhân


def ram_gb():
    try:
        import psutil
        return psutil.virtual_memory().total / 1024 ** 3
    except ImportError:
        return None


def vram_gb():
    if not dung_gpu():
        return None
    import torch
    return torch.cuda.get_device_properties(0).total_memory / 1024 ** 3


def tinh_so_bo_doc(nhan, ram=None, vram=None, chua=None):
    if chua is None:
        chua = max(1, min(8, nhan // 3))
    so = (nhan - chua) // NHAN_MOI_BO
    if ram is not None:
        so = min(so, int((ram - GB_RAM_CHUA) // GB_RAM_MOI_BO))
    if vram is not None:
        so = min(so, int((vram - GB_VRAM_CHUA) // GB_VRAM_MOI_BO))
    return max(1, min(TOI_DA, so))


def _so(ten):
    try:
        return int(os.environ.get(ten, ""))
    except ValueError:
        return None


def so_bo_doc():
    dat_tay = _so("OCR_SO_BO_DOC")
    if dat_tay and dat_tay > 0:
        return min(dat_tay, 16)
    return tinh_so_bo_doc(nhan_that(), ram_gb(), vram_gb(), _so("OCR_CHUA_NHAN"))


def mo_ta():
    if dung_gpu():
        import torch
        card = f"GPU {torch.cuda.get_device_name(0)} ({vram_gb():.0f}GB)"
    else:
        card = "CPU"
    ram = ram_gb()
    return f"{card}, {nhan_that()} nhân thật" + (f", RAM {ram:.0f}GB" if ram else "")
