"""Ollama ngoài mạng: không gửi đoạn cấp 3 trở lên sang model viết và model nhúng. Chạy: python test_ollama_ngoai.py"""
import os
import sys

os.environ.pop("OLLAMA_NOI_BO", None)
sys.stdout.reconfigure(encoding="utf-8")

import requests

from core.ollama_ngoai import ollama_ngoai
from core.agent_tutor import AgentTutor
from core.vector_store import HybridVectorStore

for url in ("http://127.0.0.1:11434", "http://192.168.1.5:11434", "http://may-ai:11434", "http://ai.local"):
    assert not ollama_ngoai(url), url
for url in ("https://abc.trycloudflare.com", "http://34.12.1.9:11434", "http://172.32.0.1"):
    assert ollama_ngoai(url), url


def khong_duoc_goi(*a, **k):
    raise AssertionError("đã gửi nội dung cấp 3 ra máy ngoài")


goc = requests.post
requests.post = khong_duoc_goi
try:
    tutor = AgentTutor()
    tutor.ollama_url = "https://abc.trycloudflare.com"
    assert tutor._call_ollama("hỏi", [{"text": "nội dung mật", "security_level_id": 3}], None) is None
finally:
    requests.post = goc

store = HybridVectorStore.__new__(HybridVectorStore)
store.ollama_url = "https://abc.trycloudflare.com"
assert store._duoc_nhung({"security_level_id": 2}) and not store._duoc_nhung({"security_level_id": 3})
store.ollama_url = "http://127.0.0.1:11434"
assert store._duoc_nhung({"security_level_id": 5})
print("Đạt")
