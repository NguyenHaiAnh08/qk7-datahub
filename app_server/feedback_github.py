"""Upload report files to a GitHub Release through the sender's own GitHub CLI login.
Tải tệp báo cáo lên GitHub Release bằng chính đăng nhập GitHub CLI của người gửi.

No token is read, stored or bundled: `gh` keeps its own credentials. Only the update repository on github.com
is addressed, and the report release is always a prerelease that is never marked latest, because the updater
reads /releases/latest.
Không đọc, lưu hay đóng gói token: `gh` tự giữ thông tin đăng nhập. Chỉ gọi tới kho cập nhật trên github.com,
và release báo cáo luôn là prerelease, không bao giờ là latest, vì bộ cập nhật đọc /releases/latest."""
import os
import shutil
import subprocess

from update_service.updater import REPO

HOST = "github.com"
TAG = "bao-cao-tra-loi-sai"
TITLE = "Báo cáo trả lời sai (tự động, không phải bản phát hành)"
NOTES = ("Tệp do người dùng gửi từ ứng dụng khi báo câu trả lời sai. Đây không phải bản cài đặt.\n"
         "Files sent from the app when users report wrong answers. Not an installable release.")
TIMEOUT = 120
OFFLINE_HINTS = ("error connecting", "could not resolve", "no such host", "timeout", "timed out",
                 "connection refused", "connection reset", "network is unreachable", "dial tcp", "tls handshake")


class SendError(Exception):
    """A failure with a stable code for the status API. / Lỗi kèm mã ổn định cho API trạng thái."""
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def _env():
    # Never prompt, never print update banners, never redirect to another host.
    # Không hỏi tương tác, không in thông báo cập nhật, không chuyển sang máy chủ khác.
    env = {k: v for k, v in os.environ.items() if k not in ("GH_HOST", "GH_REPO", "GH_ENTERPRISE_TOKEN")}
    env.update(GH_PROMPT_DISABLED="1", GH_NO_UPDATE_NOTIFIER="1", NO_COLOR="1", GH_HOST=HOST)
    return env


def _run(gh, *args):
    """Run gh; stdout on success, SendError otherwise. Output is never logged. / Chạy gh; lỗi thành SendError, không ghi log đầu ra."""
    try:
        done = subprocess.run([gh, *args], capture_output=True, text=True, encoding="utf-8", errors="replace",
                              timeout=TIMEOUT, env=_env(), creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except subprocess.TimeoutExpired:
        raise SendError("offline") from None
    except OSError:
        raise SendError("gh_missing") from None
    if done.returncode == 0:
        return done.stdout
    text = (done.stderr + done.stdout).lower()
    if any(hint in text for hint in OFFLINE_HINTS):
        raise SendError("offline")
    if "auth login" in text or "not logged" in text or "http 401" in text or "bad credentials" in text:
        raise SendError("not_logged_in")
    if "http 403" in text or "http 404" in text or "resource not accessible" in text or "permission" in text:
        raise SendError("no_permission")
    if "already exists" in text:
        raise SendError("exists")
    raise SendError("gh_failed")


def find_gh():
    """Path of the GitHub CLI, or None. / Đường dẫn GitHub CLI, hoặc None."""
    found = shutil.which("gh")
    if found:
        return found
    for base in (os.getenv("ProgramFiles"), os.getenv("LOCALAPPDATA")):
        for tail in (("GitHub CLI", "gh.exe"), ("Programs", "GitHub CLI", "gh.exe")):
            path = os.path.join(base, *tail) if base else ""
            if path and os.path.isfile(path):
                return path
    return None


def ready(gh):
    """Check login and write permission before any upload. / Kiểm tra đăng nhập và quyền ghi trước khi tải lên."""
    if gh is None:
        raise SendError("gh_missing")
    _run(gh, "auth", "status", "--hostname", HOST)
    if _run(gh, "api", f"repos/{REPO}", "--jq", ".permissions.push").strip() != "true":
        raise SendError("no_permission")


def _release(gh):
    """Find or create the report release; refuse one that could become latest. / Tìm hoặc tạo release báo cáo; từ chối release có thể thành latest."""
    try:
        state = _run(gh, "release", "view", TAG, "--repo", REPO, "--json", "isPrerelease", "--jq", ".isPrerelease")
    except SendError as exc:
        if exc.code not in ("no_permission", "gh_failed"):   # "release not found" maps to these. / "không thấy release" rơi vào đây.
            raise
        try:
            _run(gh, "release", "create", TAG, "--repo", REPO, "--prerelease", "--latest=false",
                 "--title", TITLE, "--notes", NOTES)
        except SendError as created:
            if created.code != "exists":   # Another sender created it first. / Máy khác vừa tạo trước.
                raise
        state = _run(gh, "release", "view", TAG, "--repo", REPO, "--json", "isPrerelease", "--jq", ".isPrerelease")
    if state.strip() != "true":
        raise SendError("release_not_prerelease")


def upload(gh, path):
    """Upload one content-named file; an existing asset of that name is the same content. / Tải một tệp đặt tên theo nội dung; tệp trùng tên là cùng nội dung."""
    ready(gh)
    _release(gh)
    try:
        _run(gh, "release", "upload", TAG, str(path), "--repo", REPO)
    except SendError as exc:
        if exc.code != "exists":
            raise
    # Confirmed only when GitHub lists the asset. / Chỉ xác nhận khi GitHub liệt kê tệp.
    names = _run(gh, "release", "view", TAG, "--repo", REPO, "--json", "assets", "--jq", ".assets[].name").split()
    if path.name not in names:
        raise SendError("not_confirmed")
