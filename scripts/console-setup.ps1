# scripts\console-setup.ps1 - Chinh cua so lenh dang mo (dung cho cua so may chu DNS).
# 1) Doi phong sang Consolas: "Terminal" va "Lucida Console" thieu chu Viet co dau nen hien thanh "?".
# 2) Tat QuickEdit: bam chuot vao cua so (tieu de hien "Select") se tam dung chuong trinh.
#    Can chep chu thi bam chuot phai len thanh tieu de, chon Edit > Mark.
# Chi tac dong cua so hien tai, khong ghi registry. Windows Terminal tu bo qua phan phong chu.
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Qk7Console {
    [StructLayout(LayoutKind.Sequential)]
    public struct COORD { public short X; public short Y; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct CONSOLE_FONT_INFOEX {
        public uint cbSize;
        public uint nFont;
        public COORD dwFontSize;
        public int FontFamily;
        public int FontWeight;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
        public string FaceName;
    }

    [DllImport("kernel32.dll")]
    static extern IntPtr GetStdHandle(int nStdHandle);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern bool GetCurrentConsoleFontEx(IntPtr handle, bool maximum, ref CONSOLE_FONT_INFOEX info);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern bool SetCurrentConsoleFontEx(IntPtr handle, bool maximum, ref CONSOLE_FONT_INFOEX info);

    [DllImport("kernel32.dll")]
    static extern bool GetConsoleMode(IntPtr handle, out uint mode);
    [DllImport("kernel32.dll")]
    static extern bool SetConsoleMode(IntPtr handle, uint mode);

    public static void DisableQuickEdit() {
        IntPtr handle = GetStdHandle(-10);
        uint mode;
        if (!GetConsoleMode(handle, out mode)) return;
        // 0x40 = QuickEdit, 0x80 = EXTENDED_FLAGS (bat buoc de thay doi QuickEdit)
        SetConsoleMode(handle, (mode & ~0x40u) | 0x80u);
    }

    public static void UseVietnameseFont() {
        IntPtr handle = GetStdHandle(-11);
        CONSOLE_FONT_INFOEX font = new CONSOLE_FONT_INFOEX();
        font.cbSize = (uint)Marshal.SizeOf(font);
        if (!GetCurrentConsoleFontEx(handle, false, ref font)) return;
        if (font.FaceName == "Consolas" || font.FaceName.StartsWith("Cascadia")) return;
        font.nFont = 0;
        font.dwFontSize.X = 0;
        font.dwFontSize.Y = 16;
        font.FontFamily = 54;
        font.FontWeight = 400;
        font.FaceName = "Consolas";
        SetCurrentConsoleFontEx(handle, false, ref font);
    }
}
'@
[Qk7Console]::DisableQuickEdit()
[Qk7Console]::UseVietnameseFont()
