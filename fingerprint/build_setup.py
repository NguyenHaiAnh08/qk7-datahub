"""Build bộ cài 1 file: dist/TQSQK7AgentSetup.exe
Dùng: python build_setup.py --server trungtamdulieuso.tqsqk7.edu --ip 192.168.1.229
"""
import argparse, os, shutil, subprocess, sys

import brand

sys.stdout.reconfigure(encoding="utf-8")
HERE = os.path.dirname(os.path.abspath(__file__))
ap = argparse.ArgumentParser(); ap.add_argument("--server", required=True)
a, extra = ap.parse_known_args()  # --port, --ip, --fallback-port, --ca được chuyển nguyên cho build_exe.py
subprocess.check_call([sys.executable, os.path.join(HERE, "build_exe.py"), "--server", a.server, *extra], cwd=HERE)
agent = os.path.join(HERE, "dist", brand.EXE)
work = os.path.join(HERE, "build_tmp_setup")
os.makedirs(work, exist_ok=True)
version_file = os.path.join(HERE, "build_cfg", "version_setup.txt")
brand.write_version_file(version_file, "Bộ cài " + brand.APP, brand.SETUP + ".exe")
subprocess.check_call([sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--onefile", "--windowed",
    "--name", brand.SETUP, "--icon", brand.ICON, "--version-file", version_file, "--distpath", os.path.join(HERE, "dist"),
    "--workpath", work, "--specpath", work,
    "--add-data", f"{agent};.", os.path.join(HERE, "installer_setup.py")], cwd=HERE)
for d in ("build_cfg", "build_tmp", "build_tmp_setup"):  # có BRIDGE_TOKEN và khoá riêng, không để lại
    shutil.rmtree(os.path.join(HERE, d), ignore_errors=True)
print("\n[OK] Setup: " + os.path.join(HERE, "dist", brand.SETUP + ".exe"))
