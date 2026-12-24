"""Fingerprint of the code that builds and checks answers, part of every answer cache key.
Dấu vân tay của mã dựng và kiểm chứng câu trả lời, nằm trong mọi khóa cache câu trả lời.

A hand-kept version string ("v14") is forgotten when a check changes, and a cached answer the new checks would reject
is then replayed. Hashing the source makes any change to the answer path start a fresh cache.
Chuỗi phiên bản ghi tay ("v14") dễ bị quên tăng khi đổi luật kiểm, và câu trả lời cũ mà luật mới sẽ loại lại được phát
lại từ cache. Băm mã nguồn khiến mọi thay đổi trên luồng trả lời dùng cache mới.
"""
from functools import lru_cache
import hashlib
from pathlib import Path
import secrets

HERE = Path(__file__).resolve().parent
# The answer path: query code here, plus the claim protocol the generator is held to.
# Luồng trả lời: mã truy vấn ở đây, cùng giao thức ý mà model sinh câu phải theo.
# Installed builds carry the .pyc only. / Bản cài chỉ có tệp .pyc.
EXTRA = tuple(next((p for p in (path, path.with_suffix(".pyc")) if p.is_file()), path)
              for path in (HERE.parent / "model_services" / "gguf_claim_protocol.py",))


@lru_cache(maxsize=1)
def fingerprint():
    """SHA-256 over the answer path's Python sources, read once per process.
    SHA-256 trên mã Python của luồng trả lời, đọc một lần mỗi tiến trình."""
    # A build shipped without sources still has its bytecode; one with neither gets a key of its own each run, so an
    # empty hash never lets every such build share, and replay, one cache.
    # Bản đóng gói không có mã nguồn vẫn còn bytecode; bản không có cả hai nhận khóa riêng mỗi lần chạy, để băm rỗng
    # không bao giờ khiến mọi bản như vậy dùng chung và phát lại một cache.
    sources = sorted(HERE.glob("*.py")) or sorted(HERE.glob("*.pyc")) or sorted(HERE.glob("__pycache__/*.pyc"))
    if not sources:
        return "unhashed-" + secrets.token_hex(16)
    digest = hashlib.sha256()
    for path in sources + [path for path in EXTRA if path.is_file()]:
        # Line endings differ between checkouts, not the code. / Kiểu xuống dòng khác nhau giữa bản checkout, mã thì không.
        digest.update(path.name.encode() + b"\0" + path.read_bytes().replace(b"\r\n", b"\n") + b"\0")
    return digest.hexdigest()
