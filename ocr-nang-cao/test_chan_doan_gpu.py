"""Thử chẩn đoán GPU (thiet_bi.chan_doan_gpu) bằng card và torch giả, không cần máy có GPU.
Chạy trong thư mục ocr-nang-cao:  venv\\Scripts\\python.exe test_chan_doan_gpu.py"""
import os
import sys
import types

import thiet_bi

ok = True


def kiem(ten, dung):
    global ok
    print(("ĐẠT  " if dung else "LỖI  ") + ten)
    ok = ok and bool(dung)


def torch_gia(cuda_ok, ban_cuda):
    m = types.SimpleNamespace()
    m.cuda = types.SimpleNamespace(is_available=lambda: cuda_ok)
    m.version = types.SimpleNamespace(cuda=ban_cuda)
    return m


def chay(card, torch_mod, loi=None, onnx_cuda=True, env_cpu=False):
    thiet_bi._nvidia_smi = lambda: card
    thiet_bi._thu_torch = lambda: (torch_mod, loi)
    thiet_bi._onnx_co_cuda = lambda: onnx_cuda
    thiet_bi.dung_gpu = lambda: bool(torch_mod and torch_mod.cuda.is_available() and not env_cpu)
    if env_cpu:
        os.environ["OCR_THIET_BI"] = "cpu"
    else:
        os.environ.pop("OCR_THIET_BI", None)
    return thiet_bi.chan_doan_gpu(lam_moi=True)


GTX = ("NVIDIA GeForce GTX 1650", "560.94", 4096)

r = chay(None, torch_gia(False, None))
kiem("không có card NVIDIA: không báo gì", r["van_de"] is None and r["card"] is None)

r = chay(GTX, torch_gia(False, None))
kiem("có card, torch bản CPU: báo và chỉ cai-gpu.bat", r["van_de"] and "bản chỉ chạy CPU" in r["van_de"] and "cai-gpu.bat" in r["cach_sua"])
kiem("tên card và VRAM được ghi", r["card"] == "NVIDIA GeForce GTX 1650" and r["vram_mb"] == 4096)

r = chay(GTX, None, loi="ModuleNotFoundError: No module named 'torch.torch_version'")
kiem("torch hỏng (lỗi như máy chủ tạm): nêu lý do và cách gỡ sạch", r["van_de"] and "torch_version" in r["van_de"] and "gỡ sạch" in r["cach_sua"])

r = chay(GTX, torch_gia(False, "12.6"))
kiem("torch có CUDA nhưng không dùng được: báo trình điều khiển", r["van_de"] and "trình điều khiển" in r["van_de"])

r = chay(GTX, torch_gia(True, "12.6"), onnx_cuda=False)
kiem("torch dùng GPU, onnxruntime chỉ CPU: báo onnxruntime-gpu", r["van_de"] and "onnxruntime" in r["van_de"] and "onnxruntime-gpu" in r["cach_sua"])

r = chay(GTX, torch_gia(True, "12.6"))
kiem("đủ GPU: không báo gì", r["van_de"] is None and r["dang_dung"] is True)

r = chay(GTX, torch_gia(True, "12.6"), env_cpu=True)
kiem("OCR_THIET_BI=cpu: nói rõ do biến môi trường", r["van_de"] and "OCR_THIET_BI" in r["van_de"])
os.environ.pop("OCR_THIET_BI", None)

sys.exit(0 if ok else 1)
