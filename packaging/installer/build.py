"""Build Inno Setup 6 with local Python, checkpoints and GGUF models. / Biên dịch bộ cài Inno Setup 6 với Python cục bộ, checkpoint và model GGUF."""
import argparse
import os
from pathlib import Path
import shutil
import site
import subprocess
import sys
from tempfile import TemporaryDirectory


def stage_runtime(destination, crt):
    """Copy Python, its standard library and the needed site-packages. / Chép Python, thư viện chuẩn và các gói cần thiết."""
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    base = Path(sys.base_prefix)
    destination.mkdir()
    for name in ("python.exe", "python3.dll", "python313.dll", "LICENSE.txt", "vcruntime140.dll", "vcruntime140_1.dll"):
        shutil.copy2(base / name, destination)
    shutil.copytree(base / "DLLs", destination / "DLLs")
    shutil.copytree(base / "Lib", destination / "Lib",
                    ignore=shutil.ignore_patterns("site-packages", "__pycache__", "test", "tests"))
    # Only libraries the app uses; build/test tools and unused stacks stay out. / Chỉ thư viện app dùng; bỏ công cụ build/test và thư viện thừa.
    from dependencies import ignore
    shutil.copytree(Path(site.getsitepackages()[-1]), destination / "Lib" / "site-packages", ignore=ignore)
    for folder in (crt, *crt.parent.glob("Microsoft.VC*.OpenMP")):
        for dll in folder.glob("*.dll"):
            shutil.copy2(dll, destination)


def main():
    scripts = Path(__file__).resolve().parent
    root = scripts.parents[1]  # packaging/installer → app root. / packaging/installer → thư mục gốc app.
    program_files = Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"))
    inno = [
        program_files / "Inno Setup 6" / "ISCC.exe",
        root.parent / "Local_PDF_RAG_v3" / ".pytest_cache" / "inno6" / "ISCC.exe",
    ]
    redist = sorted(program_files.glob("Microsoft Visual Studio/*/*/VC/Redist/MSVC/[0-9]*/x64/Microsoft.VC*.CRT"))
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--iscc", type=Path, default=next((path for path in inno if path.is_file()), None))
    parser.add_argument("--crt", type=Path, default=redist[-1] if redist else None)
    parser.add_argument("--prepare-runtime", action="store_true",
                        help="Tạo packaging/installer/runtime và EXE ứng dụng để biên dịch bằng Inno Setup Compiler.")
    args = parser.parse_args()
    if sys.version_info[:2] != (3, 13) or sys.prefix == sys.base_prefix:
        parser.error("Chạy bằng Python 3.13 trong .venv của v4.")
    if not args.crt or not (args.crt / "msvcp140.dll").is_file():
        parser.error("Cần thư mục Microsoft VC CRT x64. Chỉ định bằng --crt.")
    if not args.prepare_runtime and (not args.iscc or not args.iscc.is_file()):
        parser.error("Cần ISCC.exe của Inno Setup 6. Chỉ định bằng --iscc.")
    prepared = scripts / "runtime"
    if args.prepare_runtime and prepared.exists():
        parser.error(f"{prepared} đã tồn tại. Dời thư mục đó trước khi chuẩn bị runtime mới.")

    subprocess.run([sys.executable, "-B", str(root / "packaging" / "pyinstaller" / "build.py")], check=True)
    sys.path.insert(0, str(root / "packaging"))
    import app_stage
    with TemporaryDirectory(prefix="build-setup-", dir=scripts) as temp:
        runtime = Path(temp) / "runtime"
        stage_runtime(runtime, args.crt)
        # App as bytecode, compiled by the very Python being shipped. / App dạng bytecode, biên dịch bằng đúng Python được đóng gói.
        app = app_stage.stage(runtime_python=runtime / "python.exe")
        if args.prepare_runtime:
            runtime.rename(prepared)
            print(f"Runtime ready: {prepared}. Open {scripts / 'TroLyVanThu.iss'} in Inno Setup Compiler.")
            return
        subprocess.run([str(args.iscc), "/Qp", f"/DPythonRuntime={runtime}", f"/DAppStage={app}",
                        str(scripts / "TroLyVanThu.iss")], cwd=scripts, check=True)


if __name__ == "__main__":
    main()
