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


def _nvidia_smi():
    """(tên card, phiên bản trình điều khiển, VRAM MB) theo nvidia-smi; None nếu không có lệnh hoặc không thấy card.
    Dò bằng phần cứng thật, không phụ thuộc torch (torch bản CPU vẫn thấy card ở đây)."""
    import shutil
    import subprocess

    exe = shutil.which("nvidia-smi")
    if not exe:
        return None
    try:
        ra = subprocess.run([exe, "--query-gpu=name,driver_version,memory.total", "--format=csv,noheader,nounits"],
                            capture_output=True, text=True, timeout=6, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        dong = next((d for d in ra.stdout.splitlines() if d.strip()), "")
        phan = [p.strip() for p in dong.split(",")]
        if ra.returncode != 0 or len(phan) < 3:
            return None
        return phan[0], phan[1], int(float(phan[2]))
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def _thu_torch():
    """(module torch, None) hoặc (None, mô tả lỗi) khi torch thiếu hoặc cài hỏng."""
    try:
        import torch

        return torch, None
    except Exception as e:  # cài dở dang báo ModuleNotFoundError, thiếu DLL báo OSError...
        return None, f"{type(e).__name__}: {str(e)[:160]}"


def _onnx_co_cuda():
    try:
        import onnxruntime

        return "CUDAExecutionProvider" in onnxruntime.get_available_providers()
    except Exception:
        return False


_chan_doan = None


def chan_doan_gpu(lam_moi=False):
    """Vì sao máy có card NVIDIA mà OCR chưa dùng GPU. van_de None = không có gì cần báo (đang dùng GPU, hoặc máy không có card).
    Kết quả nhớ trong tiến trình: cài lại thư viện thì khởi động lại OCR nâng cao."""
    global _chan_doan
    if _chan_doan is not None and not lam_moi:
        return _chan_doan
    card = _nvidia_smi()
    ra = {"card": card[0] if card else None, "driver": card[1] if card else None, "vram_mb": card[2] if card else None,
          "dang_dung": dung_gpu(), "van_de": None, "cach_sua": None}
    if card:
        torch, loi = _thu_torch()
        if os.environ.get("OCR_THIET_BI", "auto").strip().lower() == "cpu":
            ra["van_de"] = "Biến OCR_THIET_BI=cpu đang ép OCR chạy bằng CPU"
            ra["cach_sua"] = "Bỏ biến OCR_THIET_BI rồi khởi động lại OCR nâng cao"
        elif torch is None:
            ra["van_de"] = f"Máy có card NVIDIA nhưng torch trong venv bị hỏng hoặc thiếu ({loi})"
            ra["cach_sua"] = "Tắt OCR nâng cao, gỡ sạch thư mục torch trong venv rồi chạy setup\\cai-gpu.bat"
        elif not torch.cuda.is_available():
            if getattr(torch.version, "cuda", None) is None:
                ra["van_de"] = "Máy có card NVIDIA nhưng torch trong venv là bản chỉ chạy CPU"
                ra["cach_sua"] = "Tắt OCR nâng cao rồi chạy setup\\cai-gpu.bat (cai-gpu.bat cu128 cho card RTX 50xx)"
            else:
                ra["van_de"] = "torch có CUDA nhưng không dùng được card (trình điều khiển NVIDIA quá cũ hoặc lỗi)"
                ra["cach_sua"] = "Cập nhật trình điều khiển NVIDIA, khởi động lại máy rồi khởi động lại OCR nâng cao"
        elif not _onnx_co_cuda():
            ra["van_de"] = "torch dùng được GPU nhưng onnxruntime chỉ có CPU: model nhận dạng chữ vẫn chạy bằng CPU"
            ra["cach_sua"] = "Tắt OCR nâng cao rồi chạy setup\\cai-gpu.bat (gỡ onnxruntime, cài onnxruntime-gpu)"
    _chan_doan = ra
    return ra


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
        "nguon": nguon_so_bo(), "dang_dung": dang_dung, "gpu_chan_doan": chan_doan_gpu(),
    }


def mo_ta():
    if dung_gpu():
        import torch
        card = f"GPU {torch.cuda.get_device_name(0)} ({vram_gb():.0f}GB)"
    else:
        card = "CPU"
    ram = ram_gb()
    return f"{card}, {nhan_that()} nhân thật" + (f", RAM {ram:.0f}GB" if ram else "")
