@echo off
chcp 65001 >nul
title QK7 DataHub - OCR Service (:8002)
cd /d "%~dp0"

REM --- Tu dong bo sung Python 3.13 va Ccache vao PATH ---
if exist "%LOCALAPPDATA%\Programs\Python\Python313\python.exe" (
    set "PATH=%LOCALAPPDATA%\Programs\Python\Python313;%LOCALAPPDATA%\Programs\Python\Python313\Scripts;%PATH%"
)
if exist "%LOCALAPPDATA%\Microsoft\WinGet\Links" (
    set "PATH=%LOCALAPPDATA%\Microsoft\WinGet\Links;%PATH%"
)

echo ==========================================
echo   QK7 DataHub - OCR 
echo   Engine: MonkeyOCRv2 / PaddleOCR
echo   Port  : 8002
echo ==========================================
echo.

REM --- 1. Kiem tra va kich hoat moi truong Python ---
set "PYTHON_EXE=python"

REM Kiem tra xem co Conda env 'MonkeyOCRv2Parsing' khong
where conda >nul 2>&1
if %ERRORLEVEL% equ 0 (
    call conda activate MonkeyOCRv2Parsing >nul 2>&1
    if %ERRORLEVEL% equ 0 (
        echo [OK] Da kich hoat Conda env: MonkeyOCRv2Parsing
        set "PYTHON_EXE=python"
        goto :env_ready
    )
)

REM Kiem tra thu muc venv cuc bo
if exist "%~dp0venv\Scripts\python.exe" (
    echo [OK] Su dung virtualenv cuc bo: %~dp0venv
    set "PYTHON_EXE=%~dp0venv\Scripts\python.exe"
    set "PATH=%~dp0venv\Scripts;%PATH%"
    goto :env_ready
)

echo [INFO] Su dung Python mac dinh tren he thong.

:env_ready

REM --- 2. Xac dinh cong OCR (tranh bi PORT=8000 tu .env root ghi de) ---
if not defined PORT_OCR set "PORT_OCR=8002"
set "OCR_PORT=%PORT_OCR%"
set "PORT=%PORT_OCR%"

REM --- 3. Giai phong port OCR neu bi chiem ---
echo.
echo [1/3] Kiem tra va giai phong port %PORT%...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
    "try { $pids = (Get-NetTCPConnection -LocalPort %PORT% -ErrorAction SilentlyContinue).OwningProcess | Where-Object { $_ -gt 0 } | Select-Object -Unique; if ($pids) { Write-Host ('[CANH BAO] Port %PORT% dang bi chiem boi PID: ' + ($pids -join ', ') + '. Dang giai phong...'); Stop-Process -Id $pids -Force -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 800; Write-Host '[OK] Da giai phong port %PORT%.' } else { Write-Host '[OK] Port %PORT% san sang.' } } catch { Write-Host '[OK] Port %PORT% san sang.' }; exit 0"

REM --- 4. Cau hinh engine va tham so ---
echo.
echo [2/3] Cau hinh OCR Engine...

REM Air-Gapped Offline Environment: Triet tieu moi request ra ngoai Internet
set "HF_HUB_OFFLINE=1"
set "TRANSFORMERS_OFFLINE=1"
set "HF_DATASETS_OFFLINE=1"
set "HF_HUB_VERBOSITY=debug"
set "HF_HUB_DISABLE_TELEMETRY=1"
set "DO_NOT_TRACK=1"
set "DISABLE_TELEMETRY=1"
set "SCARF_NO_ANALYTICS=1"
set "ANONYMIZED_TELEMETRY=False"

REM --- PaddleOCR & Albumentations offline hardening ---
set "PADDLE_HOME=%~dp0model_weight\paddleocr"
set "PADDLEOCR_HOME=%~dp0model_weight\paddleocr"
set "PADDLE_PDX_CACHE_HOME=%~dp0model_weight\paddleocr\paddlex_cache"
set "PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK=True"
set "DISABLE_PADDLE_UPDATE_CHECK=1"
set "NO_ALBUMENTATIONS_UPDATE=1"
set "FLAGS_use_mkldnn=0"
set "GLOG_minloglevel=2"
REM --- Toi uu VRAM cho GPU 4GB (GTX 1650) chay song song Ollama ---
set "FLAGS_allocator_strategy=auto_growth"
set "FLAGS_fraction_of_gpu_memory_to_use=0.25"
if not defined PADDLE_DEVICE set "PADDLE_DEVICE=auto"

REM Uu tien model weight noi bo neu ton tai
if exist "%~dp0model_weight\MonkeyOCRv2-B-Parsing" (
    if not defined MONKEY_MODEL_ID set "MONKEY_MODEL_ID=%~dp0model_weight\MonkeyOCRv2-B-Parsing"
)

REM OCR_ENGINE: "auto"      = thu MonkeyOCRv2 truoc, fallback PaddleOCR
REM             "monkey"    = chi MonkeyOCRv2
REM             "paddleocr" = chi PaddleOCR (hieu nang nhanh hon)
if not defined OCR_ENGINE set "OCR_ENGINE=auto"

REM Device: "cpu"  = Phuong an nhuong 100%% VRAM cho Ollama AI Boxchat,
REM                  chay PaddleOCR PP-OCRv3 sieu nhe tren CPU (~60-400MB RAM, 0MB VRAM)
REM         "auto" = tu dong chon CUDA neu co GPU >= 8GB VRAM, nguoc lai CPU
if not defined MONKEY_DEVICE set "MONKEY_DEVICE=cpu"

echo    OCR_ENGINE   = %OCR_ENGINE%
echo    MONKEY_DEVICE= %MONKEY_DEVICE%
echo    MONKEY_MODEL = %MONKEY_MODEL_ID%
echo    PORT         = %PORT%
if not defined HOST set "HOST=127.0.0.1"
echo    HOST         = %HOST%
echo    OFFLINE_MODE = HF_HUB_OFFLINE=1, TRANSFORMERS_OFFLINE=1, NO_ALBUMENTATIONS_UPDATE=1

REM --- 5. Khoi dong Microservice ---
echo.
echo [3/3] Khoi dong OCR Microservice tren cong %PORT%...
echo -------------------------------------------

"%PYTHON_EXE%" main.py

echo.
echo [EXIT] OCR Service da dung. Ma loi: %ERRORLEVEL%
echo Nhan phim bat ky de dong cua so...
pause >nul
