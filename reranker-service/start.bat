@echo off
title QK7 Reranker
cd /d "%~dp0"
rem Model: RERANKER_MODEL_DIR, mac dinh la ..\..\models\bge-reranker-v2-m3-int8 (canh thu muc du an)
set "PY=%LOCALAPPDATA%\Programs\Python\Python313\python.exe"
if not exist "%PY%" set "PY=python"
"%PY%" -I -X utf8 "%~dp0server.py"
