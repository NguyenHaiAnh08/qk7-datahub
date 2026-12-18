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


def nhan_logic():
    return os.cpu_count() or 1


def dau_may():
    """Dấu nhận máy, lưu kèm cài đặt tay; chép sang máy khác thì cài đặt tay không còn hiệu lực."""
    ram = ram_gb()
    card = "gpu" if dung_gpu() else "-"
    return f"{nhan_that()}|{round(ram) if ram else 0}|{card}"


def goi_y():
    return tinh_so_bo_doc(nhan_that(), ram_gb(), vram_gb(), _so("OCR_CHUA_NHAN"))


def toi_da_cho_phep():
    return max(1, min(8, nhan_that()))


FILE_CAI_DAT = os.environ.get("OCR_SETTINGS_FILE") or os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "..", "backend", "config", "ocr-settings.json")


def cai_dat_tay():
    """Số bộ đọc do quản trị đặt trên màn hình Cài đặt OCR. None = để tự động (chưa đặt, đặt tự động, hoặc đã chép sang máy khác)."""
    try:
        import json

        with open(FILE_CAI_DAT, encoding="utf-8") as f:
            data = json.load(f)
        if data.get("mode") != "manual" or data.get("hardware_key") != dau_may():
            return None
        so = int(data.get("so_bo_doc"))
        return max(1, min(toi_da_cho_phep(), so))
    except (OSError, ValueError, TypeError):
        return None


def nguon_so_bo():
    """Số bộ đọc đang theo nguồn nào: 'bien-moi-truong' (OCR_SO_BO_DOC), 'cai-dat-tay' hoặc 'tu-dong'."""
    dat_tay = _so("OCR_SO_BO_DOC")
    if dat_tay and dat_tay > 0:
        return "bien-moi-truong"
    return "cai-dat-tay" if cai_dat_tay() else "tu-dong"


def so_bo_doc():
    dat_tay = _so("OCR_SO_BO_DOC")
    if dat_tay and dat_tay > 0:
        return min(dat_tay, 16)
    tay = cai_dat_tay()
    return tay if tay else goi_y()


def thong_tin(dang_dung=None):
    """Cấu hình máy và gợi ý, trả cho màn hình Cài đặt OCR."""
    ram = ram_gb()
    return {
        "nhan_that": nhan_that(), "nhan_logic": nhan_logic(), "ram_gb": round(ram, 1) if ram else None,
        "gpu": dung_gpu(), "dau_may": dau_may(), "goi_y": goi_y(), "toi_da": toi_da_cho_phep(),
        "ram_moi_bo_gb": GB_RAM_MOI_BO, "ram_chua_gb": GB_RAM_CHUA, "nhan_moi_bo": NHAN_MOI_BO,
        "nguon": nguon_so_bo(), "dang_dung": dang_dung,
    }


def mo_ta():
    if dung_gpu():
        import torch
        card = f"GPU {torch.cuda.get_device_name(0)} ({vram_gb():.0f}GB)"
    else:
        card = "CPU"
    ram = ram_gb()
    return f"{card}, {nhan_that()} nhân thật" + (f", RAM {ram:.0f}GB" if ram else "")
