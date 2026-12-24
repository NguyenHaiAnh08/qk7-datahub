"""Interface preferences kept under the "ui" key of settings.json.
Tùy chọn giao diện lưu trong khóa "ui" của settings.json.

The desktop window runs in private mode on a new port each launch, so browser storage does not survive.
Cửa sổ desktop chạy chế độ riêng tư và đổi cổng mỗi lần mở, nên bộ nhớ trình duyệt không giữ được.
`store` is app_state: its settings(), write_settings() and LOCK are the only access to the file.
`store` là app_state: chỉ đọc ghi tệp qua settings(), write_settings() và LOCK của nó.
"""
import json

SPLIT_MIN, SPLIT_MAX = 0.2, 0.8


def _valid(key, value):
    """Accept only the known keys with their exact types. / Chỉ nhận khóa đã định, đúng kiểu."""
    if key == "theme":
        return value in ("light", "dark")
    if key == "dev":
        return isinstance(value, bool)
    if key == "pane_split":
        return type(value) in (int, float) and SPLIT_MIN <= value <= SPLIT_MAX
    return False


def load(store):
    """Saved preferences; a missing or damaged file means defaults. / Tùy chọn đã lưu; tệp thiếu hoặc hỏng thì dùng mặc định."""
    try:
        saved = store.settings().get("ui", {})
    except (OSError, ValueError, AttributeError):
        return {}
    if not isinstance(saved, dict):
        return {}
    return {key: value for key, value in saved.items() if _valid(key, value)}


def save(store, changes):
    """Merge validated changes and keep every other setting. / Gộp thay đổi đã kiểm tra, giữ nguyên mọi thiết lập khác."""
    if not isinstance(changes, dict) or not changes or not all(_valid(k, v) for k, v in changes.items()):
        raise ValueError("Tùy chọn giao diện không hợp lệ.")
    # Read and write under one lock so no other writer is lost. / Đọc và ghi trong cùng một khóa để không mất lần ghi khác.
    with store.LOCK:
        values = store.settings()
        if not isinstance(values, dict):
            raise ValueError("Tệp cài đặt không hợp lệ.")
        previous = values.get("ui")
        merged = {**(previous if isinstance(previous, dict) else {}), **changes}
        store.write_settings({**values, "ui": merged})
    return merged


def html_tag(preferences):
    """Opening <html> tag carrying the preferences, so the page has them before painting.
    Thẻ mở <html> mang theo tùy chọn để trang có ngay trước khi vẽ.
    """
    # Values come from load(), so they need no escaping. / Giá trị đã qua load() nên không cần thoát ký tự.
    attributes = "".join(
        f' data-pref-{key.replace("_", "-")}="{value if isinstance(value, str) else json.dumps(value)}"'
        for key, value in preferences.items())
    return f'<html lang="vi"{attributes}>'.encode()
