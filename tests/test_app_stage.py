"""Shipped app folder: bytecode only, and a starter that never runs two versions mixed.
Thư mục app giao đi: chỉ bytecode, và app.py khởi động không bao giờ chạy lẫn hai phiên bản."""
import ast
import importlib.util
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "packaging"))
import app_stage  # noqa: E402


@pytest.fixture(scope="module")
def staged(tmp_path_factory):
    return app_stage.stage(tmp_path_factory.mktemp("stage") / "app", version="9.9.9")


def _values(starter):
    tree = ast.parse(starter.read_text(encoding="utf-8"))
    return {node.targets[0].id: ast.literal_eval(node.value) for node in tree.body
            if isinstance(node, ast.Assign) and node.targets[0].id in ("MAGIC", "LEGACY", "SHIPPED")}


def _copy(staged, tmp_path):
    app = tmp_path / "Local_PDF_RAG_v4"
    shutil.copytree(staged, app)
    return app


def _start(app, code="import sys; sys.argv[0]='app.py'"):
    """Run the starter's check, then `code`, like app.py does before the app. / Chạy bước kiểm của app.py rồi `code`."""
    script = f"import runpy,sys; sys.path.insert(0, {str(app)!r}); g=runpy.run_path({str(app / 'app.py')!r}); g['check'](); {code}"
    return subprocess.run([sys.executable, "-X", "utf8", "-I", "-c", script], cwd=app, capture_output=True, text=True, encoding="utf-8")


def test_stage_ships_bytecode_and_the_starter_only(staged):
    files = [p.relative_to(staged).as_posix() for p in staged.rglob("*") if p.is_file()]
    assert [f for f in files if f.endswith((".py", ".pyw"))] == ["app.py"]
    assert not list(staged.rglob("__pycache__"))
    assert {"app_main.pyc", "VERSION", "web/index.html", "Luong2_Truy_Van/hoi.pyc", "Luong2_Truy_Van/LUAT_TRA_LOI.txt",
            "update_service/apply_update.pyc"} <= set(files)
    assert all(p.read_bytes()[:4] == importlib.util.MAGIC_NUMBER for p in staged.rglob("*.pyc"))
    # No path of this machine inside the bytecode. / Bytecode không chứa đường dẫn của máy này.
    assert str(ROOT).encode() not in (staged / "Luong2_Truy_Van" / "hoi.pyc").read_bytes()
    values = _values(staged / "app.py")
    assert values["MAGIC"] == importlib.util.MAGIC_NUMBER.hex()
    assert "app.py" not in values["LEGACY"] and "Luong2_Truy_Van/hoi.py" in values["LEGACY"]
    assert set(values["SHIPPED"]) == {f for f in files if f.endswith(".pyc")}


def test_verify_stops_on_leaked_source(tmp_path):
    (tmp_path / "pkg").mkdir()
    (tmp_path / "pkg" / "x.py").write_text("")
    with pytest.raises(SystemExit):
        app_stage.verify(tmp_path)


def test_starter_removes_old_sources_keeps_user_files_and_is_rerunnable(staged, tmp_path):
    app = _copy(staged, tmp_path)
    shutil.copy2(ROOT / "Luong2_Truy_Van" / "hoi.py", app / "Luong2_Truy_Van" / "hoi.py")
    shutil.copy2(ROOT / "runtime_support" / "code_files.py", app / "runtime_support" / "code_files.py")
    (app / "runtime_support" / "__pycache__").mkdir()
    (app / "runtime_support" / "__pycache__" / "code_files.cpython-313.pyc").write_bytes(b"stale")
    (app / "my_notes.py").write_text("# user file\n", encoding="utf-8")
    probe = "import runtime_support.code_files as m; print(m.__file__)"
    for _ in range(2):
        result = _start(app, probe)
        assert result.returncode == 0, result.stderr
        assert result.stdout.strip().endswith("code_files.pyc")
    assert not (app / "Luong2_Truy_Van" / "hoi.py").exists() and not (app / "runtime_support" / "code_files.py").exists()
    assert (app / "my_notes.py").is_file()


def test_starter_stops_when_an_old_source_cannot_be_removed(staged, tmp_path):
    app = _copy(staged, tmp_path)
    old = app / "Luong2_Truy_Van" / "hoi.py"
    shutil.copy2(ROOT / "Luong2_Truy_Van" / "hoi.py", old)
    os.chmod(old, stat.S_IREAD)
    try:
        result = _start(app, "print('STARTED')")
    finally:
        os.chmod(old, stat.S_IWRITE | stat.S_IREAD)
    assert result.returncode == 3 and "STARTED" not in result.stdout
    assert "Không xóa được tệp cũ Luong2_Truy_Van/hoi.py" in result.stderr


def test_starter_stops_on_missing_bytecode_or_foreign_magic(staged, tmp_path):
    app = _copy(staged, tmp_path)
    (app / "Luong2_Truy_Van" / "hoi.pyc").unlink()
    result = _start(app)
    assert result.returncode == 3 and "Thiếu tệp Luong2_Truy_Van/hoi.pyc" in result.stderr
    starter = app / "app.py"
    starter.write_text(starter.read_text(encoding="utf-8").replace(importlib.util.MAGIC_NUMBER.hex(), "00000000", 1),
                       encoding="utf-8")
    result = _start(app)
    assert result.returncode == 3 and "bộ cài đầy đủ" in result.stderr


def test_compiled_applier_and_answer_script_run_without_sources(staged):
    applier = subprocess.run([sys.executable, "-X", "utf8", "-I", str(staged / "update_service" / "apply_update.pyc"), "--help"],
                             capture_output=True, text=True)
    assert applier.returncode == 0 and "package" in applier.stdout
    probe = ("import sys; sys.path.insert(0, sys.argv[1]); from pathlib import Path;"
             "from runtime_support.code_files import code_file;"
             "print(code_file(Path(sys.argv[1]) / 'Luong2_Truy_Van' / 'hoi.py').name)")
    result = subprocess.run([sys.executable, "-X", "utf8", "-I", "-c", probe, str(staged)], capture_output=True, text=True)
    assert result.stdout.strip() == "hoi.pyc", result.stderr


@pytest.mark.parametrize("marker", ["dir", "file"])
def test_starter_deletes_nothing_in_a_git_checkout(staged, tmp_path, marker):
    app = _copy(staged, tmp_path)
    (app / ".git").mkdir() if marker == "dir" else (app / ".git").write_text("gitdir: elsewhere")
    source = app / "Luong2_Truy_Van" / "hoi.py"
    shutil.copy2(ROOT / "Luong2_Truy_Van" / "hoi.py", source)
    result = _start(app, "print('STARTED')")
    assert result.returncode == 3 and "STARTED" not in result.stdout and ".git" in result.stderr
    assert source.is_file()


def test_starter_never_deletes_through_a_link(staged, tmp_path):
    # A junction inside the app pointing elsewhere is not followed. / Không đi qua junction trỏ ra ngoài.
    outside = tmp_path / "outside"
    (outside).mkdir()
    shutil.copy2(ROOT / "Luong2_Truy_Van" / "hoi.py", outside / "hoi.py")
    app = _copy(staged, tmp_path)
    shutil.rmtree(app / "Luong2_Truy_Van")
    subprocess.run(["cmd", "/c", "mklink", "/J", str(app / "Luong2_Truy_Van"), str(outside)], check=True, capture_output=True)
    try:
        _start(app)
        assert (outside / "hoi.py").is_file()
    finally:
        os.rmdir(app / "Luong2_Truy_Van")  # Removes the link only. / Chỉ gỡ liên kết.


def test_legacy_list_stays_inside_app_folders(staged):
    legacy = _values(staged / "app.py")["LEGACY"]
    assert legacy and not [n for n in legacy if n.split("/")[0] in {"models", "tools", "branding", ".venv", "runtime", "data",
                                                                     "updates", ".git"} or ".." in n.split("/")]
