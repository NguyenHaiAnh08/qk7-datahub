"""Build the v4 executable using the shared icon. / Tạo EXE trong thư mục v4 từ biểu tượng dùng chung."""
from pathlib import Path
from shutil import copyfileobj
import subprocess
import sys
from tempfile import NamedTemporaryFile, TemporaryDirectory


def _release():
    """Release version from packaging/VERSION. / Phiên bản phát hành từ packaging/VERSION."""
    return (Path(__file__).resolve().parents[1] / "VERSION").read_text(encoding="utf-8").strip()


def _version_info(version):
    """Windows version resource shown in the EXE properties. / Thông tin phiên bản hiện trong thuộc tính EXE."""
    numbers = tuple(int(part) for part in (version.split(".") + ["0"] * 4)[:4])
    strings = {"ProductName": "Trợ lý Tri Thức Số", "FileDescription": "Trợ lý Tri Thức Số - Local PDF RAG",
               "FileVersion": version, "ProductVersion": version, "OriginalFilename": "TroLyTriThucSo.exe"}
    entries = ", ".join(f"StringStruct({key!r}, {value!r})" for key, value in strings.items())
    return (f"VSVersionInfo(ffi=FixedFileInfo(filevers={numbers}, prodvers={numbers}), kids=["
            f"StringFileInfo([StringTable('042A04B0', [{entries}])]), VarFileInfo([VarStruct('Translation', [1066, 1200])])])")


def main():
    scripts = Path(__file__).resolve().parent
    root = scripts.parents[1]  # packaging/pyinstaller → app root. / packaging/pyinstaller → thư mục gốc app.
    # A stable name lets in-app updates replace it and keeps shortcuts valid. / Tên cố định để cập nhật trong app thay được và lối tắt không hỏng.
    name = "TroLyTriThucSo"
    icon = root.parent / "branding" / "logo_ban.ico"
    with TemporaryDirectory(prefix="build-exe-", dir=root) as folder:
        build = Path(folder)
        dist = build / "dist"
        version_file = build / "version.txt"
        version_file.write_text(_version_info(_release()), encoding="utf-8")
        subprocess.run(
            [
                sys.executable, "-m", "PyInstaller", "--onefile", "--windowed",
                "--noupx", "--name", name, "--icon", str(icon), "--version-file", str(version_file),
                "--workpath", str(build / "work"), "--specpath", str(build),
                "--distpath", str(dist), str(scripts / "application.py"),
            ],
            cwd=root,
            check=True,
        )
        exe = f"{name}.exe"
        # Create the output in v4 to inherit its read and execute permissions. / Tạo file đích trong v4 để kế thừa quyền đọc và chạy của thư mục v4.
        with NamedTemporaryFile(prefix=f"{name}-", suffix=".tmp", dir=root, delete=False) as output:
            pending = Path(output.name)
            try:
                with (dist / exe).open("rb") as source:
                    copyfileobj(source, output)
                output.close()
                pending.replace(root / exe)
            finally:
                output.close()
                pending.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
