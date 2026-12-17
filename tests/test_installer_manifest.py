"""The installer ships every application package. / Bộ cài mang theo mọi gói mã của ứng dụng."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BUILD_ONLY = {"tests", "tools", "installer", "pyinstaller", "packaging", ".venv", ".claude", ".archify", "data", "__pycache__"}


def _script():
    return next(ROOT.rglob("TroLyVanThu.iss")).read_text(encoding="utf-8-sig")


def test_every_python_package_of_the_app_is_copied_recursively():
    script = _script()
    rule = re.search(r'^Source: "[.\\]+\\\*\.py";.*Excludes: "([^"]*)";.*recursesubdirs', script, re.M)
    assert rule, "Bộ cài phải chép đệ quy mọi file .py"
    excluded = {part.strip("\\*") for part in rule[1].split(",")}
    packages = {path.relative_to(ROOT).parts[0] for path in ROOT.rglob("*.py")
                if len(path.relative_to(ROOT).parts) > 1 and path.relative_to(ROOT).parts[0] not in BUILD_ONLY}
    assert packages and not packages & excluded


def test_runtime_assets_are_copied():
    script = _script()
    for asset in ("LUAT_TRA_LOI.txt", "config.json", r"web\*"):
        assert asset in script


def test_installer_and_page_carry_the_release_version():
    version = (ROOT / "packaging" / "VERSION").read_text(encoding="utf-8").strip()
    assert re.search(rf'^#define AppVersion "{re.escape(version)}"$', _script(), re.M)
    assert f"<b>v{version}</b>" in (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    assert '"..\\..\\TroLyTriThucSo.exe"' in _script()


def test_installer_offers_desktop_shortcut_optional_models_and_clean_uninstall():
    script = _script()
    assert re.search(r'^Name: "desktopicon";', script, re.M) and "{userdesktop}" in script
    # The formula model is optional, unchecked by default; source verification reuses the bundled 4B.
    # Model công thức là tùy chọn, mặc định bỏ chọn; xác minh nguồn dùng lại model 4B có sẵn.
    assert re.search(r'^Name: "oxr";.*Types: full', script, re.M) and 'Components: oxr' in script
    assert "qwen3.5-2b" not in script and 'Name: "verifier"' not in script
    # Uninstall removes generated files and asks before deleting the library. / Gỡ cài đặt xóa tệp sinh ra và hỏi trước khi xóa thư viện.
    assert "uninsneveruninstall" not in script and "CurUninstallStepChanged" in script and "DelTree" in script
