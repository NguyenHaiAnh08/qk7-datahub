"""Tên hiển thị và biểu tượng dùng chung cho agent và bộ cài."""
import os
import unicodedata

# NFC: mỗi chữ có dấu là một ký tự, để tên tệp khớp nhau ở mọi nơi so sánh
APP = unicodedata.normalize("NFC", "Bộ Quét Vân Tay - Trung Tâm Dữ Liệu Số")
EXE = APP + ".exe"
SETUP = "TQSQK7AgentSetup"

# Tên bản cũ, bộ cài mới phải tắt và dọn
OLD_APP = "QK7 Fingerprint Agent"
OLD_EXE = "QK7FingerprintAgent.exe"

# Logo Trường Quân sự QK7 (dùng chung với trang web)
ICON = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "frontend", "public", "favicon.ico")


def write_version_file(path, description, filename):
    """Thông tin hiện ở Properties > Details và Task Manager."""
    strings = {"CompanyName": "Trường Quân sự Quân khu 7", "FileDescription": description,
               "ProductName": APP, "OriginalFilename": filename, "FileVersion": "1.1.0", "ProductVersion": "1.1.0"}
    items = ", ".join(f"StringStruct({k!r}, {v!r})" for k, v in strings.items())
    with open(path, "w", encoding="utf-8") as f:
        f.write("VSVersionInfo(ffi=FixedFileInfo(filevers=(1, 1, 0, 0), prodvers=(1, 1, 0, 0)), kids=["
                f"StringFileInfo([StringTable('042A04B0', [{items}])]), "
                "VarFileInfo([VarStruct('Translation', [0x042A, 1200])])])\n")
