"""Any change to the answer path's code starts a fresh answer cache (no replay of answers older checks let through).
Mọi thay đổi mã của luồng trả lời dùng cache mới (không phát lại câu trả lời mà luật kiểm cũ đã cho qua)."""
import hashlib
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Luong2_Truy_Van"))

import answer_code  # noqa: E402


def code_print(monkeypatch, folder):
    monkeypatch.setattr(answer_code, "HERE", folder)
    monkeypatch.setattr(answer_code, "EXTRA", ())
    answer_code.fingerprint.cache_clear()
    try:
        return answer_code.fingerprint()
    finally:
        answer_code.fingerprint.cache_clear()


def test_a_changed_check_changes_the_cache_key(tmp_path, monkeypatch):
    (tmp_path / "query_plan.py").write_bytes(b"def check():\n    return True\n")
    before = code_print(monkeypatch, tmp_path)
    assert code_print(monkeypatch, tmp_path) == before
    (tmp_path / "query_plan.py").write_bytes(b"def check():\n    return False\n")
    assert code_print(monkeypatch, tmp_path) != before
    # A new rule file counts too. / Tệp luật mới cũng được tính.
    (tmp_path / "query_plan.py").write_bytes(b"def check():\n    return True\n")
    (tmp_path / "role_binding.py").write_bytes(b"RULE = 1\n")
    assert code_print(monkeypatch, tmp_path) != before


def test_line_endings_alone_keep_the_key(tmp_path, monkeypatch):
    (tmp_path / "a.py").write_bytes(b"x = 1\ny = 2\n")
    unix = code_print(monkeypatch, tmp_path)
    (tmp_path / "a.py").write_bytes(b"x = 1\r\ny = 2\r\n")
    assert code_print(monkeypatch, tmp_path) == unix


def test_the_answer_cache_key_carries_the_code_print():
    source = (ROOT / "Luong2_Truy_Van" / "hoi.py").read_text(encoding="utf-8")
    assert "answer_code()" in source and "rag-field-search-v14" not in source


def test_a_build_without_sources_never_shares_an_empty_key(tmp_path, monkeypatch):
    empty = hashlib.sha256().hexdigest()
    first, second = code_print(monkeypatch, tmp_path), code_print(monkeypatch, tmp_path)
    assert empty not in (first, second) and first != second
    # Bytecode alone is hashed like sources. / Chỉ có bytecode thì băm như mã nguồn.
    (tmp_path / "__pycache__").mkdir()
    (tmp_path / "__pycache__" / "query_plan.cpython-312.pyc").write_bytes(b"\x00code-a")
    compiled = code_print(monkeypatch, tmp_path)
    assert compiled == code_print(monkeypatch, tmp_path) and compiled != empty
    (tmp_path / "__pycache__" / "query_plan.cpython-312.pyc").write_bytes(b"\x00code-b")
    assert code_print(monkeypatch, tmp_path) != compiled
