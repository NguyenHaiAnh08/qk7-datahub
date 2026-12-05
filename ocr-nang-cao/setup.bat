@echo off
cd /d "%~dp0"
if not exist venv python -m venv venv || exit /b 1
venv\Scripts\python.exe -m pip install -r requirements.txt
