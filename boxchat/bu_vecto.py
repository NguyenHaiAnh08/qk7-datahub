"""
bu_vecto.py - Tạo vectơ còn thiếu cho các đoạn đã có trong kho AI, gỡ vectơ thừa. Không đọc lại tài liệu, không sửa chữ.

Dùng khi /ai/health báo vectors_indexed ít hơn total_chunks_indexed (nạp tài liệu lúc Ollama tắt, hoặc kho vectơ không mở được).
TẮT boxchat trước, vì mỗi lúc chỉ một tiến trình được mở kho:  venv\\Scripts\\python.exe bu_vecto.py
"""
import os
import sys

from dotenv import load_dotenv

load_dotenv()

from core.vector_store import HybridVectorStore  # noqa: E402  (đọc biến môi trường lúc nạp)

if __name__ == "__main__":
    store = HybridVectorStore(storage_path=os.getenv("QDRANT_STORAGE_PATH", "./local_storage/qdrant_data"))
    print(f"Trước: {store.get_total_chunks()} đoạn, {store.count_vectors()} vectơ", flush=True)
    try:
        r = store.fill_missing_vectors(on_progress=lambda done, total: print(f"  {done}/{total}", flush=True))
    except RuntimeError as e:
        sys.exit(f"LỖI: {e}")
    print(f"Xong: gỡ {r['removed']}, thêm {r['added']}, còn {r['total']} vectơ", flush=True)
