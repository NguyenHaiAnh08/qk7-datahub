"""Build the in-app update package and manifest, and optionally publish a GitHub release.
Tạo gói cập nhật trong app và manifest, có thể đăng bản phát hành lên GitHub.

Usage / Cách dùng (from the v4 folder / tại thư mục v4):
  .venv\\Scripts\\python.exe packaging\\release.py                 # build files only / chỉ tạo tệp
  .venv\\Scripts\\python.exe packaging\\release.py --full          # runtime or models changed / runtime hoặc model đổi
  .venv\\Scripts\\python.exe packaging\\release.py --publish       # also upload with gh (needs `gh auth login`)
"""
import argparse
import hashlib
import json
import subprocess
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "packaging" / "installer" / "dist"
REPO = "tuinehihi/Tro_ly_Tri_Thuc_So"
# Same rules as the installer: app code and assets, never build tools, tests or data.
# Cùng quy tắc với bộ cài: mã và tài nguyên app, không có công cụ build, test hay dữ liệu.
BUILD_ONLY = {"tests", "tools", "packaging", ".venv", ".claude", ".archify", "data", "updates", "__pycache__", "build-exe", "build-setup"}
SKIP_FILES = {"vision_backup.py"}
EXTRA = ("Luong2_Truy_Van/LUAT_TRA_LOI.txt",)


def package_files():
    """(archive name, source path) pairs of the update package. / Các cặp (tên trong gói, đường dẫn nguồn)."""
    # Only files git tracks, so stray local folders never ship. / Chỉ tệp git theo dõi, để thư mục rác cục bộ không lọt vào gói.
    tracked = subprocess.run(["git", "ls-files", "-z", "--", "*.py", "web/*"], cwd=ROOT, check=True,
                             capture_output=True).stdout.decode("utf-8").split("\0")
    files = []
    for name in sorted(filter(None, tracked)):
        parts = name.split("/")
        if parts[0].startswith(".") or any(p in BUILD_ONLY for p in parts) or parts[-1] in SKIP_FILES:
            continue
        files.append((name, ROOT / name))
    files += [(name, ROOT / name) for name in EXTRA]
    if (ROOT / "TroLyTriThucSo.exe").is_file():
        files.append(("TroLyTriThucSo.exe", ROOT / "TroLyTriThucSo.exe"))
    return files


def build(version, full, min_version):
    """Write the zip and update-manifest.json into the dist folder. / Ghi gói zip và update-manifest.json vào thư mục dist."""
    DIST.mkdir(parents=True, exist_ok=True)
    package = DIST / f"TroLyTriThucSo_update_v{version}.zip"
    with zipfile.ZipFile(package, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, path in package_files():
            archive.write(path, name)
        archive.writestr("VERSION", version + "\n")
    digest = hashlib.sha256(package.read_bytes()).hexdigest()
    manifest = {"version": version, "full_installer_required": full, "min_version": min_version,
                "app_package": {"name": package.name, "sha256": digest, "size": package.stat().st_size}}
    target = DIST / "update-manifest.json"
    target.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    return package, target


def installer_assets(version):
    """The split installer of this version (setup EXE + .bin slices). / Bộ cài tách tệp của phiên bản này."""
    return sorted(DIST.glob(f"TroLyTriThucSo_setup_v{version}*"))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--full", action="store_true", help="Bản này đổi runtime/model: người dùng phải tải bộ cài đầy đủ")
    p.add_argument("--min-version", default="0.0.0", help="Bản cũ hơn mức này phải cài lại đầy đủ")
    p.add_argument("--notes", default="", help="Ghi chú phát hành")
    p.add_argument("--publish", action="store_true", help="Đăng lên GitHub bằng gh")
    a = p.parse_args()
    version = (ROOT / "packaging" / "VERSION").read_text(encoding="utf-8").strip()
    package, manifest = build(version, a.full, a.min_version)
    assets = [package, manifest, *installer_assets(version)]
    print("\n".join(f"{x.name}  {x.stat().st_size / 1024 ** 2:,.1f} MB" for x in assets))
    if a.publish:
        if not installer_assets(version):
            p.error("Chưa có bộ cài của phiên bản này trong packaging/installer/dist.")
        subprocess.run(["gh", "release", "create", "v" + version, "--repo", REPO, "--title", f"Trợ lý Tri Thức Số {version}",
                        "--notes", a.notes or f"Phiên bản {version}", *map(str, assets)], check=True)


if __name__ == "__main__":
    main()
