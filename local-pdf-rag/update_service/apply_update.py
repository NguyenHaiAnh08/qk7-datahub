"""Apply a downloaded app package after the app exits, then relaunch. / Áp gói cập nhật sau khi app đóng rồi mở lại.

Runs as a copy outside the app folder with only the standard library, so it can replace every app file.
Chạy từ bản sao ngoài thư mục app, chỉ dùng thư viện chuẩn, nên thay được mọi tệp của app.

Usage: python apply_update.py <package.zip> <app_dir> [--wait PID ...] [--launch EXE]
"""
import argparse
import ctypes
import os
import shutil
import subprocess
import sys
import time
import zipfile
from pathlib import Path, PurePosixPath

# Never overwritten by an update: user settings and data. / Không bao giờ bị ghi đè: cấu hình và dữ liệu người dùng.
KEEP = ("data/", "updates/", "Luong1_Nap_Tai_Lieu/config.json")


def wait_for(pids, timeout=180):
    """Wait until the app and its launcher have exited. / Chờ app và trình khởi chạy thoát hẳn."""
    deadline = time.monotonic() + timeout
    for pid in pids:
        handle = ctypes.windll.kernel32.OpenProcess(0x00100000, False, pid)  # SYNCHRONIZE
        if handle:
            ctypes.windll.kernel32.WaitForSingleObject(handle, max(0, int((deadline - time.monotonic()) * 1000)))
            ctypes.windll.kernel32.CloseHandle(handle)


def members(archive):
    """Safe relative file names in the package. / Tên tệp tương đối an toàn trong gói."""
    names = []
    for info in archive.infolist():
        if info.is_dir():
            continue
        path = PurePosixPath(info.filename.replace("\\", "/"))
        if path.is_absolute() or ".." in path.parts or ":" in info.filename:
            raise ValueError("UNSAFE_PATH " + info.filename)
        if any(str(path).startswith(k) or str(path) == k for k in KEEP):
            continue
        names.append((info, path))
    if not any(str(p) == "app.py" for _, p in names) or not any(str(p) == "VERSION" for _, p in names):
        raise ValueError("NOT_AN_APP_PACKAGE")
    return names


def apply(package, app_dir, log):
    """Replace files with a backup; restore everything on failure. / Thay tệp có sao lưu; lỗi thì khôi phục toàn bộ."""
    app_dir = Path(app_dir)
    backup = app_dir / "updates" / ("backup-" + time.strftime("%Y%m%d-%H%M%S"))
    replaced, created = [], []
    with zipfile.ZipFile(package) as archive:
        items = members(archive)
        try:
            for info, path in items:
                target = app_dir.joinpath(*path.parts)
                if target.exists():
                    saved = backup.joinpath(*path.parts)
                    saved.parent.mkdir(parents=True, exist_ok=True)
                    # A running EXE can be renamed but not overwritten. / EXE đang chạy đổi tên được nhưng không ghi đè được.
                    os.replace(target, saved)
                    replaced.append((target, saved))
                else:
                    created.append(target)
                target.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(info) as source, target.open("wb") as out:
                    shutil.copyfileobj(source, out)
            log.write(f"applied {len(items)} files, backup {backup}\n")
        except Exception:
            for target in created:
                target.unlink(missing_ok=True)
            for target, saved in reversed(replaced):
                target.unlink(missing_ok=True)
                os.replace(saved, target)
            raise
    # Old backups beyond the newest two are removed. / Chỉ giữ hai bản sao lưu gần nhất.
    for old in sorted((app_dir / "updates").glob("backup-*"))[:-2]:
        shutil.rmtree(old, ignore_errors=True)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("package", type=Path)
    p.add_argument("app_dir", type=Path)
    p.add_argument("--wait", type=int, nargs="*", default=[])
    p.add_argument("--launch")
    a = p.parse_args()
    (a.app_dir / "updates").mkdir(exist_ok=True)
    with (a.app_dir / "updates" / "update.log").open("a", encoding="utf-8") as log:
        log.write(time.strftime("%Y-%m-%d %H:%M:%S") + f" package {a.package.name}\n")
        wait_for(a.wait)
        try:
            apply(a.package, a.app_dir, log)
            a.package.unlink(missing_ok=True)
        except Exception as exc:
            log.write(f"FAILED {type(exc).__name__}: {exc}\n")
            ctypes.windll.user32.MessageBoxW(None, f"Không cập nhật được, đã giữ nguyên bản cũ.\n{exc}",
                                             "Trợ lý Tri Thức Số", 0x10)
        if a.launch and Path(a.launch).is_file():
            subprocess.Popen([a.launch], cwd=Path(a.launch).parent, close_fds=True,
                             creationflags=getattr(subprocess, "DETACHED_PROCESS", 0))


if __name__ == "__main__":
    main()
