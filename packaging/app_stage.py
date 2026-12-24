"""Stage the shipped app folder: compiled bytecode, no source but the app.py starter.
Dựng thư mục app để giao: bytecode đã biên dịch, không có mã nguồn ngoài app.py khởi động.

Used by release.py (update package) and installer/build.py (full installer), so both ship the same files.
release.py (gói cập nhật) và installer/build.py (bộ cài đầy đủ) cùng dùng, nên hai gói giao cùng một bộ tệp.
Bytecode can still be decompiled; this keeps source text and comments out, it does not protect the code.
Bytecode vẫn dịch ngược được; việc này chỉ không giao văn bản mã nguồn và comment, không bảo vệ được mã.
"""
import importlib.util
import os
from pathlib import Path
import py_compile
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
STAGE = ROOT / "packaging" / "installer" / "build-app"
# App code and assets only, never build tools, tests or data. / Chỉ mã và tài nguyên app, không công cụ build, test hay dữ liệu.
BUILD_ONLY = {"tests", "tools", "packaging", ".venv", ".claude", ".archify", "data", "updates", "__pycache__",
              "build-exe", "build-setup", "build-app", "docs"}
SKIP_FILES = {"vision_backup.py"}
EXTRA = ("Luong2_Truy_Van/LUAT_TRA_LOI.txt",)
LAUNCHER = "TroLyTriThucSo.exe"
STARTER = "app.py"
MAIN = "app_main.pyc"


def _git(*args):
    return subprocess.run(["git", *args], cwd=ROOT, check=True, capture_output=True).stdout.decode("utf-8")


def _is_app(name):
    parts = name.split("/")
    return not (parts[0].startswith(".") or any(p in BUILD_ONLY for p in parts) or parts[-1] in SKIP_FILES)


def app_files():
    """(name, source path) of shipped code and assets; only files git tracks. / Mã và tài nguyên giao đi; chỉ tệp git theo dõi."""
    tracked = filter(None, _git("ls-files", "-z", "--", "*.py", "web/*").split("\0"))
    files = [(name, ROOT / name) for name in sorted(tracked) if _is_app(name)]
    return files + [(name, ROOT / name) for name in EXTRA]


def legacy_sources():
    """Every app source path any earlier version could have installed. / Mọi tệp mã nguồn app mà bản trước có thể đã cài."""
    added = _git("log", "--no-renames", "--diff-filter=A", "--name-only", "--pretty=format:", "HEAD", "--", "*.py")
    names = {n for n in added.splitlines() if n.endswith(".py")} | {n for n, _ in app_files() if n.endswith(".py")}
    return sorted(n for n in names if _is_app(n) and n != STARTER)


def runtime_magic(python):
    """Bytecode magic of the interpreter that will run the app. / Magic bytecode của Python sẽ chạy app."""
    code = "import importlib.util,sys;sys.stdout.write(importlib.util.MAGIC_NUMBER.hex())"
    return subprocess.run([str(python), "-I", "-c", code], check=True, capture_output=True, text=True).stdout.strip()


def _compile(source, target, name):
    # dfile drops this machine's path from the bytecode; no -O, so asserts and docstrings stay.
    # dfile bỏ đường dẫn máy này khỏi bytecode; không dùng -O nên giữ assert và docstring.
    target.parent.mkdir(parents=True, exist_ok=True)
    py_compile.compile(str(source), cfile=str(target), dfile=name, doraise=True, optimize=0,
                       invalidation_mode=py_compile.PycInvalidationMode.UNCHECKED_HASH)


def _starter(magic, shipped):
    text = (ROOT / "packaging" / "app_bootstrap.py").read_text(encoding="utf-8")
    for line, value in (("MAGIC = None", magic), ("LEGACY = ()", tuple(legacy_sources())), ("SHIPPED = ()", tuple(shipped))):
        assert text.count(line) == 1, line
        text = text.replace(line, line.split(" = ")[0] + " = " + repr(value), 1)
    return text


def verify(folder):
    """Stop the build if any source but the starter, or a __pycache__, is staged. / Dừng nếu lọt mã nguồn hay __pycache__."""
    leaked = sorted(str(p.relative_to(folder)) for p in Path(folder).rglob("*")
                    if (p.suffix.lower() in (".py", ".pyw") and p.relative_to(folder).as_posix() != STARTER)
                    or p.name == "__pycache__")
    if leaked:
        raise SystemExit("Mã nguồn lọt vào gói: " + ", ".join(leaked[:10]))


def stage(target=STAGE, runtime_python=None, version=None):
    """Write the shipped app folder; returns it. / Ghi thư mục app sẽ giao; trả về thư mục đó."""
    magic = importlib.util.MAGIC_NUMBER.hex()
    if sys.version_info[:2] != (3, 13):
        raise SystemExit("Biên dịch bằng Python 3.13 như runtime đóng gói.")
    if runtime_python is not None and runtime_magic(runtime_python) != magic:
        raise SystemExit(f"Python biên dịch khác Python đóng gói ({runtime_python}).")
    target = Path(target)
    if target.is_symlink() or (hasattr(os.path, "isjunction") and os.path.isjunction(target)):
        raise SystemExit(f"{target} là liên kết; không dựng vào đó.")
    shutil.rmtree(target, ignore_errors=True)
    target.mkdir(parents=True)
    shipped = []
    for name, source in app_files():
        if name == STARTER:
            _compile(source, target / MAIN, name)
        elif name.endswith(".py"):
            compiled = name[:-3] + ".pyc"
            _compile(source, target.joinpath(*compiled.split("/")), name)
            shipped.append(compiled)
        else:
            (target / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target / name)
    (target / STARTER).write_text(_starter(magic, [MAIN, *shipped]), encoding="utf-8")
    version = version or (ROOT / "packaging" / "VERSION").read_text(encoding="utf-8").strip()
    (target / "VERSION").write_text(version + "\n", encoding="utf-8")
    if (ROOT / LAUNCHER).is_file():
        shutil.copy2(ROOT / LAUNCHER, target / LAUNCHER)
    for path in target.rglob("*.pyc"):
        if path.read_bytes()[:4].hex() != magic:
            raise SystemExit(f"Magic bytecode sai ở {path}.")
    verify(target)
    return target
