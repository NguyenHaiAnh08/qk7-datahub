"""Bộ Quét Vân Tay - Trung Tâm Dữ Liệu Số — bộ cài 1 file (không cần quyền admin).

  TQSQK7AgentSetup-V2.exe              → cài đặt
  TQSQK7AgentSetup-V2.exe /uninstall   → gỡ cài đặt   (cũng là Uninstall.exe trong thư mục cài)
  TQSQK7AgentSetup-V2.exe /silent      → cài không hỏi

Bản V.2 KHÔNG tự chạy cùng Windows: khi cần quét thì mở lối tắt trên Desktop. Cài đè sẽ xoá mục tự chạy của bản cũ.
"""
import base64, ctypes, os, subprocess, sys, shutil, tempfile, time, winreg

from brand import APP, EXE, LABEL, OLD_APP, OLD_EXE, VERSION

# Thư mục cài và khoá registry giữ tên cũ để cài đè lên bản trước, không mất device_id
INSTALL_DIR = os.path.join(os.environ.get("LOCALAPPDATA", os.path.expanduser("~")), "QK7Agent")
RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
UNINSTALL_KEY = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\QK7FingerprintAgent"
FLAGS = {a.lower() for a in sys.argv[1:]}
SILENT = "/silent" in FLAGS
NOWND = 0x08000000  # CREATE_NO_WINDOW

def msg(text, style=0x40):  # 0x40 info, 0x10 error, 0x24 yes/no
    if SILENT:
        return 6
    return ctypes.windll.user32.MessageBoxW(0, text, APP, style)

def res(name):
    return os.path.join(getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__))), name)

def run(cmd, **kw):
    # Không dùng text=True: tiếng Việt trong kết quả lệnh có thể không giải mã được
    return subprocess.run(cmd, capture_output=True, creationflags=NOWND, **kw)

def kill_agent():
    for name in (EXE, OLD_EXE):
        run(["taskkill", "/F", "/IM", name])
    time.sleep(1.0)

# Shortcut rỗng: phần đầu 76 byte theo định dạng .lnk (MS-SHLLINK)
EMPTY_LNK = base64.b64encode(
    bytes.fromhex("4c0000000114020000000000c000000000000046") + bytes(40) + b"\x01" + bytes(15)).decode()

def shortcut(path, target, workdir):
    # WScript.Shell không ghi được chữ ngoài bảng mã Windows (ộ, ữ, ệ...): tạo shortcut rỗng tên không dấu,
    # đặt đích bằng Shell.Application (Unicode), rồi Python đổi sang tên có dấu.
    tmp_dir = tempfile.mkdtemp(prefix="qk7lnk", dir=workdir)
    tmp = os.path.join(tmp_dir, "s.lnk")
    ps = ("$ErrorActionPreference='Stop';Set-Location -LiteralPath $env:QK7_TMP;"
          "$f=(New-Object -ComObject Shell.Application).NameSpace($env:QK7_TMP);"
          "[IO.File]::WriteAllBytes((Join-Path $env:QK7_TMP 's.lnk'),[Convert]::FromBase64String($env:QK7_LNK));"
          "$l=$f.ParseName('s.lnk').GetLink;$l.Path=$env:QK7_TARGET;$l.WorkingDirectory=$env:QK7_WORK;"
          "$l.ShowCommand=7;$l.Save()")
    try:
        r = run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps],
                env={**os.environ, "QK7_TMP": tmp_dir, "QK7_TARGET": target, "QK7_WORK": workdir, "QK7_LNK": EMPTY_LNK})
        if r.returncode != 0:
            return False
        os.makedirs(os.path.dirname(path), exist_ok=True)
        shutil.copyfile(tmp, path)
        return True
    except OSError:
        return False
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)

def start_menu(app=APP):
    return os.path.join(os.environ["APPDATA"], r"Microsoft\Windows\Start Menu\Programs", app + ".lnk")

def desktop(app=APP):
    # Hỏi Windows: Desktop có thể nằm trong OneDrive và mang tên tiếng Việt
    buf = ctypes.create_unicode_buffer(260)
    if ctypes.windll.shell32.SHGetFolderPathW(None, 0x10, None, 0, buf) != 0:  # CSIDL_DESKTOPDIRECTORY
        return os.path.join(os.path.expanduser("~"), "Desktop", app + ".lnk")
    return os.path.join(buf.value, app + ".lnk")

def remove_files(*paths):
    for p in paths:
        try: os.remove(p)
        except OSError: pass

def remove_autostart():
    """Xoá mục tự chạy cùng Windows mà bản 1.x (và bản tên cũ) đã đăng ký."""
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY, 0, winreg.KEY_SET_VALUE) as k:
            winreg.DeleteValue(k, "QK7FingerprintAgent")
    except OSError:
        pass
    # Tác vụ lịch của bản rất cũ. Chạy quyền cao nên có thể cần quyền quản trị; không tắt được thì bỏ qua
    run(["schtasks", "/Change", "/TN", "QK7_Fingerprint_Agent", "/DISABLE"])

def remove_old_version():
    """Dọn tệp và shortcut của bản mang tên cũ."""
    remove_files(os.path.join(INSTALL_DIR, OLD_EXE), start_menu(OLD_APP), desktop(OLD_APP), start_menu(APP), desktop(APP),
                 os.path.join(os.path.expanduser("~"), "Desktop", OLD_APP + ".lnk"))

def install():
    if msg(f"Cài đặt {LABEL} vào:\n{INSTALL_DIR}\n\nTiếp tục?", 0x24) != 6:
        return
    try:
        kill_agent()
        os.makedirs(INSTALL_DIR, exist_ok=True)
        target = os.path.join(INSTALL_DIR, EXE)
        shutil.copy2(res(EXE), target)
        shutil.copy2(sys.executable, os.path.join(INSTALL_DIR, "Uninstall.exe"))
        remove_old_version()
        links_ok = all([shortcut(p, target, INSTALL_DIR) for p in (start_menu(LABEL), desktop(LABEL))])
        remove_autostart()
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, UNINSTALL_KEY) as k:
            for n, v in (("DisplayName", LABEL), ("DisplayVersion", VERSION), ("DisplayIcon", target), ("Publisher", "Trường Quân sự Quân khu 7"), ("InstallLocation", INSTALL_DIR),
                         ("UninstallString", f'"{os.path.join(INSTALL_DIR, "Uninstall.exe")}" /uninstall')):
                winreg.SetValueEx(k, n, 0, winreg.REG_SZ, v)
        subprocess.Popen([target], cwd=INSTALL_DIR, creationflags=0x00000010)  # CREATE_NEW_CONSOLE
        msg(f"Đã cài đặt xong.\n\n• Agent đang chạy (cửa sổ console — hãy giữ mở).\n"
            f"• Không tự chạy cùng Windows: khi cần quét hãy mở \"{LABEL}\" trên Desktop.\n• Lần đầu Windows hỏi cài chứng chỉ: bấm Yes, rồi mở lại trình duyệt."
            + ("" if links_ok else f"\n\nKhông tạo được shortcut. Mở agent tại:\n{target}"))
    except Exception as e:
        msg(f"Cài đặt thất bại:\n{e}", 0x10)
        sys.exit(1)

def uninstall():
    if msg(f"Gỡ cài đặt {LABEL}?", 0x24) != 6:
        return
    kill_agent()
    remove_files(start_menu(LABEL), desktop(LABEL))
    remove_old_version()
    remove_autostart()
    try: winreg.DeleteKey(winreg.HKEY_CURRENT_USER, UNINSTALL_KEY)
    except OSError: pass
    # xóa thư mục cài sau khi tiến trình này thoát
    # Đường dẫn truyền qua biến môi trường, câu lệnh là chữ cố định: tên thư mục không thể biến thành lệnh khác
    subprocess.Popen(
        ["powershell", "-NoProfile", "-NonInteractive", "-Command",
         "Start-Sleep -Seconds 2; Remove-Item -LiteralPath $env:QK7_REMOVE_DIR -Recurse -Force"],
        env={**os.environ, "QK7_REMOVE_DIR": INSTALL_DIR},
        cwd=os.environ.get("SystemRoot", r"C:\Windows"),  # không đứng trong thư mục sắp xóa
        creationflags=NOWND)
    msg("Đã gỡ cài đặt.")

if __name__ == "__main__":
    uninstall() if "/uninstall" in FLAGS else install()
