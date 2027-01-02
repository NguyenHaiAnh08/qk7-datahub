@echo off
chcp 65001 >nul
title QK7 DataHub - Cai dat OCR Service
cd /d "%~dp0..\ocr-service"

echo ==============================================================
echo   QK7 DataHub - Cai dat OCR (PaddleOCR + VietOCR)
echo   Can Internet va Python 3.13
echo ==============================================================
echo.
echo   [1] CPU (may khong co card NVIDIA)
echo   [2] GPU NVIDIA (PaddlePaddle CUDA 11.8)
set "HW=1"
set /p HW="Chon [1-2] (mac dinh 1): "

if not exist venv python -m venv venv || goto :loi
set "PY=%~dp0..\ocr-service\venv\Scripts\python.exe"

if "%HW%"=="2" (
    "%PY%" -m pip install paddlepaddle-gpu==3.3.0 -i https://www.paddlepaddle.org.cn/packages/stable/cu118/ --extra-index-url https://pypi.org/simple || goto :loi
) else (
    "%PY%" -m pip install paddlepaddle==3.3.0 || goto :loi
)
REM PyTorch ban CPU: nhuong VRAM cho Ollama va PaddleOCR
"%PY%" -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu || goto :loi
"%PY%" -m pip install -r requirements.txt || goto :loi

"%PY%" check_environment.py
echo.
echo Xong. Khoi dong bang start-ocr.bat
pause
exit /b 0

:loi
echo.
echo [LOI] Cai dat chua xong. Xem thong bao phia tren.
pause
exit /b 1
