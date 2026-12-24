"""The installer ships every application package. / Bộ cài mang theo mọi gói mã của ứng dụng."""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BUILD_ONLY = {"tests", "tools", "installer", "pyinstaller", "packaging", ".venv", ".claude", ".archify", "data", "__pycache__", "docs"}


def _script():
    return next(ROOT.rglob("TroLyVanThu.iss")).read_text(encoding="utf-8-sig")


def test_every_python_package_of_the_app_is_copied_recursively():
    # The installer copies the staged folder whole; app_stage compiles every tracked app module into it.
    # Bộ cài chép nguyên thư mục đã dựng; app_stage biên dịch mọi module app được git theo dõi vào đó.
    script = _script()
    assert re.search(r'^Source: "\{#AppStage\}\\\*"; DestDir: "\{app\}\\\{#AppDir\}";.*recursesubdirs', script, re.M)
    assert not re.search(r'^Source: "[^"]*\*\.py"', script, re.M), "Bộ cài không được chép mã nguồn .py"
    sys.path.insert(0, str(ROOT / "packaging"))
    import app_stage
    shipped = {name.split("/")[0] for name, _ in app_stage.app_files() if "/" in name and name.endswith(".py")}
    packages = {path.relative_to(ROOT).parts[0] for path in ROOT.rglob("*.py")
                if len(path.relative_to(ROOT).parts) > 1 and path.relative_to(ROOT).parts[0] not in BUILD_ONLY}
    assert packages and packages <= shipped


def test_runtime_assets_are_copied():
    script = _script()
    assert "config.json" in script
    sys.path.insert(0, str(ROOT / "packaging"))
    import app_stage
    names = {name for name, _ in app_stage.app_files()}
    assert {"Luong2_Truy_Van/LUAT_TRA_LOI.txt", "web/index.html"} <= names


def test_installer_and_page_carry_the_release_version():
    version = (ROOT / "packaging" / "VERSION").read_text(encoding="utf-8").strip()
    assert re.search(rf'^#define AppVersion "{re.escape(version)}"$', _script(), re.M)
    assert f"<b>v{version}</b>" in (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    assert 'FileExists(AddBackslash(AppStage) + "TroLyTriThucSo.exe")' in _script()


def test_installer_offers_desktop_shortcut_optional_models_and_clean_uninstall():
    script = _script()
    assert re.search(r'^Name: "desktopicon";', script, re.M) and "{userdesktop}" in script
    # The formula model is optional, unchecked by default; source verification reuses the bundled 4B.
    # Model công thức là tùy chọn, mặc định bỏ chọn; xác minh nguồn dùng lại model 4B có sẵn.
    assert re.search(r'^Name: "oxr";.*Types: full', script, re.M) and 'Components: oxr' in script
    assert "qwen3.5-2b" not in script and 'Name: "verifier"' not in script
    # Uninstall removes generated files and asks before deleting the library. / Gỡ cài đặt xóa tệp sinh ra và hỏi trước khi xóa thư viện.
    assert "uninsneveruninstall" not in script and "CurUninstallStepChanged" in script and "DelTree" in script
