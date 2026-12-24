"""A run waits out a short review save on the same version instead of failing. / Lượt nạp chờ qua lần lưu xác minh ngắn cùng phiên bản thay vì thất bại."""
import sqlite3
import sys
import threading
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from Luong1_Nap_Tai_Lieu.ingestion_locks import version_lock  # noqa: E402


def hold(root, seconds, ready):
    """Hold the version lock like a review save does. / Giữ khóa phiên bản như một lần lưu xác minh."""
    with version_lock(root, 1):
        ready.set()
        time.sleep(seconds)


def test_review_saves_still_fail_fast_on_a_busy_version(tmp_path):
    ready = threading.Event()
    worker = threading.Thread(target=hold, args=(tmp_path, 1.0, ready))
    worker.start()
    ready.wait()
    with pytest.raises(sqlite3.OperationalError, match="locked"):
        with version_lock(tmp_path, 1):
            pass
    worker.join()


def test_worker_waits_for_a_short_holder(tmp_path):
    ready = threading.Event()
    worker = threading.Thread(target=hold, args=(tmp_path, 1.0, ready))
    worker.start()
    ready.wait()
    started = time.monotonic()
    with version_lock(tmp_path, 1, wait=10):
        waited = time.monotonic() - started
    worker.join()
    assert 0.5 < waited < 10


def test_other_versions_never_wait(tmp_path):
    ready = threading.Event()
    worker = threading.Thread(target=hold, args=(tmp_path, 1.0, ready))
    worker.start()
    ready.wait()
    with version_lock(tmp_path, 2):
        pass
    worker.join()
