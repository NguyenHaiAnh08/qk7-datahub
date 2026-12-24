"""Find an app module file whether it ships as source or as compiled bytecode.
Tìm tệp module của app dù được giao dạng mã nguồn hay bytecode đã biên dịch.

Installed builds carry only `name.pyc` beside where `name.py` would be; a checkout has the `.py`.
Bản cài chỉ có `name.pyc` ở đúng chỗ của `name.py`; bản mã nguồn khi phát triển có `.py`.
"""
from pathlib import Path


def code_file(path):
    """`x.py` if present, else `x.pyc` if present, else `x.py` unchanged. / `x.py` nếu có, không thì `x.pyc`, không thì giữ `x.py`."""
    path = Path(path)
    compiled = path.with_suffix(".pyc")
    return compiled if not path.is_file() and compiled.is_file() else path
