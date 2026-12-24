"""In-app update: release check, verified download, safe apply with rollback. / Cập nhật trong app: kiểm tra bản phát hành, tải có kiểm chứng, áp an toàn có khôi phục."""
import hashlib
import io
import json
import zipfile

import pytest

from update_service import apply_update, updater


def _release(tmp_path, monkeypatch, latest="4.1.0", manifest=None, package=b"zipdata"):
    (tmp_path / "VERSION").write_text("4.0.5", encoding="utf-8")
    manifest = manifest if manifest is not None else {
        "version": latest, "app_package": {"name": "app.zip", "sha256": hashlib.sha256(package).hexdigest(), "size": len(package)}}
    urls = {updater.LATEST: {"tag_name": "v" + latest, "html_url": "https://github.com/x/releases/tag/v" + latest, "assets": [
        {"name": "update-manifest.json", "browser_download_url": "https://github.com/m"},
        {"name": "app.zip", "browser_download_url": "https://github.com/p"}]},
            "https://github.com/m": manifest}
    monkeypatch.setattr(updater, "_read_json", lambda url, accept: urls[url])
    return package


def test_versions_and_newer_release(tmp_path, monkeypatch):
    assert updater.parse("v4.0.10") > updater.parse("4.0.9") and updater.parse("bad") == ()
    _release(tmp_path, monkeypatch)
    info = updater.check(tmp_path)
    assert info["newer"] and not info["full_required"] and info["package"]["url"] == "https://github.com/p"


def test_manifest_mismatch_or_flag_requires_full_installer(tmp_path, monkeypatch):
    _release(tmp_path, monkeypatch, manifest={"version": "4.0.9", "app_package": {}})
    assert updater.check(tmp_path)["full_required"]
    _release(tmp_path, monkeypatch, manifest={"version": "4.1.0", "full_installer_required": True,
                                              "app_package": {"name": "app.zip", "sha256": "0" * 64, "size": 1}})
    assert updater.check(tmp_path)["full_required"]


def test_only_allowed_https_hosts():
    for url in ("http://github.com/a", "https://evil.example/a", "https://github.com.evil.example/a"):
        with pytest.raises(ValueError):
            updater._check_url(url)
    updater._check_url("https://objects.githubusercontent.com/a")


def test_download_verifies_hash(tmp_path, monkeypatch):
    package = _release(tmp_path, monkeypatch)
    monkeypatch.setattr(updater, "_open", lambda url, **k: io.BytesIO(package))
    up = updater.Updater(tmp_path)
    up.check()
    up._fetch(up.snapshot()["info"])
    assert up.snapshot()["status"] == "ready" and up.ready.read_bytes() == package
    monkeypatch.setattr(updater, "_open", lambda url, **k: io.BytesIO(b"tampered"))
    up.state["status"] = "available"
    up._fetch(up.snapshot()["info"])
    assert up.snapshot()["status"] == "error"


def _zip(path, files):
    with zipfile.ZipFile(path, "w") as archive:
        for name, data in files.items():
            archive.writestr(name, data)
    return path


def test_apply_replaces_files_and_keeps_user_data(tmp_path):
    app = tmp_path / "app"
    (app / "data").mkdir(parents=True)
    (app / "app.py").write_text("old")
    (app / "data" / "index.sqlite3").write_text("user")
    package = _zip(tmp_path / "p.zip", {"app.py": "new", "VERSION": "4.1.0", "web/ui.js": "js", "data/index.sqlite3": "x"})
    apply_update.apply(package, app, io.StringIO())
    assert (app / "app.py").read_text() == "new" and (app / "web" / "ui.js").read_text() == "js"
    assert (app / "data" / "index.sqlite3").read_text() == "user"


def test_apply_rejects_unsafe_or_foreign_packages(tmp_path):
    app = tmp_path / "app"; app.mkdir(); (app / "app.py").write_text("old")
    for files in ({"../evil.py": "x", "app.py": "n", "VERSION": "1"}, {"readme.txt": "x"}):
        with pytest.raises(ValueError):
            apply_update.apply(_zip(tmp_path / "bad.zip", files), app, io.StringIO())
    assert (app / "app.py").read_text() == "old" and not (tmp_path / "evil.py").exists()


def test_apply_rolls_back_on_failure(tmp_path, monkeypatch):
    app = tmp_path / "app"; app.mkdir(); (app / "app.py").write_text("old")
    package = _zip(tmp_path / "p.zip", {"app.py": "new", "VERSION": "4.1.0", "z.py": "z"})
    real = apply_update.shutil.copyfileobj
    calls = []

    def failing(src, dst):
        calls.append(1)
        if len(calls) == 3:
            raise OSError("disk full")
        real(src, dst)

    monkeypatch.setattr(apply_update.shutil, "copyfileobj", failing)
    with pytest.raises(OSError):
        apply_update.apply(package, app, io.StringIO())
    assert (app / "app.py").read_text() == "old" and not (app / "VERSION").exists()


def test_apply_route_closes_app_then_hands_package_to_applier(tmp_path, monkeypatch):
    # Restart only after a verified download; the applier starts as the app exits. / Chỉ khởi động lại khi đã tải xong và kiểm chứng.
    from app_server import app_updates

    monkeypatch.setattr(app_updates, "ROOT", tmp_path)  # An install, not this git checkout. / Bản cài, không phải thư mục git này.
    with pytest.raises(ValueError):
        app_updates.act("apply")
    package = tmp_path / "u.zip"; package.write_bytes(b"x")
    closed, spawned = [], []
    monkeypatch.setattr(app_updates.updater, "ready", package)
    monkeypatch.setitem(app_updates.updater.state, "status", "ready")
    monkeypatch.setattr(app_updates, "window", type("W", (), {"destroy": lambda self: closed.append(1)})())
    monkeypatch.setattr(app_updates, "spawn_apply", lambda root, p: spawned.append(p))
    monkeypatch.setattr(app_updates.threading, "Timer", lambda delay, fn: type("T", (), {"start": lambda self: fn()})())
    assert app_updates.act("apply")["status"] == "restarting" and closed == [1]
    app_updates.finish()
    assert spawned == [package]
    monkeypatch.setattr(app_updates, "pending", None)


@pytest.mark.parametrize("marker", ["dir", "file"])
def test_git_checkout_is_never_updated(tmp_path, monkeypatch, marker):
    # An update package would overwrite source files and app.py there. / Gói cập nhật sẽ ghi đè mã nguồn và app.py ở đó.
    from app_server import app_updates

    (tmp_path / ".git").mkdir() if marker == "dir" else (tmp_path / ".git").write_text("gitdir: elsewhere")
    _release(tmp_path, monkeypatch)
    worker = updater.Updater(tmp_path)
    assert worker.check()["status"] == "available"
    with pytest.raises(ValueError, match="mã nguồn"):
        worker.download()
    monkeypatch.setattr(app_updates, "ROOT", tmp_path)
    monkeypatch.setitem(app_updates.updater.state, "status", "ready")
    with pytest.raises(ValueError, match="mã nguồn"):
        app_updates.act("apply")
    updater.spawn_apply(tmp_path, tmp_path / "u.zip")
    assert not (tmp_path / "updates").exists()
