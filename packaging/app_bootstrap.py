"""Start the installed app from compiled bytecode. / Khởi động app đã cài từ bytecode đã biên dịch.

Template: packaging/app_stage.py fills MAGIC, LEGACY and SHIPPED and ships the result as app.py.
Mẫu: packaging/app_stage.py điền MAGIC, LEGACY, SHIPPED rồi giao kết quả dưới tên app.py.

Python prefers name.py over name.pyc in one folder, and older installers never delete files, so source files an
earlier version left behind would run instead of this version's bytecode. They are removed before any app module
is imported; the app never starts with two versions mixed.
Python ưu tiên name.py hơn name.pyc cùng thư mục, và bộ cài/bộ cập nhật cũ không xóa tệp, nên mã nguồn bản cũ còn sót
sẽ chạy thay bytecode bản này. Chúng bị xóa trước khi import bất kỳ module nào của app; app không bao giờ chạy lẫn hai bản.
"""
import importlib
import importlib.util
from pathlib import Path
import runpy
import sys

MAGIC = None    # Bytecode magic of the build interpreter. / Magic bytecode của Python đã biên dịch.
LEGACY = ()     # Source files earlier versions installed. / Tệp mã nguồn các bản trước đã cài.
SHIPPED = ()    # Bytecode files of this version. / Tệp bytecode của bản này.

ROOT = Path(__file__).resolve().parent


def stop(message):
    """Refuse to start; the launcher shows this text. / Không khởi động; trình khởi chạy hiện nội dung này."""
    sys.stderr.write(message + "\n")
    sys.exit(3)


def check():
    """Remove leftover sources, then require exactly this version's bytecode. / Xóa mã nguồn sót, rồi đòi đúng bytecode của bản này."""
    # A git checkout (.git folder, or file in a worktree) holds the user's source: never delete anything there.
    # Thư mục git (.git là thư mục, hoặc tệp ở worktree) chứa mã nguồn của người dùng: không bao giờ xóa gì ở đó.
    if (ROOT / ".git").exists():
        stop("Thư mục này là mã nguồn (có .git), không phải bản cài. Không xóa tệp nào; hãy khôi phục app.py bằng git.")
    if importlib.util.MAGIC_NUMBER.hex() != MAGIC:
        stop("Bộ Python trong thư mục cài không khớp với bản ứng dụng này. Hãy tải và chạy bộ cài đầy đủ.")
    for name in LEGACY:
        path = ROOT.joinpath(*name.split("/"))
        # Only real files inside this folder; never through a link to elsewhere. / Chỉ tệp thật trong thư mục này, không đi qua liên kết ra ngoài.
        if path.is_file() and ROOT in path.resolve().parents:
            try:
                path.unlink()
            except OSError as error:
                stop(f"Không xóa được tệp cũ {name} ({error.strerror or error}).\n"
                     "Hãy đóng mọi cửa sổ Trợ lý Tri Thức Số rồi mở lại; nếu vẫn lỗi, chạy lại bộ cài đầy đủ.")
    for name in SHIPPED:
        path = ROOT.joinpath(*name.split("/"))
        if not path.is_file():
            stop(f"Thiếu tệp {name}: bản cài chưa đầy đủ. Hãy chạy lại bộ cài đầy đủ.")
        if path.with_suffix(".py").exists():
            stop(f"Tệp {name[:-1]} không thuộc bản này nằm cạnh mã của ứng dụng. Hãy dời tệp đó đi rồi mở lại.")
    # Directory listings cached before the cleanup must not be used. / Không dùng danh sách thư mục đã lưu trước khi dọn.
    importlib.invalidate_caches()


if __name__ == "__main__":
    check()
    runpy.run_path(str(ROOT / "app_main.pyc"), run_name="__main__")
