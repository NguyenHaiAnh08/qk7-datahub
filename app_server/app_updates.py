"""Settings > Update routes and the restart hand-off. / Các route Cài đặt > Cập nhật và bước bàn giao khi khởi động lại."""
import os
import threading
from urllib.parse import urlsplit

from runtime_support.resource_paths import APP_ROOT as ROOT
from update_service.updater import SOURCE_CHECKOUT, Updater, source_checkout, spawn_apply

updater = Updater(ROOT)
pending = None   # Verified package to apply on exit. / Gói đã kiểm chứng sẽ áp khi thoát.
window = None    # WebView window, closed to restart. / Cửa sổ WebView, đóng để khởi động lại.
server = None    # HTTP server, stopped in browser mode. / Máy chủ HTTP, dừng khi chạy bằng trình duyệt.


def status():
    """Current update state for GET /api/update. / Trạng thái cập nhật cho GET /api/update."""
    return updater.snapshot()


def act(action):
    """POST /api/update/<action>. / Xử lý POST /api/update/<action>."""
    global pending
    if action == "check":
        return updater.check()
    if action == "download":
        return updater.download()
    if action == "open-page":
        page = (updater.snapshot().get("info") or {}).get("page", "")
        if urlsplit(page).scheme == "https" and urlsplit(page).hostname == "github.com":
            os.startfile(page)
        return updater.snapshot()
    if action == "apply":
        if source_checkout(ROOT):
            raise ValueError(SOURCE_CHECKOUT)
        if updater.snapshot().get("status") != "ready" or not updater.ready:
            raise ValueError("UPDATE_NOT_READY")
        pending = updater.ready
        # Close after the response is sent; the applier waits for the exit. / Đóng sau khi gửi phản hồi; bộ áp chờ app thoát.
        threading.Timer(0.5, _close).start()
        return {**updater.snapshot(), "status": "restarting"}
    raise ValueError("UNKNOWN_UPDATE_ACTION")


def _close():
    if window is not None:
        window.destroy()
    elif server is not None:
        server.shutdown()


def finish():
    """Called last on app exit: start the applier if an update is pending. / Gọi cuối cùng khi app thoát: chạy bộ áp nếu có cập nhật chờ."""
    if pending is not None and pending.is_file():
        spawn_apply(ROOT, pending)
