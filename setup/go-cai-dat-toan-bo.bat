@echo off
chcp 65001 >nul
setlocal
title QK7 DATAHUB - TRINH GO CAI DAT TOAN BO DU AN (SACH 100%)

REM ==============================================================================
REM setup\go-cai-dat-toan-bo.bat
REM
REM Muc tieu:
REM   Go bo HOAN TOAN 100% du an QK7 DataHub sau khi cai dat sang may khac bang
REM   setup\cai-dat-may-moi-offline.bat (ke ca moi file an, thu muc dotfile,
REM   Junction vong lap, duong dan >260 ky tu, Python313, PATH, Ollama models,
REM   Database SQL Server + file .bak, chung chi RootCA + mkcert, hosts, Firewall,
REM   Fingerprint Agent, file tam %TEMP%, va tuy chon go luon phan mem nen).
REM
REM Co che tu tach khoi thu muc du an (Self-Relocate -> Self-Delete):
REM   Script tu sao chep sang %TEMP% va chay tu %TEMP% de KHONG bao gio giu khoa
REM   thu muc du an dang bi xoa. Sau khi hoan tat, ban sao trong %TEMP% cung tu
REM   xoa vinh vien -> DAM BAO 100% KHONG CON SOT BAT KY FILE NAO.
REM
REM Cach dung:
REM   - Click dup truc tiep tu <ThuMucDuAn>\setup\go-cai-dat-toan-bo.bat
REM   - Hoac copy ra Desktop / o USB (vd F:\QK7_Migrate\) roi click dup chay.
REM   - Hoac truyen duong dan du an: go-cai-dat-toan-bo.bat "E:\trungtamdulieuso\qk7-datahub"
REM ==============================================================================

set "QK7_SELF=%~f0"
set "QK7_ARG1=%~1"

net session >nul 2>&1
if %errorlevel% neq 0 (
    echo [ADMIN] Dang xin quyen Administrator de dung dich vu, go du an, SQL, SSL, hosts va Firewall...
    powershell -NoProfile -Command "if ($env:QK7_ARG1) { Start-Process -FilePath $env:QK7_SELF -ArgumentList ('\"' + $env:QK7_ARG1 + '\"') -Verb RunAs } else { Start-Process -FilePath $env:QK7_SELF -Verb RunAs }"
    exit /b
)

if not "%QK7_RELOCATED%"=="1" (
    set "QK7_ORIG_BAT=%~f0"
    set "QK7_ORIG_ARG=%~1"
    set "QK7_RELOCATED=1"
    set "QK7_TMP_BAT=%TEMP%\qk7_uninstaller_%RANDOM%_%RANDOM%.bat"
    goto :relocate_run
)
goto :run_ps

:relocate_run
copy /y "%QK7_ORIG_BAT%" "%QK7_TMP_BAT%" >nul
cd /d "%TEMP%"
start "QK7 DATAHUB - GO CAI DAT TOAN BO (SACH 100%)" cmd.exe /c ""%QK7_TMP_BAT%""
exit /b 0

:run_ps
cd /d "%TEMP%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$raw = (Get-Content -LiteralPath $env:QK7_SELF -Encoding UTF8) -join [Environment]::NewLine; $parts = $raw -split ('#__PS_' + 'START__'); if ($parts.Length -lt 2) { Write-Error 'Khong doc duoc khoi PowerShell nhung trong file .bat'; exit 99 }; & ([ScriptBlock]::Create($parts[1])) $env:QK7_ORIG_BAT $env:QK7_ORIG_ARG $env:QK7_SELF; exit $LASTEXITCODE"
set "PS_ERR=%errorlevel%"
if %PS_ERR% neq 0 (
    echo.
    echo [LOI] Qua trinh go cai dat chua hoan tat hoac da bi huy ^(Ma: %PS_ERR%^).
    pause
)
if "%QK7_RELOCATED%"=="1" (
    start "" /b powershell.exe -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Remove-Item -LiteralPath $env:QK7_SELF -Force -ErrorAction SilentlyContinue"
)
exit /b %PS_ERR%
#__PS_START__
param(
    [string]$OrigBatPath,
    [string]$ArgTargetDir,
    [string]$RunnerBatPath
)

$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

# Tat QuickEdit Mode + Ho tro Broadcast WM_SETTINGCHANGE khi cap nhat PATH
try {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Qk7UninstallWin32 {
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern IntPtr GetStdHandle(int nStdHandle);
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool GetConsoleMode(IntPtr hConsoleHandle, out uint lpMode);
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool SetConsoleMode(IntPtr hConsoleHandle, uint dwMode);
    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
    public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);

    public static void DisableQuickEdit() {
        IntPtr h = GetStdHandle(-10);
        uint mode;
        if (GetConsoleMode(h, out mode)) {
            mode &= ~0x0040u;
            mode |= 0x0080u;
            SetConsoleMode(h, mode);
        }
    }

    public static void BroadcastEnvChange() {
        UIntPtr result;
        SendMessageTimeout(new IntPtr(0xffff), 0x001A, UIntPtr.Zero, "Environment", 0x0002, 2000, out result);
    }
}
"@ -ErrorAction SilentlyContinue
    [Qk7UninstallWin32]::DisableQuickEdit()
} catch {}

# ==============================================================================
# HAM HIEN THI TIEN TRINH & TIEN ICH
# ==============================================================================
function Write-Header([string]$Text) {
    Write-Host ""
    Write-Host "========================================================================" -ForegroundColor Red
    Write-Host "  $Text" -ForegroundColor White
    Write-Host "========================================================================" -ForegroundColor Red
}

function Write-Step([int]$Pct, [string]$Title) {
    $filled = [math]::Floor($Pct / 5)
    $empty  = 20 - $filled
    $bar    = ('#' * $filled) + ('-' * $empty)
    try { $Host.UI.RawUI.WindowTitle = "QK7 DataHub Uninstall [$Pct%] - $Title" } catch {}
    Write-Host ""
    Write-Host "========================================================================" -ForegroundColor DarkCyan
    Write-Host ("  TIEN TRINH GO: [{0}] {1,3}%  |  {2}" -f $bar, $Pct, $Title) -ForegroundColor Yellow
    Write-Host "========================================================================" -ForegroundColor DarkCyan
}

function Write-Info([string]$Msg)    { Write-Host "  [INFO]     $Msg" -ForegroundColor Cyan }
function Write-Done([string]$Msg)    { Write-Host "  [DA XOA]   $Msg" -ForegroundColor Green }
function Write-Skip([string]$Msg)    { Write-Host "  [KHONG CO] $Msg" -ForegroundColor DarkGray }
function Write-WarnMsg([string]$Msg) { Write-Host "  [CANH BAO] $Msg" -ForegroundColor DarkYellow }
function Write-Fail([string]$Msg)    { Write-Host "  [CON SOT]  $Msg" -ForegroundColor Red }

function To-ExtPath([string]$PathStr) {
    if ([string]::IsNullOrWhiteSpace($PathStr)) { return $PathStr }
    $clean = $PathStr.TrimEnd('\')
    if ($clean -match '^\\\\\?\\') { return $clean }
    if ($clean -match '^[A-Za-z]:\\') { return '\\?\' + $clean }
    if ($clean -match '^\\\\[^\\]') { return '\\?\UNC\' + $clean.Substring(2) }
    return $clean
}

function Test-PathExistsSafe([string]$PathStr) {
    if ([string]::IsNullOrWhiteSpace($PathStr)) { return $false }
    $ext = To-ExtPath $PathStr
    try {
        if ([System.IO.Directory]::Exists($ext) -or [System.IO.File]::Exists($ext)) { return $true }
    } catch {}
    return (Test-Path -LiteralPath $PathStr -ErrorAction SilentlyContinue)
}

function Is-ProtectedSystemPath([string]$PathStr) {
    if ([string]::IsNullOrWhiteSpace($PathStr)) { return $true }
    $norm = $PathStr.Trim().TrimEnd('\').ToUpperInvariant()
    if ($norm -match '^[A-Z]:$') { return $true }
    $sysRoot = ($env:SystemRoot).TrimEnd('\').ToUpperInvariant()
    $progFiles = ($env:ProgramFiles).TrimEnd('\').ToUpperInvariant()
    $progX86 = if (${env:ProgramFiles(x86)}) { (${env:ProgramFiles(x86)}).TrimEnd('\').ToUpperInvariant() } else { '' }
    $userProf = ($env:USERPROFILE).TrimEnd('\').ToUpperInvariant()
    $localApp = ($env:LOCALAPPDATA).TrimEnd('\').ToUpperInvariant()
    $roamApp  = ($env:APPDATA).TrimEnd('\').ToUpperInvariant()
    $progData = ($env:ProgramData).TrimEnd('\').ToUpperInvariant()

    $blocked = @(
        $sysRoot,
        "$sysRoot\SYSTEM32",
        "$sysRoot\SYSWOW64",
        $progFiles,
        $progX86,
        'C:\USERS',
        $userProf,
        "$userProf\APPDATA",
        $localApp,
        "$localApp\PROGRAMS",
        $roamApp,
        $progData,
        "$userProf\DESKTOP",
        "$userProf\DOCUMENTS",
        "$userProf\DOWNLOADS"
    ) | Where-Object { $_ }

    foreach ($b in $blocked) {
        if ($norm -eq $b) { return $true }
    }
    return $false
}

function Is-MigrateSourceDir([string]$ProjectDir) {
    if ([string]::IsNullOrWhiteSpace($ProjectDir)) { return $false }
    $parent = Split-Path -Parent ($ProjectDir.TrimEnd('\'))
    if (-not $parent) { return $false }
    $parentName = Split-Path -Leaf $parent
    $markers = 0
    if (Test-Path -LiteralPath (Join-Path $parent 'Python313\python.exe')) { $markers++ }
    if (Test-Path -LiteralPath (Join-Path $parent 'ollama_models\manifests')) { $markers++ }
    if (Test-Path -LiteralPath (Join-Path $parent 'QK7_ThuVienSo.bak')) { $markers++ }
    if (Test-Path -LiteralPath (Join-Path $parent 'Installers')) { $markers++ }
    if ($markers -ge 2) { return $true }
    if ($parentName -ieq 'QK7_Migrate' -and $markers -ge 1) { return $true }
    return $false
}

# Xoa moi Junction / Symlink (Reparse Point) ma KHONG bao gio di vao dich cua no (chong vong lap vo han!)
function Remove-ReparsePointsIterative([string]$RootDir) {
    if (-not (Test-PathExistsSafe $RootDir)) { return }
    $extRoot = To-ExtPath $RootDir
    try {
        $rootAttr = [System.IO.File]::GetAttributes($extRoot)
        if (($rootAttr -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
            try {
                if (($rootAttr -band [System.IO.FileAttributes]::ReadOnly) -ne 0) {
                    [System.IO.File]::SetAttributes($extRoot, ($rootAttr -band (-bnot [System.IO.FileAttributes]::ReadOnly)))
                }
                [System.IO.Directory]::Delete($extRoot, $false)
            } catch {
                & cmd.exe /c "fsutil reparsepoint delete `"$RootDir`" >nul 2>&1"
                & cmd.exe /c "rd `"$RootDir`" >nul 2>&1"
            }
            return
        }
    } catch {}

    $stack = New-Object System.Collections.Generic.Stack[string]
    $stack.Push($extRoot)

    while ($stack.Count -gt 0) {
        $cur = $stack.Pop()
        try {
            $subDirs = [System.IO.Directory]::EnumerateDirectories($cur)
            foreach ($d in $subDirs) {
                try {
                    $attr = [System.IO.File]::GetAttributes($d)
                    if (($attr -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
                        # Day la Junction/Symlink -> xoa CHI ban than lien ket, KHONG duyet sau vao ben trong
                        try {
                            if (($attr -band [System.IO.FileAttributes]::ReadOnly) -ne 0) {
                                [System.IO.File]::SetAttributes($d, ($attr -band (-bnot [System.IO.FileAttributes]::ReadOnly)))
                            }
                            [System.IO.Directory]::Delete($d, $false)
                        } catch {
                            $plain = $d -replace '^\\\\\?\\', ''
                            & cmd.exe /c "fsutil reparsepoint delete `"$plain`" >nul 2>&1"
                            & cmd.exe /c "rd `"$plain`" >nul 2>&1"
                        }
                    } else {
                        $stack.Push($d)
                    }
                } catch {}
            }
        } catch {}

        # Xoa symlink file (neu co)
        try {
            $files = [System.IO.Directory]::EnumerateFiles($cur)
            foreach ($f in $files) {
                try {
                    $fAttr = [System.IO.File]::GetAttributes($f)
                    if (($fAttr -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
                        [System.IO.File]::SetAttributes($f, [System.IO.FileAttributes]::Normal)
                        [System.IO.File]::Delete($f)
                    }
                } catch {}
            }
        } catch {}
    }
}

# Xoa 100% thu muc hoac file (ho tro file an/he thong/read-only, duong dan >260 ky tu, junction, ACL khoa)
function Remove-Path100Percent([string]$TargetPath, [string]$Label = '') {
    if ([string]::IsNullOrWhiteSpace($TargetPath)) { return $true }
    $TargetPath = $TargetPath.TrimEnd('\')
    if (Is-ProtectedSystemPath $TargetPath) {
        Write-Fail "TU CHOI XOA thu muc he thong duoc bao ve: $TargetPath"
        return $false
    }
    if (-not (Test-PathExistsSafe $TargetPath)) {
        if ($Label) { Write-Skip "$Label ($TargetPath)" }
        return $true
    }

    $extPath = To-ExtPath $TargetPath

    # Truong hop la FILE don le
    if ([System.IO.File]::Exists($extPath)) {
        try {
            [System.IO.File]::SetAttributes($extPath, [System.IO.FileAttributes]::Normal)
            [System.IO.File]::Delete($extPath)
        } catch {
            & attrib.exe -r -h -s "$TargetPath" 2>&1 | Out-Null
            & cmd.exe /c "del /f /q `"$TargetPath`" >nul 2>&1"
            if (Test-PathExistsSafe $TargetPath) {
                & takeown.exe /F "$TargetPath" 2>&1 | Out-Null
                & icacls.exe "$TargetPath" /grant "*S-1-5-32-544:F" /Q 2>&1 | Out-Null
                try {
                    [System.IO.File]::SetAttributes($extPath, [System.IO.FileAttributes]::Normal)
                    [System.IO.File]::Delete($extPath)
                } catch {}
            }
        }
        $gone = -not (Test-PathExistsSafe $TargetPath)
        if ($gone) {
            if ($Label) { Write-Done "$Label ($TargetPath)" }
        } else {
            Write-Fail "Khong the xoa file: $TargetPath"
        }
        return $gone
    }

    # Truong hop la THU MUC
    if ($Label) { Write-Info "Dang xoa sach 100% (ke ca file an): $Label -> $TargetPath ..." }

    # 1) Go bo toan bo Junction / Symlink an toan truoc khi xoa noi dung
    Remove-ReparsePointsIterative $TargetPath
    if (-not (Test-PathExistsSafe $TargetPath)) {
        if ($Label) { Write-Done "$Label ($TargetPath)" }
        return $true
    }

    # 2) Dung ky thuat Robocopy /MIR tu thu muc rong (xoa sach file an, system, read-only, duong dan >260 ky tu, KHONG qua Thung rac)
    $emptyDir = Join-Path $env:TEMP ("qk7_empty_" + [guid]::NewGuid().ToString('N').Substring(0, 8))
    try {
        New-Item -ItemType Directory -Path $emptyDir -Force | Out-Null
        $rcArgs = "`"$emptyDir`" `"$TargetPath`" /MIR /XJ /NFL /NDL /NJH /NJS /NC /NS /NP /R:2 /W:1 /MT:8"
        Start-Process -FilePath 'robocopy.exe' -ArgumentList $rcArgs -WindowStyle Hidden -Wait | Out-Null

        # Xoa thu muc goc sau khi da lam rong 100%
        try {
            [System.IO.File]::SetAttributes($extPath, [System.IO.FileAttributes]::Normal)
            [System.IO.Directory]::Delete($extPath, $true)
        } catch {
            & attrib.exe -r -h -s "$TargetPath" 2>&1 | Out-Null
            & cmd.exe /c "rd /s /q `"\\?\$TargetPath`" >nul 2>&1"
            & cmd.exe /c "rd /s /q `"$TargetPath`" >nul 2>&1"
        }

        # 3) Neu van con sot (do quyen ACL/Owner khoa) -> chiem quyen + thu lai lan 2
        if (Test-PathExistsSafe $TargetPath) {
            Write-WarnMsg "Phat hien quyen khoa tai $TargetPath -> Dang cap quyen Administrator va xoa cuong che..."
            & takeown.exe /F "$TargetPath" /R /D Y 2>&1 | Out-Null
            & icacls.exe "$TargetPath" /grant "*S-1-5-32-544:F" /T /C /Q 2>&1 | Out-Null
            & attrib.exe -r -h -s "$TargetPath\*" /S /D 2>&1 | Out-Null
            Remove-ReparsePointsIterative $TargetPath
            Start-Process -FilePath 'robocopy.exe' -ArgumentList $rcArgs -WindowStyle Hidden -Wait | Out-Null
            try {
                [System.IO.File]::SetAttributes($extPath, [System.IO.FileAttributes]::Normal)
                [System.IO.Directory]::Delete($extPath, $true)
            } catch {
                & cmd.exe /c "rd /s /q `"\\?\$TargetPath`" >nul 2>&1"
                & cmd.exe /c "rd /s /q `"$TargetPath`" >nul 2>&1"
            }
        }
    } finally {
        if (Test-Path -LiteralPath $emptyDir) {
            Remove-Item -LiteralPath $emptyDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    $gone = -not (Test-PathExistsSafe $TargetPath)
    if ($gone) {
        if ($Label) { Write-Done "$Label ($TargetPath)" }
    } else {
        Write-Fail "Con sot file/thu muc bi tien trinh khac khoa tai: $TargetPath"
    }
    return $gone
}

function Remove-DirIfEmptyOrOnlyThumbnails([string]$DirPath, [string]$Label = '') {
    if ([string]::IsNullOrWhiteSpace($DirPath)) { return }
    $DirPath = $DirPath.TrimEnd('\')
    if (Is-ProtectedSystemPath $DirPath) { return }
    if (-not (Test-PathExistsSafe $DirPath)) { return }

    $items = @(Get-ChildItem -LiteralPath $DirPath -Force -ErrorAction SilentlyContinue)
    $realItems = @($items | Where-Object { $_.Name -notin @('desktop.ini', 'Thumbs.db', '.DS_Store') })
    if ($realItems.Count -eq 0) {
        [void](Remove-Path100Percent $DirPath $Label)
    }
}

function Read-DotEnv([string]$Path) {
    $map = @{}
    if (-not (Test-Path -LiteralPath $Path)) { return $map }
    foreach ($line in (Get-Content -LiteralPath $Path -Encoding UTF8 -ErrorAction SilentlyContinue)) {
        $trim = $line.Trim()
        if (-not $trim -or $trim.StartsWith('#')) { continue }
        $idx = $trim.IndexOf('=')
        if ($idx -lt 1) { continue }
        $k = $trim.Substring(0, $idx).Trim()
        $v = $trim.Substring($idx + 1).Trim().Trim('"').Trim("'")
        $map[$k] = $v
    }
    return $map
}

function Invoke-SqlScalar([string]$ConnStr, [string]$Sql) {
    $conn = New-Object System.Data.SqlClient.SqlConnection($ConnStr)
    try {
        $conn.Open()
        $cmd = $conn.CreateCommand()
        $cmd.CommandTimeout = 0
        $cmd.CommandText = $Sql
        return $cmd.ExecuteScalar()
    } finally {
        if ($conn.State -ne 'Closed') { $conn.Close() }
        $conn.Dispose()
    }
}

function Invoke-SqlNonQuery([string]$ConnStr, [string]$Sql) {
    $conn = New-Object System.Data.SqlClient.SqlConnection($ConnStr)
    try {
        $conn.Open()
        $cmd = $conn.CreateCommand()
        $cmd.CommandTimeout = 0
        $cmd.CommandText = $Sql
        [void]$cmd.ExecuteNonQuery()
    } finally {
        if ($conn.State -ne 'Closed') { $conn.Close() }
        $conn.Dispose()
    }
}

function Invoke-SqlColumn([string]$ConnStr, [string]$Sql) {
    $list = New-Object System.Collections.Generic.List[string]
    $conn = New-Object System.Data.SqlClient.SqlConnection($ConnStr)
    try {
        $conn.Open()
        $cmd = $conn.CreateCommand()
        $cmd.CommandTimeout = 0
        $cmd.CommandText = $Sql
        $reader = $cmd.ExecuteReader()
        while ($reader.Read()) {
            if (-not $reader.IsDBNull(0)) { $list.Add([string]$reader.GetValue(0)) }
        }
        $reader.Close()
    } finally {
        if ($conn.State -ne 'Closed') { $conn.Close() }
        $conn.Dispose()
    }
    return $list
}

function Remove-FromPathScope([string]$Scope, [string[]]$MatchPatterns) {
    $raw = [Environment]::GetEnvironmentVariable('Path', $Scope)
    if ([string]::IsNullOrWhiteSpace($raw)) { return @() }
    $parts = @($raw -split ';' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    $kept = New-Object System.Collections.Generic.List[string]
    $removed = New-Object System.Collections.Generic.List[string]
    foreach ($p in $parts) {
        $normP = $p.TrimEnd('\')
        $hit = $false
        foreach ($pat in $MatchPatterns) {
            if ($normP -imatch $pat) { $hit = $true; break }
        }
        if ($hit) {
            $removed.Add($p)
        } else {
            $kept.Add($p)
        }
    }
    if ($removed.Count -gt 0) {
        [Environment]::SetEnvironmentVariable('Path', ($kept -join ';'), $Scope)
        try { [Qk7UninstallWin32]::BroadcastEnvChange() } catch {}
    }
    return $removed
}

function Get-AncestorPids([int]$StartPid) {
    $set = New-Object System.Collections.Generic.HashSet[int]
    $cur = $StartPid
    for ($i = 0; $i -lt 10; $i++) {
        if ($cur -le 0 -or -not $set.Add($cur)) { break }
        $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$cur" -ErrorAction SilentlyContinue
        if (-not $proc) { break }
        $cur = [int]$proc.ParentProcessId
    }
    return $set
}

function Get-CertThumbprintFromFile([string]$CertFile) {
    if (-not (Test-Path -LiteralPath $CertFile)) { return $null }
    try {
        $c = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($CertFile)
        $tp = $c.Thumbprint
        $c.Dispose()
        return $tp
    } catch {
        return $null
    }
}

# ==============================================================================
# BUOC 0: QUET TU DONG BAN CAI DAT QK7 DATAHUB & CHON CHE DO GO
# ==============================================================================
Write-Header "QK7 DATAHUB - TRINH GO CAI DAT TOAN BO DU AN (SACH 100%)"
Write-Step 0 "[0/8] Quet phat hien ban cai dat QK7 DataHub tren may nay"

$protectedMigrateDirs = New-Object System.Collections.Generic.List[string]
$foundTargets = New-Object System.Collections.Generic.List[string]

function Try-RegisterCandidate([string]$DirPath) {
    if ([string]::IsNullOrWhiteSpace($DirPath)) { return }
    $norm = $DirPath.Trim().Trim('"').TrimEnd('\')
    if (-not (Test-Path -LiteralPath (Join-Path $norm 'backend\server.js'))) { return }
    if (Is-MigrateSourceDir $norm) {
        if (-not ($protectedMigrateDirs | Where-Object { $_ -ieq $norm })) {
            $protectedMigrateDirs.Add($norm)
        }
        return
    }
    if (-not ($foundTargets | Where-Object { $_ -ieq $norm })) {
        $foundTargets.Add($norm)
    }
}

# 1) Kiem tra tham so truyen vao
if (-not [string]::IsNullOrWhiteSpace($ArgTargetDir)) {
    Try-RegisterCandidate $ArgTargetDir
}

# 2) Kiem tra tu vi tri goc cua file .bat khi click dup
if (-not [string]::IsNullOrWhiteSpace($OrigBatPath)) {
    $cur = Split-Path -Parent $OrigBatPath
    for ($depth = 0; $depth -lt 3; $depth++) {
        if (-not $cur) { break }
        Try-RegisterCandidate $cur
        $cur = Split-Path -Parent $cur
    }
}

# 3) Quet nhanh cap 1 & cap 2 tren tat ca o dia san sang (khong bao gio treo o dia lon)
$readyDrives = [System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady }
foreach ($d in $readyDrives) {
    $drvRoot = $d.Name
    Try-RegisterCandidate (Join-Path $drvRoot 'qk7-datahub')
    Try-RegisterCandidate (Join-Path $drvRoot 'QK7_DataHub\qk7-datahub')
    $topDirs = Get-ChildItem -LiteralPath $drvRoot -Directory -Force -ErrorAction SilentlyContinue
    foreach ($sub in $topDirs) {
        if ($sub.Name -in @('Windows', 'Program Files', 'Program Files (x86)', 'ProgramData', '$Recycle.Bin', 'System Volume Information', 'Recovery', 'PerfLogs')) {
            continue
        }
        Try-RegisterCandidate (Join-Path $sub.FullName 'qk7-datahub')
        if ((Test-Path -LiteralPath (Join-Path $sub.FullName 'backend\server.js')) -and (Test-Path -LiteralPath (Join-Path $sub.FullName 'boxchat\main.py'))) {
            Try-RegisterCandidate $sub.FullName
        }
    }
}

if ($protectedMigrateDirs.Count -gt 0) {
    foreach ($m in $protectedMigrateDirs) {
        Write-WarnMsg "[BAO VE] Phat hien nguon Migrate (USB/O cung goc): $m -> TU DONG BO QUA, KHONG BAO GIO XOA!"
    }
}

$SelectedTargets = New-Object System.Collections.Generic.List[string]
Write-Host ""
if ($foundTargets.Count -gt 0) {
    Write-Host "  Phat hien $($foundTargets.Count) thu muc cai dat QK7 DataHub tren may nay:" -ForegroundColor White
    for ($i = 0; $i -lt $foundTargets.Count; $i++) {
        Write-Host ("    [{0}] {1}" -f ($i + 1), $foundTargets[$i]) -ForegroundColor Yellow
    }
    if ($foundTargets.Count -gt 1) {
        Write-Host "    [A] Xoa TAT CA cac thu muc cai dat o tren" -ForegroundColor Red
    }
    Write-Host "    [M] Nhap duong dan thu muc du an khac thu cong" -ForegroundColor Gray
    Write-Host "    [K] Bo qua xoa thu muc du an (chi don sach SQL, Python313, Ollama, SSL, hosts, Firewall...)" -ForegroundColor Gray

    $defaultSel = if ($foundTargets.Count -eq 1) { '1' } else { 'A' }
    $pick = (Read-Host "  Chon thu muc can go [Enter = mac dinh $defaultSel]").Trim()
    if ([string]::IsNullOrWhiteSpace($pick)) { $pick = $defaultSel }

    if ($pick -ieq 'A') {
        foreach ($t in $foundTargets) { $SelectedTargets.Add($t) }
    } elseif ($pick -ieq 'M') {
        $manual = (Read-Host "  Nhap duong dan day du thu muc du an (vd: E:\trungtamdulieuso\qk7-datahub)").Trim().Trim('"').TrimEnd('\')
        if ($manual -and -not (Is-ProtectedSystemPath $manual) -and -not (Is-MigrateSourceDir $manual)) {
            $SelectedTargets.Add($manual)
        } else {
            Write-Fail "Duong dan khong hop le hoac la thu muc he thong/nguon Migrate duoc bao ve."
            exit 1
        }
    } elseif ($pick -ieq 'K') {
        Write-Info "Bo qua buoc xoa thu muc du an; chi don sach cac thanh phan he thong."
    } elseif ($pick -match '^\d+$' -and [int]$pick -ge 1 -and [int]$pick -le $foundTargets.Count) {
        $SelectedTargets.Add($foundTargets[[int]$pick - 1])
    } else {
        Write-Fail "Lua chon khong hop le: '$pick'"
        exit 1
    }
} else {
    Write-WarnMsg "Khong tu dong tim thay thu muc qk7-datahub nao tren may nay (co the da xoa thu cong truoc do)."
    $manual = (Read-Host "  Nhap duong dan thu muc du an can xoa (hoac bam Enter de chi don cac thanh phan he thong con sot)").Trim().Trim('"').TrimEnd('\')
    if (-not [string]::IsNullOrWhiteSpace($manual)) {
        if ((Is-ProtectedSystemPath $manual) -or (Is-MigrateSourceDir $manual)) {
            Write-Fail "Tu choi xoa thu muc he thong hoac nguon Migrate: $manual"
            exit 1
        }
        $SelectedTargets.Add($manual)
    }
}

# Chon pham vi go cai dat
Write-Host ""
Write-Host "  CHON CHE DO GO CAI DAT:" -ForegroundColor White
Write-Host "    [1] GO SACH 100% DU AN QK7 DATAHUB (Khuyen dung)" -ForegroundColor Yellow
Write-Host "        -> Xoa 100% thu muc du an (ke ca file an), Python313 + PATH, Model Ollama (.ollama)," -ForegroundColor Gray
Write-Host "           Database SQL [QK7_ThuVienSo] + file .bak, Chung chi RootCA + mkcert, hosts," -ForegroundColor Gray
Write-Host "           Firewall, Fingerprint Agent, cache AI an (.paddleocr/.paddlex) & file tam %TEMP%." -ForegroundColor Gray
Write-Host "        -> GIU LAI phan mem nen (Node.js, SQL Server Express, ung dung Ollama, driver ZK9500)." -ForegroundColor Gray
Write-Host ""
Write-Host "    [2] GO SACH 100% TOAN BO (Du an + Tat ca phan mem nen do cai-dat-may-moi-offline.bat cai)" -ForegroundColor Red
Write-Host "        -> Thuc hien toan bo Muc [1] CONG THEM go luon: ung dung Ollama, Node.js," -ForegroundColor Gray
Write-Host "           Driver ZKTeco ZK9500 (libzkfp.dll), va tuy chon go luon SQL Server Express!" -ForegroundColor Gray
Write-Host ""

$mode = ''
while ($mode -notin @('1', '2')) {
    $mode = (Read-Host "  Ban chon che do nao? (nhap 1 hoac 2) [Enter = 1]").Trim()
    if ([string]::IsNullOrWhiteSpace($mode)) { $mode = '1' }
}

$RemoveBaseOllama   = ($mode -eq '2')
$RemoveBaseNode     = ($mode -eq '2')
$RemoveBaseZkDriver = ($mode -eq '2')
$RemoveBaseSql      = $false

if ($mode -eq '2') {
    Write-Host ""
    Write-WarnMsg "Microsoft SQL Server Express co the duoc dung boi phan mem khac tren may."
    $askSql = (Read-Host "  Ban co muon go LUON phan mem Microsoft SQL Server Express khoi may khong? (y/N)").Trim()
    if ($askSql -match '^(y|yes)$') {
        $RemoveBaseSql = $true
    }
}

# ==============================================================================
# THU THAP THONG TIN CAU HINH & CHUNG CHI TRUOC KHI XOA THU MUC DU AN
# ==============================================================================
$DbNamesToDrop      = New-Object System.Collections.Generic.HashSet[string]([StringComparer]::OrdinalIgnoreCase)
[void]$DbNamesToDrop.Add('QK7_ThuVienSo')

$DomainsToClean     = New-Object System.Collections.Generic.HashSet[string]([StringComparer]::OrdinalIgnoreCase)
[void]$DomainsToClean.Add('trungtamdulieuso.tqsqk7.edu')
[void]$DomainsToClean.Add('trungtamdulieuso.tqs.com')
[void]$DomainsToClean.Add('tqsqk7.cntt')

$CertThumbprints    = New-Object System.Collections.Generic.HashSet[string]([StringComparer]::OrdinalIgnoreCase)
$MkcertBinPaths     = New-Object System.Collections.Generic.List[string]
$MkcertCaRoots      = New-Object System.Collections.Generic.HashSet[string]([StringComparer]::OrdinalIgnoreCase)
[void]$MkcertCaRoots.Add((Join-Path $env:LOCALAPPDATA 'mkcert'))

$ParentWrappersToCheck = New-Object System.Collections.Generic.List[string]

foreach ($tDir in $SelectedTargets) {
    # Doc .env truoc khi xoa de biet chinh xac ten DB & ten mien
    $bEnv = Read-DotEnv (Join-Path $tDir 'backend\.env')
    $rEnv = Read-DotEnv (Join-Path $tDir '.env')
    if ($bEnv['DB_DATABASE'])   { [void]$DbNamesToDrop.Add($bEnv['DB_DATABASE']) }
    if ($rEnv['SERVER_DOMAIN']) { [void]$DomainsToClean.Add($rEnv['SERVER_DOMAIN']) }
    if ($bEnv['SERVER_DOMAIN']) { [void]$DomainsToClean.Add($bEnv['SERVER_DOMAIN']) }

    # Doc thumbprint chung chi truoc khi xoa file .pem
    $certCandidates = @(
        (Join-Path $tDir 'backend\certs\rootCA.pem'),
        (Join-Path $tDir 'fingerprint\rootCA.pem'),
        (Join-Path $tDir 'backend\certs\military-pki\root-ca\certs\root-ca.cert.pem'),
        (Join-Path $tDir 'backend\certs\military-pki\issuing-ca\certs\issuing-ca.cert.pem')
    )
    foreach ($cf in $certCandidates) {
        $tp = Get-CertThumbprintFromFile $cf
        if ($tp) { [void]$CertThumbprints.Add($tp) }
    }

    # Tim mkcert.exe trong du an truoc khi xoa
    $bundledMk = Join-Path $tDir 'deploy\https\may-chu\mkcert.exe'
    if (Test-Path -LiteralPath $bundledMk) {
        $MkcertBinPaths.Add($bundledMk)
    }

    # Ghi nhan thu muc cha (vd E:\trungtamdulieuso) de xoa luon neu rong sau khi xoa qk7-datahub
    $pDir = Split-Path -Parent $tDir
    if ($pDir -and -not (Is-ProtectedSystemPath $pDir)) {
        $ParentWrappersToCheck.Add($pDir)
    }
}

$sysMk = Get-Command mkcert -ErrorAction SilentlyContinue
if ($sysMk) { $MkcertBinPaths.Add($sysMk.Source) }

foreach ($mk in ($MkcertBinPaths | Select-Object -Unique)) {
    try {
        $cr = (& $mk -CAROOT 2>$null)
        if ($cr -and -not [string]::IsNullOrWhiteSpace($cr)) {
            [void]$MkcertCaRoots.Add($cr.Trim())
        }
    } catch {}
}

foreach ($crDir in $MkcertCaRoots) {
    $tp = Get-CertThumbprintFromFile (Join-Path $crDir 'rootCA.pem')
    if ($tp) { [void]$CertThumbprints.Add($tp) }
}

# ==============================================================================
# XAC NHAN AN TOAN LAN CUOI (CHONG XOA NHAM)
# ==============================================================================
Write-Host ""
Write-Host "========================================================================" -ForegroundColor Red
Write-Host "  CANH BAO: HANH DONG NAY XOA VINH VIEN (KHONG DUA VAO THUNG RAC)!" -ForegroundColor Red
Write-Host "========================================================================" -ForegroundColor Red
Write-Host "  Cac thanh phan se bi xoa sach 100%:" -ForegroundColor White
if ($SelectedTargets.Count -gt 0) {
    foreach ($t in $SelectedTargets) { Write-Host "    - Thu muc du an (+ moi file an) : $t" -ForegroundColor Yellow }
} else {
    Write-Host "    - Thu muc du an                 : (Bo qua - khong chon)" -ForegroundColor DarkGray
}
Write-Host "    - Python 3.13 + User PATH       : $env:LOCALAPPDATA\Programs\Python\Python313" -ForegroundColor Yellow
Write-Host "    - Model & du lieu an Ollama     : $env:USERPROFILE\.ollama , $env:LOCALAPPDATA\Ollama" -ForegroundColor Yellow
Write-Host "    - Database SQL + file .bak      : $($DbNamesToDrop -join ', ')" -ForegroundColor Yellow
Write-Host "    - Chung chi RootCA & mkcert     : LocalMachine\Root, CurrentUser\Root, $env:LOCALAPPDATA\mkcert" -ForegroundColor Yellow
Write-Host "    - File hosts & Firewall         : $($DomainsToClean -join ', ') + Tat ca rule 'QK7 *'" -ForegroundColor Yellow
Write-Host "    - Fingerprint Agent & cache an  : C:\QK7Agent, %LOCALAPPDATA%\QK7Agent, .paddleocr, .paddlex, %TEMP%\qk7*" -ForegroundColor Yellow
if ($mode -eq '2') {
    Write-Host "    - [CHE DO 2] Go phan mem nen    : Ollama=$($RemoveBaseOllama), Node.js=$($RemoveBaseNode), Driver ZK9500=$($RemoveBaseZkDriver), SQL Express=$($RemoveBaseSql)" -ForegroundColor Red
}
Write-Host "========================================================================" -ForegroundColor Red
Write-Host ""

$confirm = (Read-Host "  De xac nhan xoa sach 100%, hay go chinh xac cum tu: XOA SACH").Trim()
if ($confirm -ine 'XOA SACH') {
    Write-WarnMsg "Da huy thao tac go cai dat. Khong co file nao bi thay doi."
    Read-Host "  Bam Enter de dong cua so" | Out-Null
    exit 0
}

# ==============================================================================
# BUOC 1: DUNG TOAN BO TIEN TRINH & DICH VU DANG KHOA FILE
# ==============================================================================
Write-Step 10 "[1/8] Dung toan bo tien trinh QK7, Python313, Fingerprint & Ollama"

$myAncestors = Get-AncestorPids $PID
$escapedTargets = @($SelectedTargets | ForEach-Object { [regex]::Escape($_.TrimEnd('\')) })
$pyTargetDir = Join-Path $env:LOCALAPPDATA 'Programs\Python\Python313'
$escapedPyDir = [regex]::Escape($pyTargetDir)
$escapedAgent1 = [regex]::Escape('C:\QK7Agent')
$escapedAgent2 = [regex]::Escape((Join-Path $env:LOCALAPPDATA 'QK7Agent'))

# Dung service Windows Ollama neu co
foreach ($svcName in @('Ollama', 'OllamaService')) {
    $svc = Get-Service -Name $svcName -ErrorAction SilentlyContinue
    if ($svc -and $svc.Status -ne 'Stopped') {
        Write-Info "Dang dung dich vu Windows: $svcName ..."
        Stop-Service -Name $svcName -Force -ErrorAction SilentlyContinue
    }
}

# Quet va dung cac tien trinh dang giu khoa file
$allProcs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue
$killedCount = 0
foreach ($pr in $allProcs) {
    $pId = [int]$pr.ProcessId
    if ($myAncestors.Contains($pId)) { continue }

    $name = [string]$pr.Name
    $exe  = [string]$pr.ExecutablePath
    $cmd  = [string]$pr.CommandLine
    $shouldKill = $false

    if ($name -imatch '^(ollama\.exe|ollama app\.exe|ollama_llama_server\.exe|QK7FingerprintAgent\.exe|B. Qu.t V.n Tay - Trung T.m D. Li.u S.\.exe)$') {
        $shouldKill = $true
    }
    if (-not $shouldKill -and ($exe -imatch $escapedPyDir -or $cmd -imatch $escapedPyDir)) {
        $shouldKill = $true
    }
    if (-not $shouldKill -and ($exe -imatch $escapedAgent1 -or $cmd -imatch $escapedAgent1 -or $exe -imatch $escapedAgent2 -or $cmd -imatch $escapedAgent2)) {
        $shouldKill = $true
    }
    if (-not $shouldKill) {
        foreach ($et in $escapedTargets) {
            if ($exe -imatch $et -or $cmd -imatch $et) {
                $shouldKill = $true
                break
            }
        }
    }
    if (-not $shouldKill -and $cmd -imatch 'dns-server\.js|qk7-datahub|ocr-service\\main\.py|boxchat\\main\.py|fingerprint\\agent\.py') {
        $shouldKill = $true
    }

    if ($shouldKill) {
        Write-Info "Dang dung tien trinh: $name (PID=$pId)"
        & taskkill.exe /F /T /PID $pId 2>&1 | Out-Null
        $killedCount++
    }
}

# Dong cac cua so console QK7 mo san (tru cua so go cai dat hien tai)
Get-Process -ErrorAction SilentlyContinue | Where-Object {
    -not $myAncestors.Contains($_.Id) -and
    $_.MainWindowTitle -match 'QK7 Backend|QK7 AI|QK7 OCR|QK7 DNS|QK7 Ollama|QK7 Fingerprint|QK7 DataHub - (Khoi dong|AI Boxchat|OCR|May Chu DNS)'
} | ForEach-Object {
    Write-Info "Dang dong cua so: $($_.MainWindowTitle) (PID=$($_.Id))"
    & taskkill.exe /F /T /PID $_.Id 2>&1 | Out-Null
    $killedCount++
}

# Giai phong cac port QK7 (chi dung node/python/ollama dang chiem port)
foreach ($port in @(8000, 8001, 8002, 9001, 11434)) {
    $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    foreach ($c in $conns) {
        $owPid = [int]$c.OwningProcess
        if ($owPid -le 4 -or $myAncestors.Contains($owPid)) { continue }
        $pObj = Get-Process -Id $owPid -ErrorAction SilentlyContinue
        if ($pObj -and $pObj.ProcessName -imatch '^(node|python|pythonw|ollama|ollama_llama_server|QK7FingerprintAgent|B. Qu.t V.n Tay - Trung T.m D. Li.u S.)$') {
            Write-Info "Giai phong cong $port (PID=$owPid, $($pObj.ProcessName))"
            & taskkill.exe /F /T /PID $owPid 2>&1 | Out-Null
            $killedCount++
        }
    }
}

# Dong cac cua so Windows Explorer dang mo ben trong thu muc du an (tranh khoa thu muc / Thumbs.db)
if ($SelectedTargets.Count -gt 0) {
    try {
        $shellApp = New-Object -ComObject Shell.Application
        foreach ($win in @($shellApp.Windows())) {
            $locPath = ''
            try {
                if ($win.LocationURL -and $win.LocationURL -like 'file:///*') {
                    $locPath = ([Uri]$win.LocationURL).LocalPath.TrimEnd('\')
                }
            } catch {}
            if ($locPath) {
                foreach ($tDir in $SelectedTargets) {
                    $tNorm = $tDir.TrimEnd('\')
                    if ($locPath -ieq $tNorm -or $locPath -ilike ($tNorm + '\*')) {
                        try { $win.Quit() } catch {}
                    }
                }
            }
        }
    } catch {}
}

Start-Sleep -Milliseconds 1500
Write-Done "Da dung $killedCount tien trinh lien quan (giai phong toan bo khoa file)."

# ==============================================================================
# BUOC 2: GO CHUNG CHI SSL / ROOT CA & MKCERT (CHAY TRUOC KHI XOA DU AN)
# ==============================================================================
Write-Step 22 "[2/8] Go chung chi SSL/Root CA (LocalMachine & CurrentUser) va mkcert"

# 2.1 Chay mkcert -uninstall de go luon trust store cua trinh duyet (Firefox/NSS/Java) neu co
foreach ($mk in ($MkcertBinPaths | Select-Object -Unique)) {
    if (Test-Path -LiteralPath $mk) {
        Write-Info "Dang chay mkcert -uninstall ($mk)..."
        try {
            & $mk -uninstall 2>&1 | Out-Null
            Write-Done "Da chay mkcert -uninstall"
        } catch {
            Write-WarnMsg "mkcert -uninstall canh bao: $($_.Exception.Message)"
        }
        break
    }
}

# 2.2 Quet va xoa chung chi trong LocalMachine\Root, LocalMachine\CA, CurrentUser\Root, CurrentUser\CA
$certStores = @(
    @{ Location = 'LocalMachine'; Name = 'Root' },
    @{ Location = 'LocalMachine'; Name = 'CA' },
    @{ Location = 'CurrentUser';  Name = 'Root' },
    @{ Location = 'CurrentUser';  Name = 'CA' }
)

Write-WarnMsg "Neu Windows hien hop thoai xac nhan xoa chung chi Root CA, hay bam YES."
$removedCerts = 0
foreach ($st in $certStores) {
    $storePath = "Cert:\$($st.Location)\$($st.Name)"
    $certs = @(Get-ChildItem -Path $storePath -ErrorAction SilentlyContinue)
    foreach ($cert in $certs) {
        $matchByTp   = $CertThumbprints.Contains($cert.Thumbprint)
        $matchBySubj = ($cert.Subject -imatch 'QK7\s*(DataHub|Military)|TQS\s*Military|Truong Quan Su Quan Khu 7|trungtamdulieuso|tqsqk7|mkcert\s') -or
                       ($cert.FriendlyName -imatch 'QK7|trungtamdulieuso|mkcert')
        if ($matchByTp -or $matchBySubj) {
            Write-Info "Dang xoa chung chi [$storePath]: $($cert.Subject) ($($cert.Thumbprint))"
            try {
                $xStore = New-Object System.Security.Cryptography.X509Certificates.X509Store($st.Name, $st.Location)
                $xStore.Open([System.Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
                $xStore.Remove($cert)
                $xStore.Close()
                $removedCerts++
                Write-Done "Da go chung chi khoi $storePath"
            } catch {
                # Du phong bang certutil
                if ($st.Location -eq 'LocalMachine') {
                    & certutil.exe -delstore $st.Name $cert.Thumbprint 2>&1 | Out-Null
                } else {
                    & certutil.exe -user -delstore $st.Name $cert.Thumbprint 2>&1 | Out-Null
                }
                $removedCerts++
            }
        }
    }
}
if ($removedCerts -eq 0) { Write-Skip "Khong tim thay chung chi Root CA QK7/mkcert nao trong Windows Store" }

# 2.3 Xoa thu muc CAROOT cua mkcert (%LOCALAPPDATA%\mkcert)
foreach ($crDir in $MkcertCaRoots) {
    [void](Remove-Path100Percent $crDir "Thu muc chung chi mkcert")
}

# 2.4 Don Registry Policy Firefox (neu cai-rootca-may-con.bat tung them)
$ffPolicyKey = 'HKLM:\SOFTWARE\Policies\Mozilla\Firefox\Certificates'
if (Test-Path $ffPolicyKey) {
    $val = Get-ItemProperty -Path $ffPolicyKey -Name 'ImportEnterpriseRoots' -ErrorAction SilentlyContinue
    if ($null -ne $val) {
        Remove-ItemProperty -Path $ffPolicyKey -Name 'ImportEnterpriseRoots' -Force -ErrorAction SilentlyContinue
        Write-Done "Da xoa Registry policy Firefox ImportEnterpriseRoots"
    }
}

# ==============================================================================
# BUOC 3: XOA SACH 100% THU MUC DU AN QK7-DATAHUB (KE CA MOI FILE AN)
# ==============================================================================
Write-Step 36 "[3/8] Xoa sach 100% thu muc du an (ke ca file an, .git, .env, venv, Qdrant)"

foreach ($tDir in $SelectedTargets) {
    [void](Remove-Path100Percent $tDir "Thu muc du an QK7 DataHub")
}

# Xoa luon thu muc cha boc ngoai (vd E:\trungtamdulieuso) neu da rong 100%
foreach ($pDir in ($ParentWrappersToCheck | Select-Object -Unique)) {
    Remove-DirIfEmptyOrOnlyThumbnails $pDir "Thu muc cha boc du an (da rong)"
}

# ==============================================================================
# BUOC 4: XOA DATABASE SQL SERVER [QK7_ThuVienSo] + FILE .MDF/.LDF + FILE .BAK
# ==============================================================================
Write-Step 50 "[4/8] Xoa Database SQL Server [QK7_ThuVienSo], lich su msdb va cac file .bak"

$sqlInstances = @()
foreach ($svcCandidate in @('MSSQL$SQLEXPRESS', 'MSSQLSERVER')) {
    $s = Get-Service -Name $svcCandidate -ErrorAction SilentlyContinue
    if ($s) { $sqlInstances += $s }
}

$sqlBackupDirsToCheck = New-Object System.Collections.Generic.HashSet[string]([StringComparer]::OrdinalIgnoreCase)
[void]$sqlBackupDirsToCheck.Add('C:\Temp')
$sqlPhysicalFiles = New-Object System.Collections.Generic.HashSet[string]([StringComparer]::OrdinalIgnoreCase)

foreach ($sqlSvc in $sqlInstances) {
    $wasStopped = ($sqlSvc.Status -ne 'Running')
    if ($wasStopped) {
        Write-Info "Dich vu $($sqlSvc.Name) dang dung -> Tam khoi dong de xoa sach Database..."
        try {
            Start-Service -Name $sqlSvc.Name -ErrorAction Stop
            $sqlSvc.WaitForStatus('Running', (New-TimeSpan -Seconds 25))
        } catch {
            Write-WarnMsg "Khong the khoi dong $($sqlSvc.Name): $($_.Exception.Message)"
            continue
        }
    }

    $srvAddr = if ($sqlSvc.Name -eq 'MSSQL$SQLEXPRESS') { 'localhost\SQLEXPRESS' } else { 'localhost' }
    $connStr = "Server=$srvAddr;Database=master;Integrated Security=True;TrustServerCertificate=True;Connection Timeout=10;"

    try {
        $bakPath  = [string](Invoke-SqlScalar $connStr "SELECT CAST(SERVERPROPERTY('InstanceDefaultBackupPath') AS NVARCHAR(512))")
        $dataPath = [string](Invoke-SqlScalar $connStr "SELECT CAST(SERVERPROPERTY('InstanceDefaultDataPath') AS NVARCHAR(512))")
        $logPath  = [string](Invoke-SqlScalar $connStr "SELECT CAST(SERVERPROPERTY('InstanceDefaultLogPath') AS NVARCHAR(512))")
        if (-not [string]::IsNullOrWhiteSpace($bakPath)) { [void]$sqlBackupDirsToCheck.Add($bakPath.TrimEnd('\')) }

        foreach ($dbName in $DbNamesToDrop) {
            $safeDb = $dbName.Replace("'", "''")
            $exists = [int](Invoke-SqlScalar $connStr "SELECT COUNT(*) FROM sys.databases WHERE name = N'$safeDb'")
            if ($exists -gt 0) {
                # Ghi nhan duong dan vat ly .mdf/.ldf truoc khi DROP
                $physList = Invoke-SqlColumn $connStr "SELECT physical_name FROM sys.master_files WHERE database_id = DB_ID(N'$safeDb')"
                foreach ($pf in $physList) { [void]$sqlPhysicalFiles.Add($pf) }

                Write-Info "Dang ngat ket noi va XOA HAN Database [$dbName] tren $($sqlSvc.Name)..."
                $dropSql = @"
USE [master];
IF EXISTS (SELECT 1 FROM sys.databases WHERE name = N'$safeDb')
BEGIN
    IF (SELECT state_desc FROM sys.databases WHERE name = N'$safeDb') = N'ONLINE'
        ALTER DATABASE [$dbName] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
    DROP DATABASE [$dbName];
END
"@
                Invoke-SqlNonQuery $connStr $dropSql
                try {
                    Invoke-SqlNonQuery $connStr "EXEC msdb.dbo.sp_delete_database_backuphistory @database_name = N'$safeDb';"
                } catch {}
                Write-Done "Da xoa sach Database [$dbName] va lich su backup msdb tren $($sqlSvc.Name)"
            } else {
                Write-Skip "Database [$dbName] khong ton tai tren $($sqlSvc.Name)"
            }

            # Ghi nhan ca duong dan mac dinh de kiem tra file mo coi
            if ($dataPath) { [void]$sqlPhysicalFiles.Add((Join-Path $dataPath "$dbName.mdf")) }
            if ($logPath)  { [void]$sqlPhysicalFiles.Add((Join-Path $logPath "${dbName}_log.ldf")) }
        }
    } catch {
        Write-WarnMsg "Khong the thao tac SQL tren $($sqlSvc.Name): $($_.Exception.Message)"
    }
}

# Xoa file .mdf / .ldf mo coi (neu con sot)
foreach ($pf in $sqlPhysicalFiles) {
    if (Test-PathExistsSafe $pf) {
        [void](Remove-Path100Percent $pf "File du lieu SQL con sot")
    }
}

# Xoa toan bo file .bak cua QK7 trong thu muc Backup SQL va C:\Temp
foreach ($bDir in $sqlBackupDirsToCheck) {
    if (-not (Test-Path -LiteralPath $bDir)) { continue }
    foreach ($dbName in $DbNamesToDrop) {
        $bakFiles = @(Get-ChildItem -LiteralPath $bDir -File -Force -Filter "${dbName}*.bak" -ErrorAction SilentlyContinue)
        foreach ($bf in $bakFiles) {
            [void](Remove-Path100Percent $bf.FullName "File backup SQL (.bak)")
        }
    }
}
Remove-DirIfEmptyOrOnlyThumbnails 'C:\Temp' "Thu muc tam C:\Temp (da rong)"

# ==============================================================================
# BUOC 5: XOA PYTHON 3.13 + PATH + MODEL OLLAMA (.ollama) + CACHE AI AN
# ==============================================================================
Write-Step 64 "[5/8] Xoa Python 3.13, User PATH, Model Ollama (.ollama) va cache an"

# 5.1 Python 3.13 duoc chep boi Buoc 3 cua cai-dat-may-moi-offline.bat
[void](Remove-Path100Percent $pyTargetDir "Python 3.13 (boxchat/fingerprint)")
Remove-DirIfEmptyOrOnlyThumbnails (Join-Path $env:LOCALAPPDATA 'Programs\Python') "Thu muc cha Programs\Python (da rong)"

# Go khoi User PATH & Machine PATH (ca duong dan da expand lan bien %LOCALAPPDATA%)
$pyPathPatterns = @(
    ('^' + [regex]::Escape($pyTargetDir) + '(\\Scripts)?$'),
    ('^%LOCALAPPDATA%\\Programs\\Python\\Python313(\\Scripts)?$')
)
$rmUserPy = Remove-FromPathScope 'User' $pyPathPatterns
$rmMachPy = Remove-FromPathScope 'Machine' $pyPathPatterns
if (($rmUserPy.Count + $rmMachPy.Count) -gt 0) {
    Write-Done "Da go duong dan Python313 khoi bien moi truong PATH ($($rmUserPy.Count + $rmMachPy.Count) muc)"
} else {
    Write-Skip "Bien PATH khong con duong dan Python313"
}

# 5.2 Model AI Ollama & thu muc an .ollama / LocalAppData\Ollama
$ollamaHomeDir  = Join-Path $env:USERPROFILE '.ollama'
$ollamaLocalDir = Join-Path $env:LOCALAPPDATA 'Ollama'
[void](Remove-Path100Percent $ollamaHomeDir  "Thu muc an Model Ollama ($ollamaHomeDir)")
[void](Remove-Path100Percent $ollamaLocalDir "Thu muc log/cache Ollama ($ollamaLocalDir)")

# 5.3 Cac thu muc cache an phat sinh boi Python / PaddleOCR / MonkeyOCR / HuggingFace
$hiddenCaches = @(
    @{ Path = (Join-Path $env:LOCALAPPDATA 'pip');                   Label = 'Cache pip (%LOCALAPPDATA%\pip)' },
    @{ Path = (Join-Path $env:APPDATA 'Python\Python313');           Label = 'User site-packages Python313' },
    @{ Path = (Join-Path $env:USERPROFILE '.paddleocr');             Label = 'Thu muc an PaddleOCR (.paddleocr)' },
    @{ Path = (Join-Path $env:USERPROFILE '.paddlex');               Label = 'Thu muc an PaddleX (.paddlex)' },
    @{ Path = (Join-Path $env:USERPROFILE '.cache\paddle');          Label = 'Cache an Paddle (.cache\paddle)' },
    @{ Path = (Join-Path $env:USERPROFILE '.cache\huggingface');     Label = 'Cache an HuggingFace (.cache\huggingface)' }
)
foreach ($hc in $hiddenCaches) {
    [void](Remove-Path100Percent $hc.Path $hc.Label)
}
Remove-DirIfEmptyOrOnlyThumbnails (Join-Path $env:APPDATA 'Python') "Thu muc AppData\Roaming\Python (da rong)"
Remove-DirIfEmptyOrOnlyThumbnails (Join-Path $env:USERPROFILE '.cache') "Thu muc an .cache (da rong)"

# ==============================================================================
# BUOC 6: DON HOSTS, FIREWALL, WINDOWS DNS, FINGERPRINT AGENT & %TEMP%
# ==============================================================================
Write-Step 78 "[6/8] Don file hosts, Windows Firewall, Fingerprint Agent va %TEMP%"

# 6.1 Don sach file hosts Windows
$hostsPath = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
if (Test-Path -LiteralPath $hostsPath) {
    try {
        $hostLines = @(Get-Content -LiteralPath $hostsPath -ErrorAction Stop)
        $domainRegex = ($DomainsToClean | ForEach-Object { [regex]::Escape($_) }) -join '|'
        $cleanLines = New-Object System.Collections.Generic.List[string]
        $removedHostLines = 0
        foreach ($ln in $hostLines) {
            if ($ln -imatch "\b($domainRegex)\b") {
                $removedHostLines++
                continue
            }
            $cleanLines.Add($ln)
        }
        if ($removedHostLines -gt 0) {
            & attrib.exe -r -h -s "$hostsPath" 2>&1 | Out-Null
            try {
                [System.IO.File]::WriteAllLines($hostsPath, $cleanLines, (New-Object System.Text.ASCIIEncoding))
            } catch {
                & icacls.exe "$hostsPath" /grant "*S-1-5-32-544:(M)" 2>&1 | Out-Null
                Set-Content -LiteralPath $hostsPath -Value $cleanLines -Encoding ASCII -Force
            }
            & ipconfig.exe /flushdns 2>&1 | Out-Null
            Write-Done "Da xoa $removedHostLines dong ten mien QK7 khoi file hosts va flush DNS cache"
        } else {
            Write-Skip "File hosts khong con dong ten mien QK7"
        }
    } catch {
        Write-WarnMsg "Khong the sua file hosts (co the bi antivirus khoa): $($_.Exception.Message)"
    }
}

# 6.2 Go ban ghi tren Windows Server DNS Role (neu may co cai DNS Server Role)
$dnsCmd = Get-Command Get-DnsServerZone -ErrorAction SilentlyContinue
if ($dnsCmd -and (Get-Service -Name DNS -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Running' })) {
    foreach ($dom in $DomainsToClean) {
        $parts = $dom.Split('.')
        if ($parts.Count -ge 2) {
            $recName  = $parts[0]
            $zoneName = ($parts[1..($parts.Count - 1)] -join '.')
            $z = Get-DnsServerZone -Name $zoneName -ErrorAction SilentlyContinue
            if ($z) {
                $oldRecs = Get-DnsServerResourceRecord -ZoneName $zoneName -Name $recName -RRType A -ErrorAction SilentlyContinue
                foreach ($r in $oldRecs) {
                    Remove-DnsServerResourceRecord -ZoneName $zoneName -InputObject $r -Force -ErrorAction SilentlyContinue
                    Write-Done "Da xoa ban ghi DNS A '$recName.$zoneName' tren Windows DNS Server"
                }
            }
        }
    }
}

# 6.3 Xoa toan bo Firewall rule QK7
$fwSvc = Get-Service MpsSvc -ErrorAction SilentlyContinue
if ($fwSvc -and $fwSvc.Status -eq 'Running') {
    $qk7Rules = @(Get-NetFirewallRule -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'QK7 *' })
    if ($qk7Rules.Count -gt 0) {
        foreach ($r in $qk7Rules) {
            Remove-NetFirewallRule -Name $r.Name -ErrorAction SilentlyContinue
            Write-Done "Da xoa Firewall rule: $($r.DisplayName)"
        }
    } else {
        Write-Skip "Khong con Firewall rule nao mang ten 'QK7 *'"
    }
} else {
    Write-Skip "Dich vu Windows Firewall (MpsSvc) dang tat"
}

# 6.4 Go sach Fingerprint Agent (C:\QK7Agent, %LOCALAPPDATA%\QK7Agent, Shortcut, Registry)
[void](Remove-Path100Percent 'C:\QK7Agent' 'Thu muc QK7 Fingerprint Agent (C:\QK7Agent)')
[void](Remove-Path100Percent (Join-Path $env:LOCALAPPDATA 'QK7Agent') 'Thu muc QK7 Fingerprint Agent (%LOCALAPPDATA%\QK7Agent)')

$agentShortcuts = @(
    (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\QK7 Fingerprint Agent.lnk'),
    (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\QK7 Fingerprint Agent.lnk'),
    (Join-Path $env:USERPROFILE 'Desktop\QK7 Fingerprint Agent.lnk')
)
# Shortcut ten co dau tieng Viet (dau cham thay cho chu co dau, giu tep nay thuan ASCII); Desktop co the nam trong OneDrive
$agentShortcuts += @(Get-ChildItem -Path (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'), ([Environment]::GetFolderPath('Desktop')) -Filter *.lnk -ErrorAction SilentlyContinue |
    Where-Object { $_.BaseName -match '^(QK7 Fingerprint Agent|B. Qu.t V.n Tay - Trung T.m D. Li.u S.( V\.2)?)$' } | Select-Object -ExpandProperty FullName)
foreach ($lnk in $agentShortcuts) {
    if (Test-PathExistsSafe $lnk) {
        [void](Remove-Path100Percent $lnk "Shortcut Fingerprint Agent")
    }
}

$hkcuRun = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
if (Test-Path $hkcuRun) {
    $runProp = Get-ItemProperty -Path $hkcuRun -Name 'QK7FingerprintAgent' -ErrorAction SilentlyContinue
    if ($null -ne $runProp) {
        Remove-ItemProperty -Path $hkcuRun -Name 'QK7FingerprintAgent' -Force -ErrorAction SilentlyContinue
        Write-Done "Da xoa Registry Startup: QK7FingerprintAgent"
    }
}
$hkcuUninstAgent = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\QK7FingerprintAgent'
if (Test-Path $hkcuUninstAgent) {
    Remove-Item -Path $hkcuUninstAgent -Recurse -Force -ErrorAction SilentlyContinue
    Write-Done "Da xoa Registry Uninstall: QK7FingerprintAgent"
}

# 6.5 Don sach toan bo file tam qk7* trong %TEMP% (tru chinh ban sao dang chay se tu xoa khi thoat)
$runnerNorm = if ($RunnerBatPath) { $RunnerBatPath.TrimEnd('\') } else { '' }
$tempJunk = @(Get-ChildItem -LiteralPath $env:TEMP -Force -ErrorAction SilentlyContinue | Where-Object {
    ($_.Name -imatch '^(qk7[-_]|QK7-DataHub)') -and ($_.FullName -ine $runnerNorm)
})
if ($tempJunk.Count -gt 0) {
    foreach ($tj in $tempJunk) {
        [void](Remove-Path100Percent $tj.FullName "File/thu muc tam %TEMP%")
    }
} else {
    Write-Skip "Khong con file tam qk7* nao trong %TEMP%"
}

# ==============================================================================
# BUOC 7: (CHE DO 2) GO BO PHAN MEM NEN (OLLAMA, NODE.JS, ZK9500, SQL EXPRESS)
# ==============================================================================
Write-Step 88 "[7/8] Xu ly phan mem nen (Che do $mode)"

function Find-UninstallEntries([string]$DisplayNameRegex) {
    $regPaths = @(
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
    )
    $hits = @()
    foreach ($rp in $regPaths) {
        $items = Get-ItemProperty -Path $rp -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -imatch $DisplayNameRegex }
        if ($items) { $hits += $items }
    }
    return $hits
}

if ($mode -eq '1') {
    Write-Skip "Che do [1]: Giu nguyen phan mem nen (Node.js, SQL Server, Ollama app, Driver ZK9500)."
} else {
    # 7.1 Go Ollama App
    if ($RemoveBaseOllama) {
        Write-Info "Dang go cai dat phan mem Ollama..."
        $ollamaUninst = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\unins000.exe'
        if (Test-Path -LiteralPath $ollamaUninst) {
            Start-Process -FilePath $ollamaUninst -ArgumentList '/VERYSILENT /NORESTART /SUPPRESSMSGBOXES' -Wait
        }
        Start-Sleep -Milliseconds 1000
        [void](Remove-Path100Percent (Join-Path $env:LOCALAPPDATA 'Programs\Ollama') 'Thu muc cai dat Ollama')
        [void](Remove-Path100Percent (Join-Path $env:LOCALAPPDATA 'Ollama') 'Du lieu Ollama')
        [void](Remove-Path100Percent (Join-Path $env:USERPROFILE '.ollama') 'Thu muc an .ollama')
        [void](Remove-Path100Percent (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\Ollama.lnk') 'Startup shortcut Ollama')
        [void](Remove-Path100Percent (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Ollama.lnk') 'StartMenu shortcut Ollama')
        if (Test-Path $hkcuRun) {
            Remove-ItemProperty -Path $hkcuRun -Name 'Ollama' -Force -ErrorAction SilentlyContinue
        }
        [void](Remove-FromPathScope 'User'    @('Programs\\Ollama$'))
        [void](Remove-FromPathScope 'Machine' @('Programs\\Ollama$'))
        [Environment]::SetEnvironmentVariable('OLLAMA_NO_CLOUD', $null, 'User')
        Write-Done "Da go sach phan mem Ollama"
    }

    # 7.2 Go Node.js
    if ($RemoveBaseNode) {
        Write-Info "Dang go cai dat Node.js..."
        $nodeEntries = Find-UninstallEntries '^Node\.js'
        foreach ($ne in $nodeEntries) {
            if ($ne.PSChildName -match '^\{[0-9A-Fa-f\-]+\}$') {
                Start-Process -FilePath 'msiexec.exe' -ArgumentList "/x $($ne.PSChildName) /passive /norestart" -Wait
            } elseif ($ne.UninstallString) {
                & cmd.exe /c "$($ne.UninstallString) >nul 2>&1"
            }
        }
        [void](Remove-Path100Percent 'C:\Program Files\nodejs' 'Thu muc Node.js')
        [void](Remove-Path100Percent (Join-Path $env:APPDATA 'npm') 'Thu muc npm global')
        [void](Remove-Path100Percent (Join-Path $env:APPDATA 'npm-cache') 'Cache npm (Roaming)')
        [void](Remove-Path100Percent (Join-Path $env:LOCALAPPDATA 'npm-cache') 'Cache npm (Local)')
        [void](Remove-Path100Percent (Join-Path $env:USERPROFILE '.npm') 'Thu muc an .npm')
        [void](Remove-Path100Percent (Join-Path $env:USERPROFILE '.npmrc') 'File an .npmrc')
        [void](Remove-Path100Percent (Join-Path $env:USERPROFILE '.node_repl_history') 'File an .node_repl_history')
        [void](Remove-FromPathScope 'User'    @('\\nodejs$', '\\AppData\\Roaming\\npm$'))
        [void](Remove-FromPathScope 'Machine' @('\\nodejs$'))
        Write-Done "Da go sach Node.js va cache npm"
    }

    # 7.3 Go Driver ZKTeco ZK9500
    if ($RemoveBaseZkDriver) {
        Write-Info "Dang go Driver may quet van tay ZKTeco ZK9500..."
        $zkEntries = Find-UninstallEntries 'ZKTeco|ZKFinger|ZKFP'
        foreach ($ze in $zkEntries) {
            Write-Info "Chay trinh go: $($ze.DisplayName)"
            if ($ze.PSChildName -match '^\{[0-9A-Fa-f\-]+\}$') {
                Start-Process -FilePath 'msiexec.exe' -ArgumentList "/x $($ze.PSChildName) /passive /norestart" -Wait
            } elseif ($ze.UninstallString) {
                & cmd.exe /c "$($ze.UninstallString) >nul 2>&1"
            }
        }
        $zkDlls = @('libzkfp.dll', 'fpslib.dll', 'zkfinger10.dll', 'ZKFPCap.dll', 'libzksensorcore.dll', 'zkfpslibLow.dll')
        foreach ($sysDir in @((Join-Path $env:SystemRoot 'System32'), (Join-Path $env:SystemRoot 'SysWOW64'))) {
            foreach ($dll in $zkDlls) {
                $fullDll = Join-Path $sysDir $dll
                if (Test-PathExistsSafe $fullDll) {
                    [void](Remove-Path100Percent $fullDll "Driver DLL $dll")
                }
            }
        }
        Write-Done "Da don sach Driver ZKTeco ZK9500"
    }

    # 7.4 Go Microsoft SQL Server Express (neu nguoi dung xac nhan rieng)
    if ($RemoveBaseSql) {
        Write-Info "Dang khoi chay trinh go Microsoft SQL Server Express..."
        $sqlSetupExe = $null
        foreach ($verDir in @('170', '160', '150')) {
            $cand = Get-ChildItem -Path "C:\Program Files\Microsoft SQL Server\$verDir\Setup Bootstrap" -Filter 'setup.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($cand) { $sqlSetupExe = $cand.FullName; break }
        }
        if ($sqlSetupExe) {
            Write-WarnMsg "Cua so go SQL Server se hien thi - hay lam theo huong dan (hoac doi tu dong hoan tat)..."
            Start-Process -FilePath $sqlSetupExe -ArgumentList '/Action=Uninstall /INSTANCENAME=SQLEXPRESS /FEATURES=SQLENGINE /QS /HIDECONSOLE' -Wait
            # Neu service MSSQL$SQLEXPRESS da bi go -> xoa thu muc du lieu con sot cua SQLEXPRESS
            if (-not (Get-Service -Name 'MSSQL$SQLEXPRESS' -ErrorAction SilentlyContinue)) {
                $sqlLeftovers = @(Get-ChildItem -Path 'C:\Program Files\Microsoft SQL Server' -Directory -Filter 'MSSQL*.SQLEXPRESS' -ErrorAction SilentlyContinue)
                foreach ($sl in $sqlLeftovers) {
                    [void](Remove-Path100Percent $sl.FullName "Thu muc du lieu con sot cua SQLEXPRESS")
                }
            }
            Write-Done "Da thuc thi go Microsoft SQL Server Express"
        } else {
            Write-WarnMsg "Khong tim thay setup.exe cua SQL Server. Hay go thu cong trong Settings -> Apps neu can."
        }
    }
}

# ==============================================================================
# BUOC 8: KIEM TRA & XAC MINH PHAP Y 100% KHONG CON SOT FILE (KE CA FILE AN)
# ==============================================================================
Write-Step 100 "[8/8] Kiem tra xac minh 100% sach se (ke ca file an)"

$auditItems = New-Object System.Collections.Generic.List[hashtable]

foreach ($tDir in $SelectedTargets) {
    $auditItems.Add(@{ Label = "Thu muc du an ($tDir)"; Clean = (-not (Test-PathExistsSafe $tDir)) })
}
$auditItems.Add(@{ Label = "Python 3.13 ($pyTargetDir)"; Clean = (-not (Test-PathExistsSafe $pyTargetDir)) })

$curUserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
$pyInPath = ($curUserPath -and ($curUserPath -imatch [regex]::Escape($pyTargetDir)))
$auditItems.Add(@{ Label = "Bien moi truong PATH (khong con Python313)"; Clean = (-not $pyInPath) })

$auditItems.Add(@{ Label = "Thu muc an Model Ollama ($ollamaHomeDir)"; Clean = (-not (Test-PathExistsSafe $ollamaHomeDir)) })
$auditItems.Add(@{ Label = "Thu muc du lieu Ollama ($ollamaLocalDir)"; Clean = (-not (Test-PathExistsSafe $ollamaLocalDir)) })
$auditItems.Add(@{ Label = "Thu muc chung chi mkcert ($env:LOCALAPPDATA\mkcert)"; Clean = (-not (Test-PathExistsSafe (Join-Path $env:LOCALAPPDATA 'mkcert'))) })
$auditItems.Add(@{ Label = "Cache an PaddleOCR / PaddleX"; Clean = ((-not (Test-PathExistsSafe (Join-Path $env:USERPROFILE '.paddleocr'))) -and (-not (Test-PathExistsSafe (Join-Path $env:USERPROFILE '.paddlex')))) })
$auditItems.Add(@{ Label = "Thu muc Fingerprint Agent (C:\QK7Agent & LocalAppData)"; Clean = ((-not (Test-PathExistsSafe 'C:\QK7Agent')) -and (-not (Test-PathExistsSafe (Join-Path $env:LOCALAPPDATA 'QK7Agent')))) })

# Kiem tra SQL DB & file .bak
$sqlClean = $true
foreach ($sqlSvc in $sqlInstances) {
    $sNow = Get-Service -Name $sqlSvc.Name -ErrorAction SilentlyContinue
    if ($sNow -and $sNow.Status -eq 'Running') {
        $srvAddr = if ($sqlSvc.Name -eq 'MSSQL$SQLEXPRESS') { 'localhost\SQLEXPRESS' } else { 'localhost' }
        $cs = "Server=$srvAddr;Database=master;Integrated Security=True;TrustServerCertificate=True;Connection Timeout=5;"
        foreach ($dbName in $DbNamesToDrop) {
            try {
                $cnt = [int](Invoke-SqlScalar $cs "SELECT COUNT(*) FROM sys.databases WHERE name = N'$($dbName.Replace("'", "''"))'")
                if ($cnt -gt 0) { $sqlClean = $false }
            } catch {}
        }
    }
}
$bakClean = $true
foreach ($bDir in $sqlBackupDirsToCheck) {
    if (Test-Path -LiteralPath $bDir) {
        foreach ($dbName in $DbNamesToDrop) {
            if (@(Get-ChildItem -LiteralPath $bDir -File -Force -Filter "${dbName}*.bak" -ErrorAction SilentlyContinue).Count -gt 0) {
                $bakClean = $false
            }
        }
    }
}
$auditItems.Add(@{ Label = "SQL Server Database ($($DbNamesToDrop -join ', '))"; Clean = $sqlClean })
$auditItems.Add(@{ Label = "File backup SQL (.bak)"; Clean = $bakClean })

# Kiem tra Chung chi RootCA
$certClean = $true
foreach ($st in $certStores) {
    $storePath = "Cert:\$($st.Location)\$($st.Name)"
    $remCerts = @(Get-ChildItem -Path $storePath -ErrorAction SilentlyContinue | Where-Object {
        $CertThumbprints.Contains($_.Thumbprint) -or
        $_.Subject -imatch 'QK7\s*(DataHub|Military)|TQS\s*Military|Truong Quan Su Quan Khu 7|trungtamdulieuso|tqsqk7|mkcert\s'
    })
    if ($remCerts.Count -gt 0) { $certClean = $false }
}
$auditItems.Add(@{ Label = "Windows Certificate Store (LocalMachine & CurrentUser)"; Clean = $certClean })

# Kiem tra hosts
$hostsClean = $true
if (Test-Path -LiteralPath $hostsPath) {
    $domainRegex = ($DomainsToClean | ForEach-Object { [regex]::Escape($_) }) -join '|'
    $leftHost = @(Get-Content -LiteralPath $hostsPath -ErrorAction SilentlyContinue | Where-Object { $_ -imatch "\b($domainRegex)\b" })
    if ($leftHost.Count -gt 0) { $hostsClean = $false }
}
$auditItems.Add(@{ Label = "File hosts Windows (khong con ten mien QK7)"; Clean = $hostsClean })

# Kiem tra Firewall
$fwClean = $true
if ($fwSvc -and $fwSvc.Status -eq 'Running') {
    if (@(Get-NetFirewallRule -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'QK7 *' }).Count -gt 0) {
        $fwClean = $false
    }
}
$auditItems.Add(@{ Label = "Windows Firewall (khong con rule 'QK7 *')"; Clean = $fwClean })

# Kiem tra %TEMP%
$tempLeft = @(Get-ChildItem -LiteralPath $env:TEMP -Force -ErrorAction SilentlyContinue | Where-Object {
    ($_.Name -imatch '^(qk7[-_]|QK7-DataHub)') -and ($_.FullName -ine $runnerNorm)
})
$auditItems.Add(@{ Label = "Thu muc tam %TEMP% (khong con file qk7*)"; Clean = ($tempLeft.Count -eq 0) })

if ($RemoveBaseOllama)   { $auditItems.Add(@{ Label = "[Nen] Phan mem Ollama";       Clean = (-not (Test-PathExistsSafe (Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'))) }) }
if ($RemoveBaseNode)     { $auditItems.Add(@{ Label = "[Nen] Phan mem Node.js";      Clean = (-not (Test-PathExistsSafe 'C:\Program Files\nodejs\node.exe')) }) }
if ($RemoveBaseZkDriver) { $auditItems.Add(@{ Label = "[Nen] Driver ZK9500 (DLL)";   Clean = (-not (Test-PathExistsSafe (Join-Path $env:SystemRoot 'System32\libzkfp.dll'))) }) }

Write-Host ""
$allClean = $true
foreach ($item in $auditItems) {
    if ($item.Clean) {
        Write-Host "  [SACH 100%] $($item.Label)" -ForegroundColor Green
    } else {
        Write-Host "  [CON SOT!]  $($item.Label)" -ForegroundColor Red
        $allClean = $false
    }
}

Write-Host ""
if ($allClean) {
    Write-Host "========================================================================" -ForegroundColor Green
    Write-Host "  HOAN TAT 100%! MAY DA DUOC DON SACH HOAN TOAN, KHONG CON SOT FILE NAO!" -ForegroundColor Green
    Write-Host "  (Ban sao tam cua trinh go nay trong %TEMP% cung se tu xoa ngay khi dong)" -ForegroundColor Cyan
    Write-Host "========================================================================" -ForegroundColor Green
} else {
    Write-Host "========================================================================" -ForegroundColor Yellow
    Write-Host "  CON MOT VAI MUC [CON SOT!] O TREN (thuong do dang mo cua so/antivirus khoa)." -ForegroundColor Yellow
    Write-Host "  Hay khoi dong lai may roi chay lai script nay 1 lan nua de don dut diem." -ForegroundColor Yellow
    Write-Host "========================================================================" -ForegroundColor Yellow
}

Write-Host ""
Read-Host "Bam Enter de dong va tu xoa ban tam trinh go cai dat" | Out-Null
if ($allClean) { exit 0 } else { exit 1 }
