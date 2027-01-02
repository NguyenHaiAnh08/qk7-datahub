"""
test_qdrant_safety.py — Kiểm tra self-healing Qdrant KHÔNG phá dữ liệu.
"""
import os
import shutil
import pytest
import threading
import time
from pathlib import Path


def test_kho_dang_bi_giu_that_thi_khong_mo(tmp_path):
    """Một boxchat khác đang giữ kho: không mở vectơ, tìm từ khoá vẫn chạy, bản kia không bị ảnh hưởng."""
    from core.vector_store import HybridVectorStore
    first = HybridVectorStore(storage_path=str(tmp_path))
    second = HybridVectorStore(storage_path=str(tmp_path))
    assert first.qdrant_client is not None
    assert second.qdrant_client is None
    assert second.count_vectors() is None
    first.qdrant_client.close()


def test_lock_con_lai_khong_chan(tmp_path):
    """Tệp .lock còn lại từ lần chạy trước không ai giữ: vẫn mở được, mở đi mở lại nhiều lần."""
    from core.vector_store import HybridVectorStore
    (tmp_path / ".lock").write_text("stale_lock")
    for _ in range(3):
        store = HybridVectorStore(storage_path=str(tmp_path))
        assert store.qdrant_client is not None
        store.qdrant_client.close()


def test_tien_trinh_me_cung_ten_khong_bi_coi_la_boxchat_khac(tmp_path):
    """python.exe của venv là tiến trình mẹ cũng chạy "main.py": từng bị nhầm là boxchat khác nên mất vectơ."""
    import subprocess
    import sys
    root = Path(__file__).resolve().parent
    script = tmp_path / "main.py"
    script.write_text(
        "import sys; sys.path.insert(0, sys.argv[1])\n"
        "from core.vector_store import HybridVectorStore\n"
        "s = HybridVectorStore(storage_path=sys.argv[2]); print('MO_DUOC' if s.qdrant_client else 'KHONG'); s.qdrant_client and s.qdrant_client.close()\n",
        encoding="utf-8")
    kho = tmp_path / "kho"
    kho.mkdir()
    (kho / ".lock").write_text("tmp lock file")
    out = subprocess.run([sys.executable, str(script), str(root), str(kho)], capture_output=True, text=True, timeout=60)
    assert "MO_DUOC" in out.stdout, out.stdout + out.stderr


def test_ollama_ban_thi_thu_lai_va_ghi_log(tmp_path, monkeypatch, capsys):
    """503 (đang nạp model, đầy hàng chờ): thử lại; vẫn bận thì trả None và ghi log chứ không im lặng."""
    from core import vector_store as vs

    class Resp:
        def __init__(self, code):
            self.status_code, self.text = code, "server busy"

        def json(self):
            return {"embeddings": [[0.1] * 1024]}

    store = vs.HybridVectorStore(storage_path=str(tmp_path))
    monkeypatch.setattr("time.sleep", lambda s: None)
    codes = [503, 200]
    monkeypatch.setattr(vs.requests, "post", lambda *a, **k: Resp(codes.pop(0)))
    assert len(store._get_embeddings(["x"])) == 1
    monkeypatch.setattr(vs.requests, "post", lambda *a, **k: Resp(503))
    assert store._get_embeddings(["x"]) is None
    assert "mã 503" in capsys.readouterr().out
    store.qdrant_client.close()


def test_bu_vecto(tmp_path, monkeypatch):
    """Nạp lúc Ollama tắt thì chỉ có chữ; bù sau thì đủ vectơ, vectơ thừa bị gỡ, chạy lại không làm thêm gì."""
    from core.vector_store import HybridVectorStore
    store = HybridVectorStore(storage_path=str(tmp_path))
    chunks = [{"chunk_id": f"A_{i}", "file_id": "A", "text": f"đoạn {i}", "page": 1, "security_level_id": 3} for i in range(5)]
    monkeypatch.setattr(store, "_get_embeddings", lambda texts, keep_alive=None: None)
    store.add_chunks(chunks)
    assert (store.get_total_chunks(), store.count_vectors()) == (5, 0)
    with pytest.raises(RuntimeError):
        store.fill_missing_vectors()
    monkeypatch.setattr(store, "_get_embeddings", lambda texts, keep_alive=None: [[1.0] + [0.0] * 1023 for _ in texts])
    assert store.fill_missing_vectors(batch_size=2) == {"removed": 0, "added": 5, "total": 5}
    assert store.fill_missing_vectors() == {"removed": 0, "added": 0, "total": 5}
    points, _ = store.qdrant_client.scroll(store.COLLECTION_NAME, limit=10)
    assert {p.payload["security_level_id"] for p in points} == {3}  # cấp mật đi theo vectơ
    store.chunks.delete_file("A")
    assert store.fill_missing_vectors() == {"removed": 5, "added": 0, "total": 0}
    store.qdrant_client.close()



