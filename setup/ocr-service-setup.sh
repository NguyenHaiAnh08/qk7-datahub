#!/usr/bin/env bash
# QK7 DataHub - Cai dat OCR (PaddleOCR + VietOCR). Can Internet va Python 3.13.
# Dung GPU: GPU=1 ./setup/ocr-service-setup.sh
set -e
cd "$(dirname "${BASH_SOURCE[0]}")/../ocr-service"

[ -d venv ] || python3 -m venv venv
PY=./venv/bin/python

if [ "${GPU:-0}" = "1" ]; then
    $PY -m pip install paddlepaddle-gpu==3.3.0 -i https://www.paddlepaddle.org.cn/packages/stable/cu118/ --extra-index-url https://pypi.org/simple
else
    $PY -m pip install paddlepaddle==3.3.0
fi
$PY -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
$PY -m pip install -r requirements.txt
$PY check_environment.py
echo "Xong. Khoi dong bang ./start-ocr.sh"
