"""site-packages the installer leaves out: build/test tools and unused library stacks.
Các gói site-packages bộ cài bỏ ra: công cụ build/test và các thư viện không dùng tới.

Verified by running the tests and a real ingest + question with these imports blocked:
python dependencies.py --sitecustomize <folder>, then run with PYTHONPATH=<folder> (child processes included).
Kiểm chứng bằng cách chạy test và một lượt nạp + hỏi thật khi chặn các import này (kể cả tiến trình con).
"""
import sys

# Top-level names (folders, modules, .pth/.dist-info prefixes) never shipped. / Tên cấp cao không bao giờ đóng gói.
DROP = (
    # Build and test tools / Công cụ build và test
    "PyInstaller", "_pyinstaller_hooks_contrib", "pyinstaller", "pyinstaller_hooks_contrib", "_pytest", "pytest", "py",
    "iniconfig", "build", "pyproject_hooks", "altgraph", "pefile", "peutils", "ordlookup",
    "tree_sitter", "tree_sitter_c", "tree_sitter_javascript", "tree_sitter_python", "tree_sitter_typescript",
    "faker", "polyfactory",
    # Vector-DB/server stack the app does not use / Bộ CSDL vector và máy chủ app không dùng
    "chromadb", "chromadb_rust_bindings", "kubernetes", "grpc", "opentelemetry", "fastapi", "starlette", "uvicorn",
    "httptools", "watchfiles", "websockets", "websocket", "pypika", "mmh3", "bcrypt", "oauthlib", "requests_oauthlib",
    "durationpy", "pybase64", "redis",
    # Unused readers / Bộ đọc không dùng
    "mailparser", "oxmsg", "olefile", "OleFileIO_PL", "xlsxwriter", "rank_bm25", "semchunk", "pytesseract", "rapidocr",
)
DIST_INFO = tuple(name.lower().replace("_", "-") for name in DROP)


def dropped(entry):
    """True when a site-packages entry belongs to a dropped package. / Đúng khi một mục site-packages thuộc gói bị bỏ."""
    name = entry.split(".")[0] if not entry.endswith((".dist-info", ".libs")) else entry
    if entry.endswith(".dist-info"):
        dist = entry[:-len(".dist-info")].rsplit("-", 1)[0].lower().replace("_", "-")
        return dist in DIST_INFO or dist in {"pyinstaller", "pyinstaller-hooks-contrib", "chromadb", "pytest", "faker"}
    if entry.endswith(".libs"):
        name = entry[:-len(".libs")]
    return name in DROP or any(name == f"{d}.libs" for d in DROP)


def ignore(folder, names):
    """shutil.copytree ignore hook for site-packages. / Hàm bỏ qua cho shutil.copytree với site-packages."""
    return {n for n in names if n == "__pycache__" or dropped(n)}


# Test runners stay importable while verifying. / Vẫn cho import bộ chạy test khi kiểm chứng.
TEST_TOOLS = {"_pytest", "pytest", "py", "iniconfig"}
SITECUSTOMIZE = """import importlib.abc, sys
BLOCK = %r
class _Blocker(importlib.abc.MetaPathFinder):
    def find_spec(self, name, path=None, target=None):
        if name.split(".")[0] in BLOCK:
            raise ImportError("BLOCKED_DEPENDENCY " + name)
sys.meta_path.insert(0, _Blocker())
"""


if __name__ == "__main__" and len(sys.argv) == 3 and sys.argv[1] == "--sitecustomize":
    from pathlib import Path

    folder = Path(sys.argv[2])
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "sitecustomize.py").write_text(SITECUSTOMIZE % sorted(set(DROP) - TEST_TOOLS), encoding="utf-8")
