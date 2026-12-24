"""Feedback routes: save a wrong-answer report with its measurements, and send reports on request.
Route báo sai: lưu báo cáo kèm số đo, và chỉ gửi khi người dùng yêu cầu.

Reports stay on this machine until the user presses "Xuất báo cáo". Each send packs unsent rows into a
file named by its content, written to the outbox first, so a retry after a failure re-sends the same file
and never creates a duplicate; rows are marked sent only after GitHub lists that file.
Báo cáo ở lại máy tới khi người dùng bấm "Xuất báo cáo". Mỗi lần gửi đóng gói các dòng chưa gửi vào một tệp
đặt tên theo nội dung, ghi vào hộp thư đi trước, nên gửi lại sau lỗi dùng đúng tệp đó, không sinh bản trùng;
chỉ đánh dấu đã gửi sau khi GitHub liệt kê tệp."""
import getpass
import hashlib
import json
import os
import re
import sqlite3
import threading
from pathlib import Path

from app_server import feedback_capture, feedback_github, feedback_store
from update_service.updater import REPO

OUTBOX = "feedback_outbox"
MESSAGES = {
    "gh_missing": "Máy chưa cài GitHub CLI (gh). Báo cáo đã được xuất ra tệp tại máy, chưa gửi đi.",
    "not_logged_in": "GitHub CLI chưa đăng nhập. Chạy \"gh auth login\" rồi bấm gửi lại; báo cáo đã được xuất ra tệp tại máy.",
    "no_permission": "Tài khoản GitHub đang đăng nhập không có quyền ghi vào kho nhận báo cáo. Báo cáo đã được xuất ra tệp tại máy, chưa gửi đi.",
    "offline": "Không kết nối được GitHub. Báo cáo đã được giữ tại máy; có mạng thì bấm gửi lại, sẽ không tạo bản trùng.",
    "release_not_prerelease": "Bản phát hành nhận báo cáo trên GitHub không ở dạng thử nghiệm nên không gửi, để không ảnh hưởng cập nhật. Báo cáo đã được xuất ra tệp tại máy.",
    "not_confirmed": "GitHub chưa xác nhận đã nhận tệp. Báo cáo được giữ tại máy; bấm gửi lại để thử tiếp.",
    "gh_failed": "Gửi qua GitHub CLI không thành công. Báo cáo đã được xuất ra tệp tại máy, chưa gửi đi.",
    "write_failed": "Không ghi được tệp báo cáo tại máy.",
    "unexpected": "Gửi báo cáo gặp lỗi không lường trước. Báo cáo vẫn còn tại máy; bấm gửi lại để thử tiếp.",
    "store_failed": "Không đọc được kho báo cáo tại máy (có thể đang bận). Báo cáo vẫn còn; đợi một lát rồi bấm gửi lại.",
}

_lock = threading.Lock()
_state = {"state": "idle", "error": None, "message": None, "file": None}
_thread = None


# Scrubbing: the destination is public, so machine paths, account names and emails never leave the machine.
# Làm sạch: kho đích công khai, nên đường dẫn máy, tên tài khoản và email không rời khỏi máy.
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_PATH = re.compile(r"(?:\b[A-Za-z]:[\\/]|\\\\[^\\\s]+\\|(?<![\w.])/(?:Users|home|root|mnt|var|tmp)/)[^\s\"'<>|]*")


# Generic accounts identify nobody; short names are often ordinary Vietnamese words ("anh", "em").
# Paths and emails holding them are still removed by the patterns above.
# Tài khoản chung không định danh ai; tên ngắn thường là từ tiếng Việt thường gặp ("anh", "em").
# Đường dẫn và email chứa chúng vẫn bị xóa bởi các mẫu ở trên.
GENERIC_NAMES = {"admin", "administrator", "user", "users", "guest", "owner", "default", "public", "root", "system"}
NAME_MIN = 4


def _names():
    found = set()
    for value in (getpass.getuser(), os.getenv("USERNAME"), os.getenv("USER"), os.getenv("COMPUTERNAME"),
                  Path.home().name):
        if value and len(value) >= NAME_MIN and value.lower() not in GENERIC_NAMES:
            found.add(value)
    return sorted(found, key=len, reverse=True)


def scrub(value, names=None):
    """Remove paths, emails and the machine's account names from any JSON value. / Xóa đường dẫn, email và tên tài khoản máy khỏi giá trị JSON."""
    names = _names() if names is None else names
    if isinstance(value, str):
        value = _PATH.sub("[đường dẫn]", _EMAIL.sub("[email]", value))
        for name in names:
            # Whole words in the account's own case, so "Thanh" or "minh bạch" survive an account named "Minh".
            # Từ trọn vẹn, đúng hoa thường của tài khoản, để "Thanh" hay "minh bạch" không bị đổi vì tài khoản "Minh".
            value = re.sub(rf"(?<!\w){re.escape(name)}(?!\w)", "[người dùng]", value)
        return value
    if isinstance(value, list):
        return [scrub(item, names) for item in value]
    if isinstance(value, dict):
        return {key: scrub(item, names) for key, item in value.items()}
    return value


def _build(root):
    """Return a builder that writes rows to a content-named outbox file. / Trả hàm ghi các dòng ra tệp đặt tên theo nội dung."""
    def build(rows):
        names = _names()
        # The local account stays out; the random job id keeps equal reports distinct.
        # Không gửi tên tài khoản cục bộ; mã tác vụ ngẫu nhiên giữ các báo cáo giống nhau tách biệt.
        lines = [json.dumps(scrub({"schema": 1, "job": row["job"], "created": row["created"], "question": row["question"],
                                   "answer": row["answer"], "model": row["model"], "note": row["note"],
                                   "turn_metrics": row["turn_metrics"], "sources": row["sources"]}, names),
                            ensure_ascii=False, sort_keys=True) for row in rows]
        data = ("\n".join(lines) + "\n").encode("utf-8")
        folder = root / OUTBOX
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / f"bao-cao-{hashlib.sha256(data).hexdigest()[:16]}.jsonl"
        if not path.is_file():
            temp = path.with_suffix(".tmp")
            temp.write_bytes(data)
            os.replace(temp, path)
        return path.name
    return build


def record(root, job, user, note):
    """Save a finished job's report with its measurements and sources. / Lưu báo cáo của tác vụ đã xong kèm số đo và nguồn."""
    question, answer = job["name"], job["text"]
    return feedback_store.record(root, user=user, job=job["id"], question=question, answer=answer,
                                 model=job.get("generator"), note=note,
                                 turn_metrics=feedback_capture.turn_metrics(job),
                                 sources=feedback_capture.retrieved_sources(root, question, answer, job.get("_retrieved")))


def status(root):
    """GET /api/feedback/status. / Trạng thái cho GET /api/feedback/status."""
    total, unsent = feedback_store.counts(root)
    with _lock:
        state = dict(_state)
    return {"total": total, "unsent": unsent, **state, "destination": f"https://github.com/{REPO}/releases",
            "public": True, "can_send": state["state"] != "sending" and unsent > 0}


def export(root, gh=None):
    """POST /api/feedback/export: start one background send; a second press while sending joins it.
    POST /api/feedback/export: chạy một lượt gửi nền; bấm lần nữa khi đang gửi thì dùng chung lượt đó."""
    global _thread
    with _lock:
        if _state["state"] != "sending":
            _state.update(state="sending", error=None, message=None)
            _thread = threading.Thread(target=_send, args=(root, gh), daemon=True)
            _thread.start()
    return status(root)


def _send(root, gh):
    """Pack, then upload pending files oldest first; stop at the first failure. / Đóng gói rồi tải các tệp chờ, cũ trước; dừng ở lỗi đầu tiên."""
    last = None
    result = dict(state="error", error="unexpected", message=MESSAGES["unexpected"], file=None)
    try:
        for name in feedback_store.pending_bundles(root):
            if not (root / OUTBOX / name).is_file():   # Outbox file lost: repack its rows. / Mất tệp: đóng gói lại các dòng.
                feedback_store.unpack(root, name)
        feedback_store.pack(root, _build(root))
        pending = feedback_store.pending_bundles(root)
        if pending:
            last = str(root / OUTBOX / pending[-1])
        gh = gh or feedback_github.find_gh()
        for name in pending:
            feedback_github.upload(gh, root / OUTBOX / name)
            feedback_store.mark_sent(root, name)
        result = dict(state="sent", error=None, message="Đã gửi báo cáo lên GitHub." if pending else
                      "Không có báo cáo mới để gửi.", file=last)
    except feedback_github.SendError as exc:
        result = dict(state="error", error=exc.code, message=MESSAGES.get(exc.code, MESSAGES["gh_failed"]), file=last)
    except OSError:
        result = dict(state="error", error="write_failed", message=MESSAGES["write_failed"], file=last)
    except sqlite3.Error:
        result = dict(state="error", error="store_failed", message=MESSAGES["store_failed"], file=last)
    except Exception:   # Unexpected: still report it, never leave "sending". / Lỗi bất ngờ: vẫn báo, không kẹt "đang gửi".
        result = dict(state="error", error="unexpected", message=MESSAGES["unexpected"], file=last)
    finally:
        # Every exit, even BaseException, leaves "sending". / Mọi đường thoát đều rời trạng thái "đang gửi".
        with _lock:
            _state.update(result)
