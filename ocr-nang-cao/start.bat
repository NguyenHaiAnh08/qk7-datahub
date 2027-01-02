@echo off
title QK7 OCR nang cao
cd /d "%~dp0"
if not exist venv\Scripts\python.exe (
  echo Chua cai dat. Chay setup\ocr-nang-cao-setup.bat truoc.
  exit /b 1
)
venv\Scripts\python.exe dich_vu.py
