"""Launch WebView2 v4 using the project Python environment. / Mở WebView2 v4 từ môi trường Python của dự án."""
import ctypes
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryFile


def main():
    root = Path(sys.executable).resolve().parent
    bundled = root / "runtime" / "python.exe"
    installed = bundled.is_file()
    python = bundled if installed else root / ".venv" / "Scripts" / "python.exe"
    app = root / "app.py"
    if not app.is_file() or not python.is_file():
        raise RuntimeError("Đặt file EXE trong thư mục Local_PDF_RAG_v4 có app.py và .venv.")

    # PyInstaller DLLs belong to the launcher; child Python uses v4 DLLs. / DLL do PyInstaller giải nén thuộc trình khởi chạy. Python con dùng DLL của v4.
    ctypes.windll.kernel32.SetDllDirectoryW(None)
    env = {**os.environ, "PYTHONUTF8": "1"}
    if installed:
        env["RAG_EXTERNAL_OLLAMA"] = "1"
        env.pop("PYTHONHOME", None)
        env.pop("PYTHONPATH", None)
        env["PYTHONNOUSERSITE"] = "1"
    with TemporaryFile() as log:
        result = subprocess.run(
            [str(python), "-u", str(app), *sys.argv[1:]],
            cwd=root,
            env=env,
            stdout=log,
            stderr=subprocess.STDOUT,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        if result.returncode:
            log.seek(0, os.SEEK_END)
            log.seek(max(0, log.tell() - 4000))
            details = log.read().decode("utf-8", errors="replace").strip()
            raise RuntimeError(details or f"Ứng dụng dừng với mã lỗi {result.returncode}.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError) as error:
        ctypes.windll.user32.MessageBoxW(None, str(error), "Trợ lý văn thư", 0x10)
        sys.exit(1)
