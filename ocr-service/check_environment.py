#!/usr/bin/env python3
"""
QK7 DataHub - Script kiểm tra môi trường OCR Microservice
Kiểm tra chi tiết:
  1. Phiên bản Python và đường dẫn runtime
  2. Trạng thái PyTorch (torch, CUDA)
  3. Trạng thái PaddleOCR, PaddlePaddle, VietOCR
  4. Trọng số cục bộ (model_weight/)
"""

import os
import sys
import platform

# Đảm bảo UTF-8 encoding trên Windows console (tránh cp1252 UnicodeEncodeError)
if sys.platform == "win32":
    try:
        reconfig_out = getattr(sys.stdout, "reconfigure", None)
        if callable(reconfig_out):
            reconfig_out(encoding="utf-8", errors="replace")
        reconfig_err = getattr(sys.stderr, "reconfigure", None)
        if callable(reconfig_err):
            reconfig_err(encoding="utf-8", errors="replace")
    except Exception:
        pass


def print_banner(title: str):
    print("\n" + "=" * 65)
    print(f"  {title}")
    print("=" * 65)


def check_python():
    print_banner("1. MÔI TRƯỜNG PYTHON RUNTIME")
    print(f"  • Hệ điều hành      : {platform.system()} {platform.release()} ({platform.machine()})")
    print(f"  • Phiên bản Python  : {platform.python_version()}")
    print(f"  • Đường dẫn Python  : {sys.executable}")
    is_venv = hasattr(sys, "real_prefix") or (hasattr(sys, "base_prefix") and sys.base_prefix != sys.prefix)
    print(f"  • Virtual Environment: {'Đang chạy trong venv' if is_venv else 'Chạy bằng Python toàn cục (Global)'}")


def check_torch():
    print_banner("2. KIỂM TRA PYTORCH (VIETOCR CẦN)")
    try:
        import torch  # pyright: ignore[reportMissingImports] # type: ignore
        print(f"  [OK] PyTorch đã cài đặt: phiên bản {torch.__version__}")
        cuda_avail = torch.cuda.is_available()
        print(f"  • CUDA khả dụng     : {cuda_avail}")
        if cuda_avail:
            print(f"  • Thiết bị GPU      : {torch.cuda.get_device_name(0)}")
            print(f"  • Số lượng GPU      : {torch.cuda.device_count()}")
        else:
            print("  • Chế độ vận hành   : CPU (phù hợp máy không có NVIDIA GPU)")
        return True
    except ImportError:
        print("  [CHƯA CÀI ĐẶT] ❌ Chưa tìm thấy thư viện 'torch' trong môi trường này.")
        print("  👉 Khắc phục: chạy setup.bat trong thư mục ocr-service.")
        return False


def check_paddle_stack():
    print_banner("3. KIỂM TRA HYBRID PADDLEOCR + VIETOCR STACK (CUDA 11.8 & QUỐC NGỮ)")
    all_ok = True
    for pkg_name, desc in [
        ("paddle", "PaddlePaddle Deep Learning Engine"),
        ("paddleocr", "PaddleOCR Layout & Detection Engine"),
        ("vietocr", "VietOCR 229-Char Vietnamese Recognition Engine"),
    ]:
        try:
            mod = __import__(pkg_name)
            ver = getattr(mod, "__version__", "đã cài")
            print(f"  [OK] {pkg_name:<16}: v{ver:<10} ({desc})")
            if pkg_name == "paddle":
                cuda_compiled = mod.device.is_compiled_with_cuda()
                gpu_count = mod.device.cuda.device_count() if cuda_compiled else 0
                print(f"  • Paddle CUDA       : {'Có (GPU count: ' + str(gpu_count) + ')' if cuda_compiled and gpu_count > 0 else 'CPU only'}")
        except ImportError:
            print(f"  [THIẾU] ⚠️ {pkg_name:<14}: Chưa cài đặt ({desc})")
            all_ok = False
    return all_ok


def check_model_weights():
    print_banner("4. KIỂM TRA TRỌNG SỐ CỤC BỘ")
    base = os.path.join(os.path.dirname(os.path.abspath(__file__)), "model_weight")
    paddle = os.path.join(base, "paddleocr", "paddlex_cache", "official_models")
    all_ok = True
    for name, path in [
        ("PP-OCRv5_mobile_det", os.path.join(paddle, "PP-OCRv5_mobile_det")),
        ("latin_PP-OCRv5_mobile_rec", os.path.join(paddle, "latin_PP-OCRv5_mobile_rec")),
        ("VietOCR (vgg_seq2seq.pth)", os.path.join(base, "vietocr", "vgg_seq2seq.pth")),
        ("VietOCR (vgg_seq2seq.yml)", os.path.join(base, "vietocr", "vgg_seq2seq.yml")),
    ]:
        ok = os.path.exists(path)
        print(f"  • {name:<28}: {'Có [OK]' if ok else 'Thiếu'}")
        all_ok = all_ok and ok
    return all_ok


def main():
    print_banner("QK7 DATAHUB - KIỂM TRA MÔI TRƯỜNG OCR MICROSERVICE")
    check_python()
    results = [check_torch(), check_paddle_stack(), check_model_weights()]

    print_banner("TỔNG KẾT")
    print("  🟢 SẴN SÀNG" if all(results) else "  🔴 CÒN THIẾU, xem các mục phía trên")
    print("=" * 65 + "\n")


if __name__ == "__main__":
    main()

