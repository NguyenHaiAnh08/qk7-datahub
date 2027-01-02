@echo off
rem Cai thu vien chay GPU NVIDIA cho OCR nang cao. Can mang Internet. Dong dich vu OCR nang cao truoc khi chay.
rem   cai-gpu.bat          card doi GTX 10xx den RTX 40xx (CUDA 12.6)
rem   cai-gpu.bat cu128    card Blackwell / RTX 50xx (CUDA 12.8)
rem   cai-gpu.bat cpu      quay lai ban chi dung CPU
setlocal
cd /d "%~dp0..\ocr-nang-cao"
set PY=venv\Scripts\python.exe
if not exist %PY% (
  echo Chua cai dat. Chay setup\ocr-nang-cao-setup.bat truoc.
  exit /b 1
)
set CU=%1
if "%CU%"=="" set CU=cu126
if /i "%CU%"=="cpu" goto VE_CPU

set TORCH=2.14.1
if /i "%CU%"=="cu128" set TORCH=2.11.0

nvidia-smi >nul 2>&1
if errorlevel 1 (
  echo Khong thay card NVIDIA hoac chua cai trinh dieu khien. Dung lai, khong thay doi gi.
  exit /b 1
)
nvidia-smi --query-gpu=name,driver_version,memory.total --format=csv
%PY% -m pip install torch==%TORCH%+%CU% --index-url https://download.pytorch.org/whl/%CU%
if errorlevel 1 goto LOI
rem hai goi onnxruntime dung chung thu muc: phai go ban CPU truoc
%PY% -m pip uninstall -y onnxruntime onnxruntime-gpu
%PY% -m pip install onnxruntime-gpu==1.26.0
if errorlevel 1 goto LOI
%PY% -c "import torch,onnxruntime as o; print('GPU:', torch.cuda.is_available()); print('onnxruntime:', o.get_available_providers()); import thiet_bi; print(thiet_bi.mo_ta(), '- so bo doc:', thiet_bi.so_bo_doc())"
echo.
echo Xong. Mo lai dich vu OCR nang cao.
exit /b 0

:VE_CPU
%PY% -m pip uninstall -y onnxruntime-gpu onnxruntime
%PY% -m pip install torch==2.15.0+cpu --index-url https://download.pytorch.org/whl/cpu
if errorlevel 1 goto LOI
%PY% -m pip install onnxruntime==1.32.0
if errorlevel 1 goto LOI
echo Da quay lai ban CPU.
exit /b 0

:LOI
echo.
echo CAI THAT BAI. Chay "cai-gpu.bat cpu" de quay lai ban cu.
exit /b 1
