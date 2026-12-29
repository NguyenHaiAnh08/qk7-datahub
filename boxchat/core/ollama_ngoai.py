"""
ollama_ngoai.py - Ollama đặt ngoài mạng của đơn vị (Kaggle qua đường hầm, máy thuê) thì nội dung Cấp 3-5 không được gửi sang đó.
Trong mạng: máy này, dải IP riêng, tên không có dấu chấm, đuôi .local/.lan/.internal. Máy chủ AI nội bộ mang tên miền riêng
thì đặt OLLAMA_NOI_BO=1. Cùng quy tắc ở backend/src/ollama-ngoai.js: sửa một bên thì sửa cả hai.
"""
import os
import re
from urllib.parse import urlparse

_TRONG_MANG = re.compile(
    r"^(localhost|0\.0\.0\.0|127(\.\d+){3}|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2}|::1"
    r"|[a-z0-9_-]+|[a-z0-9_.-]+\.(local|lan|internal))$", re.IGNORECASE)


def ollama_ngoai(url: str) -> bool:
    if os.getenv("OLLAMA_NOI_BO", "").strip().lower() in ("1", "true", "on"):
        return False
    if not url:
        return False
    try:
        host = urlparse(url).hostname
    except ValueError:
        return True
    return not (host and _TRONG_MANG.match(host))
