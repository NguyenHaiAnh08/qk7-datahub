"""Check GitHub releases and download a verified app update. / Kiểm tra bản phát hành trên GitHub và tải gói cập nhật đã kiểm chứng.

Only runs when the user presses a button; sends no document data. / Chỉ chạy khi người dùng bấm nút; không gửi dữ liệu tài liệu.
"""
import hashlib
import json
import re
import threading
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

REPO = "tuinehihi/Tro_ly_Tri_Thuc_So"
LATEST = f"https://api.github.com/repos/{REPO}/releases/latest"
MANIFEST = "update-manifest.json"
# Hosts a release and its assets may come from (download URLs redirect). / Các máy chủ được phép (URL tải có chuyển hướng).
HOSTS = {"api.github.com", "github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"}
MAX_MANIFEST = 64 * 1024
MAX_PACKAGE = 512 * 1024 ** 2
AGENT = "TroLyTriThucSo-updater"
SOURCE_CHECKOUT = "Đang chạy từ thư mục mã nguồn (có .git): không tự cập nhật để khỏi ghi đè mã nguồn. Hãy cập nhật bằng git."


def source_checkout(root):
    """True in a git checkout (.git folder, or file in a worktree). / Đúng khi chạy từ thư mục git (.git là thư mục hoặc tệp)."""
    return (Path(root) / ".git").exists()


def current_version(root):
    """Installed version: VERSION beside app.py, or packaging/VERSION in a checkout. / Phiên bản đang chạy."""
    for path in (Path(root) / "VERSION", Path(root) / "packaging" / "VERSION"):
        if path.is_file():
            return path.read_text(encoding="utf-8").strip()
    return "0.0.0"


def parse(version):
    """'v4.0.6' -> (4, 0, 6); junk -> (). / Tách số phiên bản."""
    match = re.fullmatch(r"v?(\d+)\.(\d+)\.(\d+)", str(version).strip())
    return tuple(int(x) for x in match.groups()) if match else ()


class _SafeRedirect(urllib.request.HTTPRedirectHandler):
    """Follow redirects only to allowed HTTPS hosts. / Chỉ theo chuyển hướng tới máy chủ HTTPS được phép."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _check_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _check_url(url):
    parts = urlsplit(url)
    if parts.scheme != "https" or parts.hostname not in HOSTS:
        raise ValueError("UPDATE_HOST_NOT_ALLOWED")


def _open(url, accept="application/octet-stream", timeout=20):
    """Open a GitHub URL through the host allow-list. / Mở URL GitHub qua danh sách máy chủ được phép."""
    _check_url(url)
    opener = urllib.request.build_opener(_SafeRedirect)
    request = urllib.request.Request(url, headers={"User-Agent": AGENT, "Accept": accept})
    return opener.open(request, timeout=timeout)


def _read_json(url, accept):
    with _open(url, accept) as response:
        body = response.read(MAX_MANIFEST + 1)
    if len(body) > MAX_MANIFEST:
        raise ValueError("UPDATE_MANIFEST_TOO_LARGE")
    return json.loads(body)


def check(root):
    """Latest release vs this install. / So bản phát hành mới nhất với bản đang cài."""
    from urllib.error import HTTPError

    try:
        release = _read_json(LATEST, "application/vnd.github+json")
    except HTTPError as exc:
        if exc.code != 404:
            raise
        # No release published yet. / Chưa có bản phát hành nào.
        release = {"tag_name": current_version(root), "assets": []}
    current, latest = current_version(root), str(release.get("tag_name", "")).lstrip("v")
    assets = {a.get("name"): a for a in release.get("assets", []) if isinstance(a, dict)}
    info = {"current": current, "latest": latest, "newer": parse(latest) > parse(current) and bool(parse(latest)),
            "page": release.get("html_url") or f"https://github.com/{REPO}/releases",
            "notes": str(release.get("body") or "")[:2000], "package": None, "full_required": False}
    if not info["newer"]:
        return info
    if MANIFEST not in assets:
        info["full_required"] = True
        return info
    manifest = _read_json(assets[MANIFEST]["browser_download_url"], "application/octet-stream")
    package = manifest.get("app_package") or {}
    name = str(package.get("name", ""))
    # The package and its hash must be named by the manifest of the same release. / Gói và mã băm phải có trong manifest cùng bản phát hành.
    valid = (parse(manifest.get("version")) == parse(latest) and name in assets
             and re.fullmatch(r"[0-9a-f]{64}", str(package.get("sha256", ""))) and 0 < int(package.get("size", 0)) <= MAX_PACKAGE)
    min_version = parse(manifest.get("min_version", "0.0.0"))
    info["full_required"] = bool(manifest.get("full_installer_required")) or not valid or parse(current) < min_version
    if valid:
        info["package"] = {"name": name, "sha256": package["sha256"], "size": int(package["size"]),
                           "url": assets[name]["browser_download_url"]}
    return info


class Updater:
    """One check/download at a time, state polled by the settings page. / Mỗi lúc một lượt kiểm tra/tải; trang cài đặt hỏi trạng thái."""

    def __init__(self, root):
        self.root = Path(root)
        self.lock = threading.Lock()
        self.state = {"status": "idle", "current": current_version(self.root)}
        self.ready = None

    def snapshot(self):
        with self.lock:
            return dict(self.state)

    def _set(self, **values):
        with self.lock:
            self.state.update(values)

    def check(self):
        """Check now (blocking, short). / Kiểm tra ngay (chặn, ngắn)."""
        with self.lock:
            if self.state["status"] in ("checking", "downloading"):
                return dict(self.state)
            self.state = {"status": "checking", "current": current_version(self.root)}
        try:
            info = check(self.root)
            self._set(status="available" if info["newer"] else "latest", info=info)
        except Exception as exc:  # Offline or GitHub down: report, never crash. / Mất mạng hoặc GitHub lỗi: báo, không dừng app.
            self._set(status="error", error=type(exc).__name__ + (": " + str(exc) if isinstance(exc, ValueError) else ""))
        return self.snapshot()

    def download(self):
        """Start downloading the checked package in the background. / Bắt đầu tải gói đã kiểm tra trong nền."""
        if source_checkout(self.root):
            raise ValueError(SOURCE_CHECKOUT)
        with self.lock:
            info = self.state.get("info") or {}
            if self.state["status"] != "available" or info.get("full_required") or not info.get("package"):
                raise ValueError("UPDATE_NOT_AVAILABLE")
            self.state.update(status="downloading", received=0, total=info["package"]["size"])
        threading.Thread(target=self._fetch, args=(info,), daemon=True).start()
        return self.snapshot()

    def _fetch(self, info):
        package = info["package"]
        folder = self.root / "updates"
        folder.mkdir(exist_ok=True)
        target = folder / Path(package["name"]).name
        partial = target.with_suffix(target.suffix + ".part")
        digest, received = hashlib.sha256(), 0
        try:
            with _open(package["url"], timeout=60) as response, partial.open("wb") as out:
                while chunk := response.read(1024 * 1024):
                    received += len(chunk)
                    if received > package["size"]:
                        raise ValueError("UPDATE_SIZE_MISMATCH")
                    digest.update(chunk)
                    out.write(chunk)
                    self._set(received=received)
            if received != package["size"] or digest.hexdigest() != package["sha256"]:
                raise ValueError("UPDATE_HASH_MISMATCH")
            partial.replace(target)
            self.ready = target
            self._set(status="ready", file=target.name)
        except Exception as exc:
            partial.unlink(missing_ok=True)
            self._set(status="error", error=type(exc).__name__ + (": " + str(exc) if isinstance(exc, ValueError) else ""))


LAUNCHER = "TroLyTriThucSo.exe"


def spawn_apply(root, package):
    """Start the detached applier; it waits for this process and the launcher to exit. / Khởi chạy bộ áp cập nhật tách rời; nó chờ tiến trình này và trình khởi chạy thoát."""
    import os
    import shutil
    import subprocess
    import sys

    import psutil

    from runtime_support.code_files import code_file

    root = Path(root)
    if source_checkout(root):
        return  # An update package would overwrite the user's source. / Gói cập nhật sẽ ghi đè mã nguồn của người dùng.
    # Installed builds ship apply_update.pyc only; Python runs either form. / Bản cài chỉ có apply_update.pyc; Python chạy được cả hai dạng.
    source = code_file(Path(__file__).with_name("apply_update.py"))
    helper = root / "updates" / ("_apply_update" + source.suffix)
    shutil.copy2(source, helper)
    wait, launch = [os.getpid()], None
    try:
        parent = psutil.Process(os.getppid())
        # The launcher EXE sits beside app.py; a dev shell is not waited for. / EXE khởi chạy nằm cạnh app.py; không chờ shell khi chạy dev.
        if Path(parent.exe()).parent.resolve() == root.resolve() and parent.name().lower().endswith(".exe"):
            wait.append(parent.pid)
            launch = parent.exe()
    except (psutil.Error, OSError):
        pass
    if (root / LAUNCHER).is_file():
        launch = str(root / LAUNCHER)
    command = [sys.executable, "-I", str(helper), str(package), str(root), "--wait", *map(str, wait)]
    if launch:
        command += ["--launch", launch]
    flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0) | getattr(subprocess, "CREATE_NO_WINDOW", 0)
    subprocess.Popen(command, cwd=str(root / "updates"), close_fds=True, creationflags=flags)
