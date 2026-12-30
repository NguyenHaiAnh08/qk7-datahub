@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
title QK7 DATAHUB - TRINH BUNG VA CAI DAT MAY MOI (OFFLINE / AIR-GAP)

REM ==============================================================================
REM setup\cai-dat-may-moi-offline.bat
REM
REM Muc tieu:
REM   Tu dong kiem tra tung dieu kien tu nho nhat -> Thong bao "[DU ROI]" neu da
REM   dat, hoac tu dong cai dat / chep / sua cau hinh voi thanh % tien trinh truc
REM   quan -> Chay thanh cong scripts\s.bat.
REM
REM Cach dung tren MAY MOI:
REM   1) Tuong tac truc quan (click dup truc tiep):
REM      F:\QK7_Migrate\qk7-datahub\setup\cai-dat-may-moi-offline.bat
REM   2) Chi dinh thu muc dich / tu dong hoa khong hoi (CLI):
REM      cai-dat-may-moi-offline.bat "D:\trungtamdulieuso-tqs" --auto
REM ==============================================================================

set "QK7_SELF=%~f0"
set "QK7_A1=%~1"
set "QK7_A2=%~2"
set "QK7_A3=%~3"
set "QK7_A4=%~4"
set "QK7_IS_AUTO=0"
for %%A in ("%~1" "%~2" "%~3" "%~4") do (
    if /i "%%~A"=="--auto" set "QK7_IS_AUTO=1"
    if /i "%%~A"=="-Auto" set "QK7_IS_AUTO=1"
)

net session >nul 2>&1
if %errorlevel% neq 0 (
    echo [ADMIN] Dang xin quyen Administrator de cai dat phan mem, SQL Server, SSL va Firewall...
    powershell -NoProfile -ExecutionPolicy Bypass -Command "$q = [char]34; $argList = @(); foreach ($v in @($env:QK7_A1, $env:QK7_A2, $env:QK7_A3, $env:QK7_A4)) { if (-not [string]::IsNullOrWhiteSpace($v)) { $argList += ($q + $v + $q) } }; try { if ($argList.Count -gt 0) { $p = Start-Process -FilePath $env:QK7_SELF -ArgumentList ($argList -join ' ') -Verb RunAs -Wait -PassThru -ErrorAction Stop } else { $p = Start-Process -FilePath $env:QK7_SELF -Verb RunAs -Wait -PassThru -ErrorAction Stop }; if ($p) { exit $p.ExitCode } else { exit 1 } } catch { exit 50 }"
    set "ELEV_ERR=!errorlevel!"
    if not "!ELEV_ERR!"=="50" exit /b !ELEV_ERR!
    echo [CANH BAO] Moi truong hien tai khong ho tro tu nang quyen UAC ^(RunAs^). Tiep tuc chay o che do hien tai...
)

powershell -NoProfile -ExecutionPolicy Bypass -Command "$raw = (Get-Content -LiteralPath $env:QK7_SELF -Encoding UTF8) -join [Environment]::NewLine; $parts = $raw -split ('#__PS_' + 'START__'); if ($parts.Length -lt 2) { Write-Error 'Khong doc duoc khoi PowerShell nhung trong file .bat'; exit 99 }; & ([ScriptBlock]::Create($parts[1])) $env:QK7_SELF $env:QK7_A1 $env:QK7_A2 $env:QK7_A3 $env:QK7_A4; exit $LASTEXITCODE" & set "PS_ERR=!errorlevel!" & (if !PS_ERR! neq 0 (echo. & echo [LOI] Qua trinh bung va cai dat chua hoan tat ^(Ma loi: !PS_ERR!^). & if not "%QK7_IS_AUTO%"=="1" pause)) & exit /b !PS_ERR!
#__PS_START__
param(
    [string]$BatPath,
    [string]$Arg1,
    [string]$Arg2,
    [string]$Arg3,
    [string]$Arg4
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$IsAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

function Test-IsMigrateSourceDir([string]$DirPath) {
    if ([string]::IsNullOrWhiteSpace($DirPath)) { return $false }
    $norm = $DirPath.Trim().Trim('"').TrimEnd('\', '/')
    if (-not (Test-Path -LiteralPath (Join-Path $norm 'qk7-datahub\backend\server.js'))) { return $false }
    if (Test-Path -LiteralPath (Join-Path $norm 'Python313\python.exe')) { return $true }
    if (Test-Path -LiteralPath (Join-Path $norm 'QK7_ThuVienSo.bak')) { return $true }
    if (Test-Path -LiteralPath (Join-Path $norm 'ollama_models\manifests')) { return $true }
    if ((Split-Path -Leaf $norm) -ieq 'QK7_Migrate') { return $true }
    return $false
}

# Phan tich tham so CLI (ho tro --auto, --no-launch, --db=keep|overwrite|drop, duong dan nguon & dich)
$AutoMode       = $false
$NoLaunch       = $false
$AutoDbMode     = 'OVERWRITE'
$ArgMigrateDir  = ''
$ArgTargetInput = ''

foreach ($rawArg in @($Arg1, $Arg2, $Arg3, $Arg4)) {
    if ([string]::IsNullOrWhiteSpace($rawArg)) { continue }
    $cleanArg = $rawArg.Trim().Trim('"')
    if ([string]::IsNullOrWhiteSpace($cleanArg)) { continue }
    if ($cleanArg -imatch '^(--auto|-auto|--yes|-y)$') {
        $AutoMode = $true
    } elseif ($cleanArg -imatch '^(--no-launch|-nolaunch)$') {
        $NoLaunch = $true
    } elseif ($cleanArg -imatch '^--db=(keep|overwrite|drop)$') {
        $AutoDbMode = $Matches[1].ToUpperInvariant()
    } elseif (Test-IsMigrateSourceDir $cleanArg) {
        $ArgMigrateDir = $cleanArg
    } else {
        $ArgTargetInput = $cleanArg
    }
}

$SetupLogPath = Join-Path $env:TEMP 'qk7_cai_dat_may_moi.log'
$TranscriptStarted = $false
try {
    Start-Transcript -Path $SetupLogPath -Force | Out-Null
    $TranscriptStarted = $true
} catch {}

function Exit-Setup([int]$Code) {
    if ($script:TranscriptStarted) {
        try { Stop-Transcript | Out-Null } catch {}
        $script:TranscriptStarted = $false
    }
    exit $Code
}

# Tat QuickEdit Mode cua cua so Console de nguoi dung lo bam chuot vao man hinh den KHONG bi treo dung tien trinh
try {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Qk7ConsoleHelper {
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern IntPtr GetStdHandle(int nStdHandle);
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool GetConsoleMode(IntPtr hConsoleHandle, out uint lpMode);
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool SetConsoleMode(IntPtr hConsoleHandle, uint dwMode);
    public static void DisableQuickEdit() {
        IntPtr h = GetStdHandle(-10);
        uint mode;
        if (GetConsoleMode(h, out mode)) {
            mode &= ~0x0040u; // ENABLE_QUICK_EDIT_MODE
            mode |= 0x0080u;  // ENABLE_EXTENDED_FLAGS
            SetConsoleMode(h, mode);
        }
    }
}
"@ -ErrorAction SilentlyContinue
    [Qk7ConsoleHelper]::DisableQuickEdit()
} catch {}

function Write-Header([string]$Text) {
    Write-Host ""
    Write-Host "========================================================================" -ForegroundColor Cyan
    Write-Host "  $Text" -ForegroundColor White
    Write-Host "========================================================================" -ForegroundColor Cyan
}

function Write-Step([int]$OverallPct, [string]$Title) {
    $filled = [math]::Floor($OverallPct / 5)
    $empty  = 20 - $filled
    $bar    = ('#' * $filled) + ('-' * $empty)
    try { $Host.UI.RawUI.WindowTitle = "QK7 DataHub Setup [$OverallPct%] - $Title" } catch {}
    Write-Host ""
    Write-Host "========================================================================" -ForegroundColor DarkCyan
    Write-Host ("  TIEN TRINH TONG: [{0}] {1,3}%  |  {2}" -f $bar, $OverallPct, $Title) -ForegroundColor Yellow
    Write-Host "========================================================================" -ForegroundColor DarkCyan
}

function Write-Enough([string]$Msg) {
    Write-Host "  [DU ROI]   $Msg -> Di toi buoc tiep theo." -ForegroundColor Green
}

function Write-Info([string]$Msg) {
    Write-Host "  [INFO]     $Msg" -ForegroundColor Cyan
}

function Write-Done([string]$Msg) {
    Write-Host "  [XONG]     $Msg" -ForegroundColor Green
}

function Write-WarnMsg([string]$Msg) {
    Write-Host "  [CANH BAO] $Msg" -ForegroundColor DarkYellow
}

function Write-Fail([string]$Msg) {
    Write-Host "  [LOI]      $Msg" -ForegroundColor Red
}

function Refresh-SessionPath {
    $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $userPath    = [Environment]::GetEnvironmentVariable('Path', 'User')
    $extraPaths  = @()
    if ($env:LOCALAPPDATA) {
        $wgLinks = Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links'
        if (Test-Path -LiteralPath $wgLinks) { $extraPaths += $wgLinks }
    }
    if (Test-Path -LiteralPath 'C:\Program Files\Git\cmd') {
        $extraPaths += 'C:\Program Files\Git\cmd'
    }
    $env:Path = (@($machinePath, $userPath) + $extraPaths | Where-Object { $_ }) -join ';'
}

function Invoke-QuietNative([string]$Exe, [string[]]$CmdArgs) {
    $oldEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $out  = & $Exe @CmdArgs 2>$null
        $code = $LASTEXITCODE
        $text = (($out | ForEach-Object { "$_" }) -join "`n").Trim()
        return [pscustomobject]@{ ExitCode = $code; Output = $text }
    } catch {
        return [pscustomobject]@{ ExitCode = 1; Output = '' }
    } finally {
        $ErrorActionPreference = $oldEap
    }
}

function Restore-QuarantinedGitFiles([string]$RepoDir, [string[]]$RelPaths) {
    if ([string]::IsNullOrWhiteSpace($RepoDir) -or -not (Test-Path -LiteralPath (Join-Path $RepoDir '.git'))) { return }
    $missingRels = @($RelPaths | Where-Object { -not (Test-Path -LiteralPath (Join-Path $RepoDir $_)) })
    if ($missingRels.Count -eq 0) { return }

    Ensure-DefenderExclusion @($RepoDir)
    $gitExe = (Get-Command git -ErrorAction SilentlyContinue).Source
    if (-not $gitExe -and (Test-Path -LiteralPath 'C:\Program Files\Git\cmd\git.exe')) {
        $gitExe = 'C:\Program Files\Git\cmd\git.exe'
    }
    if (-not $gitExe) { return }

    foreach ($rel in $missingRels) {
        $gitRel = $rel -replace '\\', '/'
        $res = Invoke-QuietNative $gitExe @('-C', $RepoDir, 'checkout', 'HEAD', '--', $gitRel)
        if ($res.ExitCode -eq 0 -and (Test-Path -LiteralPath (Join-Path $RepoDir $rel))) {
            Write-Done "Da tu dong khoi phuc file bi trinh diet virus cach ly tu Git: $rel ($RepoDir)"
        }
    }
}

function Format-CliPath([string]$PathStr) {
    if ($PathStr -match '^[A-Za-z]:\\?$') {
        return '"' + $PathStr.Substring(0, 2) + '\\"'
    }
    return '"' + $PathStr.TrimEnd('\') + '"'
}

function Format-Bytes([double]$Bytes) {
    if ($Bytes -ge 1GB) { return ('{0:N2} GB' -f ($Bytes / 1GB)) }
    if ($Bytes -ge 1MB) { return ('{0:N1} MB' -f ($Bytes / 1MB)) }
    if ($Bytes -ge 1KB) { return ('{0:N0} KB' -f ($Bytes / 1KB)) }
    return ('{0:N0} B' -f $Bytes)
}

function Get-DriveFreeBytes([string]$PathStr) {
    try {
        $root = [System.IO.Path]::GetPathRoot($PathStr)
        $di = New-Object System.IO.DriveInfo($root)
        return [double]$di.AvailableFreeSpace
    } catch {
        return -1
    }
}

function Render-InlineBar([int]$Pct, [string]$Detail) {
    if ($Pct -lt 0) { $Pct = 0 }
    if ($Pct -gt 100) { $Pct = 100 }
    $filled = [math]::Floor($Pct / 5)
    $empty  = 20 - $filled
    $bar    = ('#' * $filled) + ('-' * $empty)
    $line   = "  [$bar] {0,3}% | $Detail" -f $Pct
    $width  = 110
    try {
        $w = $Host.UI.RawUI.WindowSize.Width - 2
        if ($w -gt 50) { $width = $w }
    } catch {}
    if ($line.Length -gt $width) {
        $line = $line.Substring(0, $width - 3) + '...'
    } else {
        $line = $line.PadRight($width)
    }
    Write-Host -NoNewline ("`r" + $line) -ForegroundColor Cyan
}

function Ensure-DefenderExclusion([string[]]$Paths) {
    try {
        $defSvc = Get-Service WinDefend -ErrorAction SilentlyContinue
        if (-not $defSvc -or $defSvc.Status -ne 'Running') { return }
        if (-not (Get-Command Add-MpPreference -ErrorAction SilentlyContinue)) { return }
        $existing = @()
        try { $existing = @((Get-MpPreference -ErrorAction SilentlyContinue).ExclusionPath) } catch {}
        foreach ($p in ($Paths | Where-Object { $_ } | Select-Object -Unique)) {
            $norm = $p.TrimEnd('\')
            if (-not ($existing | Where-Object { $_ -and $_.TrimEnd('\') -ieq $norm })) {
                Add-MpPreference -ExclusionPath $norm -ErrorAction SilentlyContinue
            }
        }
    } catch {}
}

function Stop-TargetProcesses([string]$TargetPath) {
    try {
        $norm = $TargetPath.TrimEnd('\')
        $procs = Get-CimInstance Win32_Process -Filter "Name='node.exe' OR Name='python.exe'" -ErrorAction SilentlyContinue |
            Where-Object {
                ($_.ExecutablePath -and $_.ExecutablePath -like "$norm*") -or
                ($_.CommandLine -and $_.CommandLine -like "*$norm*")
            }
        foreach ($p in $procs) {
            Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
        }
        if ($procs) {
            Start-Sleep -Milliseconds 600
            Write-Info "Da tam dung cac tien trinh node/python dang chay tu $TargetPath de tranh khoa file."
        }
    } catch {}
}

function Run-Robocopy([string]$Src, [string]$Dst, [string[]]$ExtraArgs, [string]$Label = 'Dang sao chep') {
    if (-not (Test-Path $Dst)) {
        New-Item -ItemType Directory -Path $Dst -Force | Out-Null
    }

    # Them ngoai le Windows Defender truoc khi chep de tranh nhan nham ca-portal.js / bat / exe -> ERROR 5 Access is denied
    Ensure-DefenderExclusion @($Src, $Dst)

    $qSrc = Format-CliPath $Src
    $qDst = Format-CliPath $Dst
    $extraJoined = ''
    if ($ExtraArgs -and $ExtraArgs.Count -gt 0) {
        $escapedExtra = foreach ($a in $ExtraArgs) {
            if ($a -match '\s') { '"' + $a.Trim('"') + '"' } else { $a }
        }
        $extraJoined = ' ' + ($escapedExtra -join ' ')
    }

    # 1) Quet nhanh (/L /BYTES) de biet CHINH XAC tong so file & dung luong can chep (co spinner chong cam giac treo)
    $dryLog = Join-Path $env:TEMP ("qk7_rc_dry_" + [guid]::NewGuid().ToString('N').Substring(0, 8) + ".log")
    $dryArg = "$qSrc $qDst /L /E /XJ /MT:8 /BYTES /NFL /NDL /NJH /NC /NS /NP /R:1 /W:1$extraJoined `"/UNILOG:$dryLog`""
    $drySw   = [System.Diagnostics.Stopwatch]::StartNew()
    $dryProc = Start-Process -FilePath 'robocopy.exe' -ArgumentList $dryArg -WindowStyle Hidden -PassThru
    $drySpin = @('|', '/', '-', '\')
    $dsIdx   = 0
    while (-not $dryProc.HasExited) {
        Start-Sleep -Milliseconds 300
        $dsIdx = ($dsIdx + 1) % 4
        Write-Host -NoNewline ("`r  [{0}] {1} - Dang tinh tong dung luong can sao chep... ({2})   " -f $drySpin[$dsIdx], $Label, $drySw.Elapsed.ToString('mm\:ss')) -ForegroundColor Cyan
    }
    $drySw.Stop()
    Write-Host ("`r  [INFO]     {0} - Da quet xong sau {1}.                                          " -f $Label, $drySw.Elapsed.ToString('mm\:ss')) -ForegroundColor Cyan
    $filesToCopy = [int64]0
    $bytesToCopy = [double]0
    if (Test-Path $dryLog) {
        $dryLines = Get-Content -LiteralPath $dryLog -Encoding Unicode -ErrorAction SilentlyContinue
        foreach ($ln in $dryLines) {
            if ($ln -match '^\s*Files\s*:\s*(\d+)\s+(\d+)') { $filesToCopy = [int64]$Matches[2] }
            if ($ln -match '^\s*Bytes\s*:\s*(\d+)\s+(\d+)') { $bytesToCopy = [double]$Matches[2] }
        }
        Remove-Item -LiteralPath $dryLog -Force -ErrorAction SilentlyContinue
    }

    if ($filesToCopy -eq 0 -and $bytesToCopy -eq 0 -and $dryProc.ExitCode -lt 8) {
        Render-InlineBar 100 "Khong co file moi/khac biet can chep them (da dong bo 100%)."
        Write-Host ""
        return
    }

    Write-Info ("Can chep: {0:N0} file ({1}). Dang sao chep da luong..." -f $filesToCopy, (Format-Bytes $bytesToCopy))

    # 2) Chay robocopy that kem /A-:RSH (go thuoc tinh Read-Only/Hidden) va /UNILOG de doc tien trinh thuc
    $copyLog = Join-Path $env:TEMP ("qk7_rc_run_" + [guid]::NewGuid().ToString('N').Substring(0, 8) + ".log")
    $runArg  = "$qSrc $qDst /E /XJ /MT:8 /A-:RSH /BYTES /NDL /NJH /NJS /NC /NP /R:2 /W:2$extraJoined `"/UNILOG:$copyLog`""

    $startFree = Get-DriveFreeBytes $Dst
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $proc = Start-Process -FilePath 'robocopy.exe' -ArgumentList $runArg -WindowStyle Hidden -PassThru

    $logOffset = [int64]0
    $filesDone = [int64]0
    $logBytes  = [double]0
    $bestBytes = [double]0
    $lastFile  = 'Dang khoi tao...'
    $spinner   = @('|', '/', '-', '\')
    $spinIdx   = 0

    try {
        while (-not $proc.HasExited) {
            Start-Sleep -Milliseconds 400
            $spinIdx = ($spinIdx + 1) % 4

            # Doc cac dong moi ghi vao copyLog (mo bang FileShare.ReadWrite de khong khoa robocopy)
            if (Test-Path $copyLog) {
                $fs = $null
                $sr = $null
                try {
                    $fs = New-Object System.IO.FileStream($copyLog, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
                    if ($fs.Length -gt $logOffset) {
                        [void]$fs.Seek($logOffset, [System.IO.SeekOrigin]::Begin)
                        $sr = New-Object System.IO.StreamReader($fs, [System.Text.Encoding]::Unicode)
                        while (-not $sr.EndOfStream) {
                            $ln = $sr.ReadLine()
                            if ($ln -match '^\s*(\d+)\s+(.+)$') {
                                $fBytes = [double]$Matches[1]
                                $fPath  = ($Matches[2].Trim() -replace '\s+Retrying\.\.\.$', '')
                                $filesDone++
                                $logBytes += $fBytes
                                try { $lastFile = [System.IO.Path]::GetFileName($fPath) } catch { $lastFile = $fPath }
                            }
                        }
                        $logOffset = $fs.Position
                    }
                } catch {} finally {
                    if ($sr) { $sr.Dispose() }
                    if ($fs) { $fs.Dispose() }
                }
            }

            # Ket hop logBytes (chinh xac theo file xong) va delta dung luong o dich (cap nhat muot ca khi dang chep 1 file 1.67 GB)
            $curFree = Get-DriveFreeBytes $Dst
            $deltaBytes = if ($startFree -gt 0 -and $curFree -ge 0) { [math]::Max(0.0, $startFree - $curFree) } else { 0.0 }
            $estBytes = [math]::Max($logBytes, $deltaBytes)
            if ($bytesToCopy -gt 0 -and $estBytes -gt $bytesToCopy) { $estBytes = $bytesToCopy }
            if ($estBytes -gt $bestBytes) { $bestBytes = $estBytes }

            $pct = 0
            if ($bytesToCopy -gt 0) {
                $pct = [int][math]::Floor(($bestBytes * 100.0) / $bytesToCopy)
                if ($pct -ge 100) { $pct = 99 }
            } elseif ($filesToCopy -gt 0) {
                $pct = [int][math]::Min(99, [math]::Floor(($filesDone * 100.0) / $filesToCopy))
            }

            $elapsedSec = [math]::Max(0.5, $sw.Elapsed.TotalSeconds)
            $speedMb    = ($bestBytes / 1MB) / $elapsedSec
            $elapsedStr = $sw.Elapsed.ToString('mm\:ss')
            $shortName  = if ($lastFile.Length -gt 28) { $lastFile.Substring(0, 25) + '...' } else { $lastFile }

            $detail = ("{0} {1}/{2} | {3:N1} MB/s | {4} | {5}" -f $spinner[$spinIdx], (Format-Bytes $bestBytes), (Format-Bytes $bytesToCopy), $speedMb, $elapsedStr, $shortName)
            Render-InlineBar $pct $detail
        }

        $sw.Stop()
        $exitCode = $proc.ExitCode
        if ($exitCode -ge 8) {
            Write-Host ""
            $failedSrcFiles = New-Object System.Collections.Generic.List[string]
            if (Test-Path $copyLog) {
                $logLines = Get-Content -LiteralPath $copyLog -Encoding Unicode -ErrorAction SilentlyContinue
                foreach ($ll in $logLines) {
                    if ($ll -match 'ERROR\s+\d+\s+\(0x[0-9A-Fa-f]+\)\s+Copying File\s+(.+)$') {
                        $fp = $Matches[1].Trim()
                        if (-not $failedSrcFiles.Contains($fp)) { $failedSrcFiles.Add($fp) }
                    }
                }
            }

            if ($failedSrcFiles.Count -gt 0) {
                Write-WarnMsg "Co $($failedSrcFiles.Count) file bi chan quyen truy cap (ERROR 5 / Access Denied - thuong do trinh diet virus hoac thuoc tinh khoa file). Dang tu dong go khoa va thu lai..."
                $srcNorm = $Src.TrimEnd('\')
                $unresolved = New-Object System.Collections.Generic.List[string]

                foreach ($sf in $failedSrcFiles) {
                    $relPart = if ($sf.StartsWith($srcNorm, [System.StringComparison]::OrdinalIgnoreCase)) {
                        $sf.Substring($srcNorm.Length).TrimStart('\')
                    } else {
                        [System.IO.Path]::GetFileName($sf)
                    }
                    $df = Join-Path $Dst $relPart
                    $dfParent = Split-Path -Parent $df
                    if ($dfParent -and -not (Test-Path $dfParent)) {
                        New-Item -ItemType Directory -Path $dfParent -Force | Out-Null
                    }

                    Ensure-DefenderExclusion @($sf, $df)

                    $copiedOk = $false
                    # Thu go Read-Only / cap quyen Administrators tren file dich va copy truc tiep
                    try {
                        if (Test-Path $df) {
                            [void](Invoke-QuietNative 'attrib.exe' @('-R', '-H', '-S', $df))
                            [void](Invoke-QuietNative 'icacls.exe' @($df, '/grant', '*S-1-5-32-544:(F)'))
                        }
                        Copy-Item -LiteralPath $sf -Destination $df -Force -ErrorAction Stop
                        $copiedOk = $true
                        Write-Done "Da go khoa va chep thanh cong: $relPart"
                    } catch {
                        # Thu them takeown neu ACL cua file dich bi khoa chat
                        try {
                            if (Test-Path $df) {
                                [void](Invoke-QuietNative 'takeown.exe' @('/F', $df, '/A'))
                                [void](Invoke-QuietNative 'icacls.exe' @($df, '/grant', '*S-1-5-32-544:(F)'))
                                [void](Invoke-QuietNative 'attrib.exe' @('-R', '-H', '-S', $df))
                            }
                            Copy-Item -LiteralPath $sf -Destination $df -Force -ErrorAction Stop
                            $copiedOk = $true
                            Write-Done "Da lay quyen so huu va chep thanh cong: $relPart"
                        } catch {}
                    }

                    while (-not $copiedOk) {
                        if ($AutoMode) {
                            Write-WarnMsg "[AUTO] Trinh diet virus dang chan '$relPart' -> Tam bo qua de khoi phuc o buoc sau."
                            $copiedOk = $true
                            break
                        }
                        Write-Host ""
                        Write-WarnMsg "TRINH DIET VIRUS (Windows Defender / BKAV / Kaspersky...) DANG CHAN FILE:"
                        Write-Host "    File nguon: $sf" -ForegroundColor Yellow
                        Write-Host "    File dich : $df" -ForegroundColor Yellow
                        Write-Host "    Ly do     : File nay (vd ca-portal.js) chua kich ban cai chung chi RootCA/hosts noi bo cho may con (hoan toan an toan)." -ForegroundColor Gray
                        if (Test-Path $df) {
                            $dfSize = (Get-Item -LiteralPath $df -Force -ErrorAction SilentlyContinue).Length
                            Write-Info "Ban dich hien DA CO san file nay ($dfSize bytes)."
                        }
                        Write-Host "    [1] Thu chep lai ngay (sau khi ban tam tat Diet virus / them ngoai le cho thu muc nguon & dich)" -ForegroundColor White
                        Write-Host "    [2] Bo qua file bi chan nay va tiep tuc cai dat" -ForegroundColor White
                        Write-Host "    [3] Dung cai dat" -ForegroundColor White
                        $rChoice = (Read-Host "  Chon phuong an (1, 2 hoac 3)").Trim()
                        if ($rChoice -eq '1') {
                            Ensure-DefenderExclusion @($Src, $Dst, $sf, $df)
                            try {
                                if (Test-Path $df) { [void](Invoke-QuietNative 'attrib.exe' @('-R', '-H', '-S', $df)) }
                                Copy-Item -LiteralPath $sf -Destination $df -Force -ErrorAction Stop
                                $copiedOk = $true
                                Write-Done "Da chep thanh cong: $relPart"
                            } catch {
                                Write-Fail "Van bi chan: $($_.Exception.Message)"
                            }
                        } elseif ($rChoice -eq '2') {
                            Write-WarnMsg "Da bo qua file bi chan: $relPart (nho kiem tra/chep lai sau khi them ngoai le diet virus)."
                            $copiedOk = $true
                        } elseif ($rChoice -eq '3') {
                            $unresolved.Add($sf)
                            break
                        }
                    }
                }

                if ($unresolved.Count -gt 0) {
                    throw "Nguoi dung da dung cai dat do file bi chan: $($unresolved -join ', ')"
                }
            } else {
                if (Test-Path $copyLog) {
                    Write-Fail "Chi tiet loi robocopy (10 dong cuoi):"
                    Get-Content -LiteralPath $copyLog -Encoding Unicode -Tail 10 -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "    $_" -ForegroundColor Red }
                }
                throw "Robocopy that bai (ExitCode=$exitCode): $Src -> $Dst"
            }
        }

        $totalSec = [math]::Max(0.1, $sw.Elapsed.TotalSeconds)
        $avgMb    = ($bytesToCopy / 1MB) / $totalSec
        Render-InlineBar 100 ("Hoan tat {0} ({1:N0} file) | TB {2:N1} MB/s | {3}" -f (Format-Bytes $bytesToCopy), $filesToCopy, $avgMb, $sw.Elapsed.ToString('mm\:ss'))
        Write-Host ""
    } finally {
        if (Test-Path $copyLog) {
            Remove-Item -LiteralPath $copyLog -Force -ErrorAction SilentlyContinue
        }
    }
}

function Wait-ProcessWithTimer([System.Diagnostics.Process]$Proc, [string]$Label) {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $spinner = @('|', '/', '-', '\')
    $i = 0
    while (-not $Proc.HasExited) {
        Start-Sleep -Milliseconds 500
        $i = ($i + 1) % 4
        Write-Host -NoNewline ("`r  [{0}] {1} ... Da chay: {2}   " -f $spinner[$i], $Label, $sw.Elapsed.ToString('mm\:ss')) -ForegroundColor Cyan
    }
    $sw.Stop()
    Write-Host ("`r  [XONG] {0} (Hoan tat sau {1})                    " -f $Label, $sw.Elapsed.ToString('mm\:ss')) -ForegroundColor Green
}

function Find-Installer([string]$InstallersDir, [string[]]$Patterns) {
    if (-not (Test-Path $InstallersDir)) { return $null }
    foreach ($p in $Patterns) {
        $match = Get-ChildItem -Path $InstallersDir -File -Filter $p -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($match) { return $match.FullName }
    }
    return $null
}

function Get-PrimaryLanIP {
    $gwIface = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue |
        Sort-Object RouteMetric | Select-Object -First 1 -ExpandProperty ifIndex
    if ($gwIface) {
        $gwIp = Get-NetIPAddress -InterfaceIndex $gwIface -AddressFamily IPv4 -ErrorAction SilentlyContinue |
            Where-Object { $_.IPAddress -ne '127.0.0.1' -and $_.IPAddress -notlike '169.254.*' } |
            Select-Object -First 1 -ExpandProperty IPAddress
        if (-not [string]::IsNullOrWhiteSpace($gwIp)) { return $gwIp }
    }
    $detected = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object {
            $_.IPAddress -ne '127.0.0.1' -and
            $_.IPAddress -notlike '169.254.*' -and
            $_.InterfaceAlias -notmatch 'Loopback|Bluetooth|vEthernet|Docker|WSL|VPN|Virtual'
        } | Select-Object -First 1 -ExpandProperty IPAddress
    if ([string]::IsNullOrWhiteSpace($detected)) { return '127.0.0.1' }
    return $detected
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

function Invoke-SqlNonQuery([string]$ConnStr, [string]$Sql, [switch]$ShowProgress) {
    $conn = New-Object System.Data.SqlClient.SqlConnection($ConnStr)
    try {
        if ($ShowProgress) {
            $conn.FireInfoMessageEventOnUserErrors = $false
            $handler = [System.Data.SqlClient.SqlInfoMessageEventHandler]{
                param($sender, $eventArgs)
                foreach ($err in $eventArgs.Errors) {
                    $msg = $err.Message.Trim()
                    if ($msg -match '(\d+)\s+percent\s+processed') {
                        Render-InlineBar ([int]$Matches[1]) "SQL Server: $msg"
                    } elseif ($msg) {
                        Write-Host ""
                        Write-Host "  [SQL]      $msg" -ForegroundColor Gray
                    }
                }
            }
            $conn.add_InfoMessage($handler)
        }
        $conn.Open()
        $cmd = $conn.CreateCommand()
        $cmd.CommandTimeout = 0
        $cmd.CommandText = $Sql
        [void]$cmd.ExecuteNonQuery()
        if ($ShowProgress) {
            Render-InlineBar 100 "SQL Server da xu ly xong 100%."
            Write-Host ""
        }
    } finally {
        if ($conn.State -ne 'Closed') { $conn.Close() }
        $conn.Dispose()
    }
}

function Read-DotEnv([string]$Path) {
    $map = @{}
    if (-not (Test-Path $Path)) { return $map }
    foreach ($line in (Get-Content -LiteralPath $Path -Encoding UTF8)) {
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

function Set-DotEnvValue([string]$Path, [string]$Key, [string]$NewValue) {
    $lines = New-Object System.Collections.Generic.List[string]
    $found = $false
    foreach ($line in (Get-Content -LiteralPath $Path -Encoding UTF8)) {
        if ($line -match "^\s*$([regex]::Escape($Key))\s*=") {
            $lines.Add("$Key=$NewValue")
            $found = $true
        } else {
            $lines.Add($line)
        }
    }
    if (-not $found) { $lines.Add("$Key=$NewValue") }
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllLines($Path, $lines, $utf8NoBom)
}

# ==============================================================================
# BUOC 0: XAC DINH THU MUC NGUON (F:\QK7_Migrate) VA CHON O DIA + TEN THU MUC DICH
# ==============================================================================
Write-Header "QK7 DATAHUB - TRINH BUNG VA CAI DAT MAY MOI (OFFLINE / AIR-GAP)"
Write-Step 0 "[0/7] Kiem tra nguon Migrate va chon o dia / thu muc dich"

$MigrateDir = $null
$candidates = New-Object System.Collections.Generic.List[string]
if (-not [string]::IsNullOrWhiteSpace($ArgMigrateDir)) {
    $candidates.Add($ArgMigrateDir.Trim('"'))
}
if ($BatPath) {
    $batFolder = Split-Path -Parent $BatPath
    $candidates.Add($batFolder)
    $parent1 = Split-Path -Parent $batFolder
    if ($parent1) {
        $parent2 = Split-Path -Parent $parent1
        if ($parent2) { $candidates.Add($parent2) }
    }
}
$candidates.Add('F:\QK7_Migrate')
foreach ($drv in ([System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady -and $_.Name -ne 'C:\' })) {
    $candidates.Add((Join-Path $drv.Name 'QK7_Migrate'))
}

foreach ($c in ($candidates | Select-Object -Unique)) {
    if ($c -and (Test-IsMigrateSourceDir $c)) {
        $MigrateDir = $c
        break
    }
}
if (-not $MigrateDir) {
    foreach ($c in ($candidates | Select-Object -Unique)) {
        if ($c -and (Test-Path (Join-Path $c 'qk7-datahub\backend\server.js'))) {
            $MigrateDir = $c
            break
        }
    }
}

while (-not $MigrateDir) {
    if ($AutoMode) {
        Write-Fail "Khong tu dong tim thay thu muc nguon QK7_Migrate."
        Exit-Setup 1
    }
    Write-WarnMsg "Khong tu dong tim thay thu muc QK7_Migrate (vd: F:\QK7_Migrate)."
    $manual = (Read-Host "  Nhap duong dan thu muc nguon QK7_Migrate (hoac bam Enter de thoat)").Trim('"')
    if ([string]::IsNullOrWhiteSpace($manual)) { Exit-Setup 1 }
    if (Test-Path (Join-Path $manual 'qk7-datahub\backend\server.js')) {
        $MigrateDir = $manual
    } else {
        Write-Fail "Khong thay 'qk7-datahub\backend\server.js' trong '$manual'."
    }
}

$SrcProject    = Join-Path $MigrateDir 'qk7-datahub'
$SrcPython     = Join-Path $MigrateDir 'Python313'
$SrcOllama     = Join-Path $MigrateDir 'ollama_models'
$SrcBak        = Join-Path $MigrateDir 'QK7_ThuVienSo.bak'
$RerankerRel   = 'models\bge-reranker-v2-m3-int8'
$SrcReranker   = Join-Path $MigrateDir $RerankerRel
$InstallersDir = Join-Path $MigrateDir 'Installers'
$migrateRoot   = ([System.IO.Path]::GetPathRoot($MigrateDir)).TrimEnd('\')

Ensure-DefenderExclusion @($MigrateDir, $SrcProject)
Restore-QuarantinedGitFiles $SrcProject @('backend\src\ca-portal.js')

Write-Host ""
Write-Host "  Danh sach o dia san sang tren may nay:" -ForegroundColor White
$readyDrives = [System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady }
$defaultDrive = $null
$bestFreeBytes = -1
$existingByDrive = @{}

foreach ($d in $readyDrives) {
    $drvRoot = $d.Name.TrimEnd('\')
    $drvLetter = $drvRoot.Substring(0, 1).ToUpper()
    $freeGb = [math]::Round($d.AvailableFreeSpace / 1GB, 2)
    $totalGb = [math]::Round($d.TotalSize / 1GB, 2)
    $label = if ($d.VolumeLabel) { $d.VolumeLabel } else { 'Local Disk' }
    $tags = New-Object System.Collections.Generic.List[string]
    $isMig = ($drvRoot -ieq $migrateRoot)
    if ($isMig) { $tags.Add('NGUON MIGRATE') }

    $detectedProj = $null
    if (-not $isMig) {
        if (Test-Path (Join-Path $d.Name 'qk7-datahub\backend\server.js')) {
            $detectedProj = Join-Path $d.Name 'qk7-datahub'
        } else {
            $topSubs = Get-ChildItem -LiteralPath $d.Name -Directory -Force -ErrorAction SilentlyContinue |
                Where-Object { $_.Name -notin @('Windows', 'Program Files', 'Program Files (x86)', 'ProgramData', '$Recycle.Bin', 'System Volume Information', 'Recovery', 'Users') }
            foreach ($ts in $topSubs) {
                if (Test-Path (Join-Path $ts.FullName 'qk7-datahub\backend\server.js')) {
                    $detectedProj = Join-Path $ts.FullName 'qk7-datahub'
                    break
                } elseif (Test-Path (Join-Path $ts.FullName 'backend\server.js')) {
                    $detectedProj = $ts.FullName
                    break
                }
            }
        }
    }
    if ($detectedProj) {
        $existingByDrive[$drvLetter] = $detectedProj
        $tags.Add("DA CO: $detectedProj")
    }
    $tagText = if ($tags.Count -gt 0) { " [" + ($tags -join ', ') + "]" } else { "" }
    Write-Host ("    - {0}  ({1}) | Trong: {2} GB / {3} GB{4}" -f $drvRoot, $label, $freeGb, $totalGb, $tagText) -ForegroundColor Gray

    if (-not $isMig) {
        if ($detectedProj -and -not $defaultDrive) {
            $defaultDrive = $drvLetter
        } elseif ($drvLetter -ne 'C' -and $d.AvailableFreeSpace -gt $bestFreeBytes) {
            $bestFreeBytes = $d.AvailableFreeSpace
            if (-not $defaultDrive -or -not $existingByDrive.ContainsKey($defaultDrive)) {
                $defaultDrive = $drvLetter
            }
        }
    }
}
if (-not $defaultDrive) { $defaultDrive = 'C' }

$TargetDir = $null
if (-not [string]::IsNullOrWhiteSpace($ArgTargetInput)) {
    $normTargetIn = $ArgTargetInput.Trim().Trim('"').TrimEnd('\', '/')
    if ($normTargetIn -match '^[A-Za-z]:$') {
        $TargetDir = "${normTargetIn}\qk7-datahub"
    } elseif (($normTargetIn -imatch '(^|\\)qk7-datahub$') -or (Test-Path -LiteralPath (Join-Path $normTargetIn 'backend\server.js'))) {
        $TargetDir = $normTargetIn
    } else {
        $TargetDir = Join-Path $normTargetIn 'qk7-datahub'
    }
    Write-Info "Da nhan thu muc dich tu tham so dong lenh: $TargetDir"
}

while (-not $TargetDir) {
    if ($AutoMode) {
        $TargetDir = if ($existingByDrive.ContainsKey($defaultDrive)) { $existingByDrive[$defaultDrive] } else { "${defaultDrive}:\qk7-datahub" }
        break
    }
    $drvInput = (Read-Host "  Ban can cai du an vao O dia nao ? (nhap ten o vi du E, D, C) [Enter = mac dinh $defaultDrive]").Trim()
    if ([string]::IsNullOrWhiteSpace($drvInput)) { $drvInput = $defaultDrive }
    $chosenLetter = $drvInput.TrimEnd('\', ':').ToUpper()
    if ($chosenLetter.Length -ne 1 -or $chosenLetter -notmatch '^[A-Z]$') {
        Write-Fail "Ten o dia khong hop le ('$drvInput'). Hay nhap 1 chu cai nhu E, D hoac C."
        continue
    }
    $chosenRoot = "${chosenLetter}:\"
    if (-not (Test-Path $chosenRoot)) {
        Write-Fail "O dia $chosenRoot khong ton tai tren may nay."
        continue
    }
    if ($chosenRoot.TrimEnd('\') -ieq $migrateRoot) {
        Write-WarnMsg "Ban dang chon trung o nguon Migrate ($migrateRoot). Nen chon o khac (nhu E: hoac D:)!"
        $confirmSame = Read-Host "  Van muon chon $chosenRoot? (y/N)"
        if ($confirmSame -notmatch '^(y|yes)$') { continue }
    }

    $candidateTarget = $null
    $defaultSubHint = if ($existingByDrive.ContainsKey($chosenLetter)) { $existingByDrive[$chosenLetter] } else { "${chosenLetter}:\qk7-datahub" }
    while (-not $candidateTarget) {
        $folderInput = (Read-Host "  Co can tao ten thu muc du an tren o ${chosenLetter}: khong ? (nhap ten vi du trungtamdulieuso-tqs, hoac nhan Enter -> $defaultSubHint)").Trim()
        if ([string]::IsNullOrWhiteSpace($folderInput)) {
            $candidateTarget = $defaultSubHint
        } else {
            $cleanFolder = $folderInput.Trim('\', '/', ' ')
            if ([string]::IsNullOrWhiteSpace($cleanFolder)) {
                $candidateTarget = $defaultSubHint
            } elseif ($cleanFolder -match '[:*?"<>|]') {
                Write-Fail "Ten thu muc khong duoc chua ky tu dac biet (: * ? `" < > |). Hay nhap lai."
            } elseif ($cleanFolder -imatch '(^|\\)qk7-datahub$') {
                $candidateTarget = Join-Path $chosenRoot $cleanFolder
            } else {
                $candidateTarget = Join-Path (Join-Path $chosenRoot $cleanFolder) 'qk7-datahub'
            }
        }
    }

    $drvObj = $readyDrives | Where-Object { $_.Name -ieq $chosenRoot } | Select-Object -First 1
    if ($drvObj -and $drvObj.AvailableFreeSpace -lt 11GB -and -not (Test-Path $candidateTarget)) {
        $freeGbWarn = [math]::Round($drvObj.AvailableFreeSpace / 1GB, 2)
        Write-WarnMsg "O $chosenRoot chi con $freeGbWarn GB trong (du an day du can ~10-11 GB)."
        $confirmLow = Read-Host "  Van tiep tuc cai vao $candidateTarget? (y/N)"
        if ($confirmLow -notmatch '^(y|yes)$') { continue }
    }
    $TargetDir = $candidateTarget
}

Ensure-DefenderExclusion @((Split-Path -Parent $TargetDir), $TargetDir)

Write-Info "Nguon Migrate : $MigrateDir"
Write-Info "Thu muc dich  : $TargetDir"

$missingInMigrate = @()
if (-not (Test-Path $SrcProject)) { $missingInMigrate += 'qk7-datahub\' }
if (-not (Test-Path (Join-Path $SrcPython 'python.exe'))) { $missingInMigrate += 'Python313\python.exe' }
if (-not (Test-Path (Join-Path $SrcOllama 'manifests'))) { $missingInMigrate += 'ollama_models\manifests' }
if (-not (Test-Path $SrcBak)) { $missingInMigrate += 'QK7_ThuVienSo.bak' }
if ($missingInMigrate.Count -gt 0) {
    Write-WarnMsg "Goi Migrate thieu cac thanh phan sau: $($missingInMigrate -join ', ')"
} else {
    Write-Enough "Goi nguon $MigrateDir da co du 4 phan (qk7-datahub, Python313, ollama_models, QK7_ThuVienSo.bak)"
}

# ==============================================================================
# BUOC 1: KIEM TRA VA CAI DAT PHAN MEM NEN (Node.js >= 22.13, SQL Server, Ollama, ZK9500)
# ==============================================================================
Write-Step 10 "[1/7] Kiem tra & cai dat bo sung phan mem nen"
Refresh-SessionPath

# 1.1 Node.js >= 22.13
function Get-NodeVersionObj {
    Refresh-SessionPath
    $nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
    if (-not $nodeExe -and (Test-Path 'C:\Program Files\nodejs\node.exe')) {
        $nodeExe = 'C:\Program Files\nodejs\node.exe'
        $env:Path = "C:\Program Files\nodejs;$env:Path"
    }
    if (-not $nodeExe) { return $null }
    $nvRes = Invoke-QuietNative $nodeExe @('-v')
    $verStr = $nvRes.Output -replace '^v', ''
    try { return [version]$verStr } catch { return $null }
}

$nodeVer = Get-NodeVersionObj
while (-not $nodeVer -or $nodeVer -lt [version]'22.13.0') {
    if ($nodeVer) {
        Write-WarnMsg "Node.js hien tai la v$nodeVer, yeu cau >= 22.13.0."
    } else {
        Write-WarnMsg "May chua cai Node.js (>= 22.13.0)."
    }
    $nodeInst = Find-Installer $InstallersDir @('*node*.msi', '*node*.exe')
    if ($nodeInst) {
        Write-Info "Dang cai dat Node.js tu: $nodeInst (co hien thanh tien trinh)..."
        if ($nodeInst -match '\.msi$') {
            $p = Start-Process msiexec.exe -ArgumentList "/i `"$nodeInst`" /passive /norestart" -PassThru
        } else {
            $p = Start-Process $nodeInst -PassThru
        }
        Wait-ProcessWithTimer $p "Cai dat Node.js"
        $nodeVer = Get-NodeVersionObj
        if ($nodeVer -and $nodeVer -ge [version]'22.13.0') { break }
    } else {
        Write-WarnMsg "Khong tim thay bo cai Node.js trong '$InstallersDir'."
        if ($AutoMode) { Exit-Setup 2 }
        Write-Host "  -> Hay cai Node.js >= 22.13.0 thu cong (hoac chep file node-*.msi vao '$InstallersDir')," -ForegroundColor White
        Read-Host "     sau do bam Enter de kiem tra lai" | Out-Null
        $nodeVer = Get-NodeVersionObj
    }
}
Write-Enough "Node.js v$nodeVer da san sang (>= 22.13.0)"

# 1.2 SQL Server Express / Default (>= 2022 / Major >= 16)
function Get-ReadySqlService {
    $svc = Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq 'MSSQL$SQLEXPRESS' } | Select-Object -First 1
    if (-not $svc) {
        $svc = Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq 'MSSQLSERVER' } | Select-Object -First 1
    }
    if ($svc -and $svc.Status -ne 'Running') {
        Write-Info "Dang khoi dong dich vu $($svc.Name)..."
        Start-Service -Name $svc.Name
        $svc.WaitForStatus('Running', (New-TimeSpan -Seconds 25))
    }
    return $svc
}

$sqlSvc = Get-ReadySqlService
while (-not $sqlSvc) {
    Write-WarnMsg "May chua cai Microsoft SQL Server (SQLEXPRESS / MSSQLSERVER)."
    $sqlInst = Find-Installer $InstallersDir @('*SQLEXPR*.exe', '*SQL*.exe')
    if ($sqlInst) {
        Write-Info "Dang mo trinh cai dat SQL Server: $sqlInst ..."
        $pSql = Start-Process $sqlInst -PassThru
        Wait-ProcessWithTimer $pSql "Cai dat SQL Server"
        $sqlSvc = Get-ReadySqlService
    } else {
        Write-WarnMsg "Khong tim thay bo cai SQL Server trong '$InstallersDir'."
        if ($AutoMode) { Exit-Setup 2 }
        Read-Host "  -> Hay cai SQL Server 2022 Express, sau do bam Enter de kiem tra lai" | Out-Null
        $sqlSvc = Get-ReadySqlService
    }
}
$SqlInstanceServer = if ($sqlSvc.Name -eq 'MSSQL$SQLEXPRESS') { 'localhost\SQLEXPRESS' } else { 'localhost' }
$WinAuthMasterConn = "Server=$SqlInstanceServer;Database=master;Integrated Security=True;TrustServerCertificate=True;"
$sqlMajor = [int](Invoke-SqlScalar $WinAuthMasterConn "SELECT CAST(SERVERPROPERTY('ProductMajorVersion') AS INT)")
if ($sqlMajor -lt 16) {
    Write-Fail "SQL Server hien tai la phien ban $sqlMajor (< 16 / SQL 2022). File .bak tu SQL 2022 khong restore ve ban cu hon duoc."
    Exit-Setup 2
}
Write-Enough "SQL Server ($($sqlSvc.Name), phien ban $sqlMajor.x) dang chay"

# 1.3 Ollama
function Get-OllamaExe {
    Refresh-SessionPath
    $cmd = Get-Command ollama -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $localOllama = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'
    if (Test-Path $localOllama) { return $localOllama }
    return $null
}

$ollamaExe = Get-OllamaExe
while (-not $ollamaExe) {
    Write-WarnMsg "May chua cai phan mem Ollama."
    $ollamaInst = Find-Installer $InstallersDir @('*Ollama*.exe')
    if ($ollamaInst) {
        Write-Info "Dang cai dat Ollama tu: $ollamaInst (co hien thanh tien trinh)..."
        $pOl = Start-Process $ollamaInst -ArgumentList '/SILENT /NORESTART' -PassThru
        Wait-ProcessWithTimer $pOl "Cai dat Ollama"
        $ollamaExe = Get-OllamaExe
        if ($ollamaExe) { break }
    } else {
        Write-WarnMsg "Khong tim thay bo cai Ollama trong '$InstallersDir'."
        if ($AutoMode) { Exit-Setup 2 }
        Read-Host "  -> Hay cai OllamaSetup.exe, sau do bam Enter de kiem tra lai" | Out-Null
        $ollamaExe = Get-OllamaExe
    }
}
Write-Enough "Ollama da cai dat ($ollamaExe)"
# Khong cho Ollama noi ra ollama.com (tat model dam may va tim kiem web)
[Environment]::SetEnvironmentVariable('OLLAMA_NO_CLOUD', '1', 'User')
$env:OLLAMA_NO_CLOUD = '1'

# 1.4 Driver ZKTeco ZK9500 (tuy chon tren may chu neu co cam dau doc van tay)
$zkDll = Join-Path $env:SystemRoot 'System32\libzkfp.dll'
if (Test-Path $zkDll) {
    Write-Enough "Driver may quet van tay ZKTeco ZK9500 (libzkfp.dll) da co"
} else {
    $zkInst = Find-Installer $InstallersDir @('*ZK*.exe', '*ZK*.msi', '*libzkfp*.exe')
    if ($zkInst) {
        Write-Info "Phat hien bo cai driver ZK9500: $zkInst. Dang cai dat..."
        $pZk = Start-Process $zkInst -PassThru
        Wait-ProcessWithTimer $pZk "Cai dat driver ZK9500"
    }
    if (Test-Path $zkDll) {
        Write-Enough "Da cai dat driver ZKTeco ZK9500 (libzkfp.dll)"
    } else {
        Write-WarnMsg "Chua co C:\Windows\System32\libzkfp.dll. Neu may chu nay KHONG cam may quet van tay truc tiep thi khong sao (cac may tram client se cai rieng)."
        $hasScanner = if ($AutoMode) { 'n' } else { Read-Host "  May chu nay co cam dau doc van tay ZK9500 khong? (y/N)" }
        if ($hasScanner -match '^(y|yes)$') {
            Read-Host "  -> Hay cai driver ZK9500 roi bam Enter de tiep tuc" | Out-Null
            if (-not (Test-Path $zkDll)) {
                Write-WarnMsg "Van chua thay libzkfp.dll - tiep tuc cai dat cac buoc con lai."
            } else {
                Write-Enough "Da nhan dien libzkfp.dll"
            }
        } else {
            Write-Enough "Bo qua driver ZK9500 tren may chu (khong dung may quet tai server)"
        }
    }
}

# ==============================================================================
# BUOC 2: CHEP DU AN QK7-DATAHUB VAO THU MUC DICH DA CHON (CO % TIEN TRINH THUC)
# ==============================================================================
Write-Step 25 "[2/7] Kiem tra & chep ma nguon + du lieu du an vao $TargetDir"

$requiredProjectPaths = @(
    'backend\server.js',
    'backend\src\ca-portal.js',
    'backend\node_modules',
    'backend\public\index.html',
    'backend\uploads',
    'backend\.env',
    'frontend\node_modules',
    'boxchat\main.py',
    'boxchat\.env',
    'boxchat\local_storage\qdrant_data',
    'ocr-service\venv\Scripts\python.exe',
    'ocr-service\model_weight\vietocr\vgg_seq2seq.pth',
    'scripts\s.bat'
)

Restore-QuarantinedGitFiles $SrcProject @('backend\src\ca-portal.js')

$missingTarget = @()
foreach ($rel in $requiredProjectPaths) {
    if (-not (Test-Path (Join-Path $TargetDir $rel))) { $missingTarget += $rel }
}

$sameFolder = ($SrcProject.TrimEnd('\') -ieq $TargetDir.TrimEnd('\'))
if ($sameFolder) {
    Write-Enough "Dang chay truc tiep tai thu muc dich $TargetDir"
} elseif ($missingTarget.Count -eq 0) {
    Write-Enough "Thu muc $TargetDir da co du cac thanh phan chinh"
    $syncChoice = if ($AutoMode) { 'Y' } else { Read-Host "  Ban co muon dong bo cap nhat file moi tu '$SrcProject' sang khong? (Y/n)" }
    if ($syncChoice -notmatch '^(n|no)$') {
        Stop-TargetProcesses $TargetDir
        Run-Robocopy $SrcProject $TargetDir @('/XD', '__pycache__', '.mypy_cache', '/XF', '*.lock') "Dong bo qk7-datahub"
        Write-Done "Da dong bo xong $TargetDir"
    }
} else {
    Write-Info "Thieu $($missingTarget.Count) thanh phan tai $TargetDir ($($missingTarget[0])...). Dang chep toan bo tu $SrcProject..."
    Stop-TargetProcesses $TargetDir
    Run-Robocopy $SrcProject $TargetDir @('/XD', '__pycache__', '.mypy_cache', '/XF', '*.lock') "Chep du an qk7-datahub"
    Write-Done "Da chep du an sang $TargetDir"
}

Restore-QuarantinedGitFiles $TargetDir @('backend\src\ca-portal.js')

$stillMissing = @()
foreach ($rel in $requiredProjectPaths) {
    if (-not (Test-Path (Join-Path $TargetDir $rel))) { $stillMissing += $rel }
}
if ($stillMissing.Count -gt 0) {
    Write-Fail "Sau khi chep van thieu cac file/thu muc quan trong tai $TargetDir`:"
    $stillMissing | ForEach-Object { Write-Host "    - $_" -ForegroundColor Red }
    Exit-Setup 3
}
Write-Enough "Xac minh du $($requiredProjectPaths.Count)/$($requiredProjectPaths.Count) thanh phan du an tai $TargetDir"

# ==============================================================================
# BUOC 3: KHOI PHUC PYTHON 3.13 + THU VIEN BOXCHAT + PATH + SUA pyvenv.cfg
# ==============================================================================
Write-Step 55 "[3/7] Kiem tra Python 3.13, thu vien Boxchat, PATH va pyvenv.cfg"

$PyTarget  = Join-Path $env:LOCALAPPDATA 'Programs\Python\Python313'
$PyExe     = Join-Path $PyTarget 'python.exe'
$PyScripts = Join-Path $PyTarget 'Scripts'

function Test-Python313Packages([string]$PythonExePath) {
    if (-not (Test-Path -LiteralPath $PythonExePath)) {
        return [pscustomobject]@{ Exists = $false; Ok = $false; Version = '' }
    }
    $vRes = Invoke-QuietNative $PythonExePath @('--version')
    if ($vRes.ExitCode -ne 0 -or ($vRes.Output -notmatch '3\.13')) {
        return [pscustomobject]@{ Exists = $true; Ok = $false; Version = $vRes.Output }
    }
    $pRes = Invoke-QuietNative $PythonExePath @('-W', 'ignore', '-c', "import fastapi, uvicorn, qdrant_client, fitz; print('OK')")
    return [pscustomobject]@{
        Exists  = $true
        Ok      = ($pRes.ExitCode -eq 0 -and ($pRes.Output -match '\bOK\b'))
        Version = $vRes.Output
    }
}

$pyState = Test-Python313Packages $PyExe
$pyVer   = $pyState.Version
if ($pyState.Exists -and -not $pyState.Ok) {
    Write-WarnMsg "Co Python ($pyVer) tai $PyTarget nhung thieu thu vien boxchat (fastapi/uvicorn/qdrant/pymupdf) -> Can chep bo sung tu $SrcPython."
}

if ($pyState.Ok) {
    Write-Enough "Python 3.13 ($pyVer) + thu vien boxchat da du tai $PyTarget"
} else {
    if (-not (Test-Path (Join-Path $SrcPython 'python.exe'))) {
        Write-Fail "Khong tim thay Python 3.13 du thu vien tai $PyTarget va cung khong co nguon $SrcPython."
        Exit-Setup 4
    }
    Ensure-DefenderExclusion @($SrcPython, $PyTarget)
    Stop-TargetProcesses $PyTarget
    Run-Robocopy $SrcPython $PyTarget @('/XD', '__pycache__') "Chep Python 3.13"
    $pyState = Test-Python313Packages $PyExe
    $pyVer   = $pyState.Version
    if (-not $pyState.Ok) {
        Write-Fail "Khoi phuc Python 3.13 + thu vien that bai ($pyVer)."
        Exit-Setup 4
    }
    Write-Done "Da chep Python 3.13 ($pyVer) + du thu vien vao $PyTarget"
}

# Them vao User PATH khong cat chuoi (khong dung setx)
$userPathRaw = [Environment]::GetEnvironmentVariable('Path', 'User')
$userParts = @()
if ($userPathRaw) {
    $userParts = $userPathRaw -split ';' | ForEach-Object { $_.Trim() } | Where-Object { $_ }
}
$needPathUpdate = $false
foreach ($pItem in @($PyTarget, $PyScripts)) {
    if (-not ($userParts | Where-Object { $_.TrimEnd('\') -ieq $pItem.TrimEnd('\') })) {
        $userParts = @($pItem) + $userParts
        $needPathUpdate = $true
    }
}
if ($needPathUpdate) {
    [Environment]::SetEnvironmentVariable('Path', ($userParts -join ';'), 'User')
    Refresh-SessionPath
    Write-Done "Da bo sung $PyTarget va Scripts vao PATH cua Windows"
} else {
    Refresh-SessionPath
    Write-Enough "PATH cua Windows da co $PyTarget"
}

# Kiem tra & sua pyvenv.cfg trong ocr-service (va cac venv khac neu co)
$pyVerNum = ($pyVer -replace '^Python\s+', '').Trim()
foreach ($svcName in @('ocr-service', 'ocr-nang-cao', 'boxchat', 'fingerprint')) {
    $venvDir = Join-Path $TargetDir "$svcName\venv"
    $cfgPath = Join-Path $venvDir 'pyvenv.cfg'
    if (-not (Test-Path $cfgPath)) { continue }
    $lines = Get-Content -LiteralPath $cfgPath -Encoding UTF8
    $homeLine = $lines | Where-Object { $_ -match '^home\s*=' } | Select-Object -First 1
    $cmdLine  = $lines | Where-Object { $_ -match '^command\s*=' } | Select-Object -First 1
    $oldHome  = if ($homeLine) { ($homeLine -replace '^home\s*=\s*', '').Trim() } else { '' }
    $expectedCmd = "$PyExe -m venv $venvDir"
    $oldCmd   = if ($cmdLine) { ($cmdLine -replace '^command\s*=\s*', '').Trim() } else { '' }
    if (($oldHome.TrimEnd('\') -ine $PyTarget.TrimEnd('\')) -or ($oldCmd -ine $expectedCmd)) {
        $newLines = foreach ($ln in $lines) {
            if ($ln -match '^home\s*=') { "home = $PyTarget" }
            elseif ($ln -match '^executable\s*=') { "executable = $PyExe" }
            elseif ($ln -match '^version\s*=' -and $pyVerNum) { "version = $pyVerNum" }
            elseif ($ln -match '^command\s*=') { "command = $expectedCmd" }
            else { $ln }
        }
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllLines($cfgPath, [string[]]$newLines, $utf8NoBom)
        Write-Done "Da cap nhat $svcName\venv\pyvenv.cfg -> $PyTarget (thay cho duong dan cu '$oldHome')"
    } else {
        Write-Enough "$svcName\venv\pyvenv.cfg da tro dung $PyTarget"
    }
}

$ocrVenvPy = Join-Path $TargetDir 'ocr-service\venv\Scripts\python.exe'
$ocrRes    = Invoke-QuietNative $ocrVenvPy @('-W', 'ignore', '-c', 'import sys; print(sys.prefix)')
$ocrCheck  = if ($ocrRes.ExitCode -eq 0) { $ocrRes.Output } else { '' }
if ($ocrRes.ExitCode -ne 0 -or [string]::IsNullOrWhiteSpace($ocrCheck)) {
    Write-Fail "Khong chay duoc $ocrVenvPy sau khi sua pyvenv.cfg."
    Exit-Setup 4
}
Write-Enough "Xac minh ocr-service venv chay tot ($ocrCheck)"

# ==============================================================================
# BUOC 4: KHOI PHUC OLLAMA MODELS (%USERPROFILE%\.ollama\models) + MODEL RERANKER
# ==============================================================================
Write-Step 70 "[4/7] Kiem tra & khoi phuc Model AI Ollama & Reranker"

$OllamaTarget = Join-Path $env:USERPROFILE '.ollama\models'
$manifestDir  = Join-Path $OllamaTarget 'manifests'
$blobsDir     = Join-Path $OllamaTarget 'blobs'
$hasManifests = (Test-Path $manifestDir) -and (Test-Path $blobsDir) -and ((Get-ChildItem -Path $manifestDir -Recurse -File -ErrorAction SilentlyContinue | Measure-Object).Count -gt 0) -and ((Get-ChildItem -Path $blobsDir -File -ErrorAction SilentlyContinue | Measure-Object).Count -gt 0)

if ($hasManifests) {
    Write-Enough "Model Ollama da co san tai $OllamaTarget"
} else {
    if (-not (Test-Path (Join-Path $SrcOllama 'manifests'))) {
        Write-Fail "Khong tim thay model Ollama tai $OllamaTarget va khong co nguon $SrcOllama."
        Exit-Setup 5
    }
    Run-Robocopy $SrcOllama $OllamaTarget @() "Chep Model Ollama"
    $hasManifests = (Test-Path $manifestDir) -and (Test-Path $blobsDir) -and ((Get-ChildItem -Path $manifestDir -Recurse -File -ErrorAction SilentlyContinue | Measure-Object).Count -gt 0)
    if (-not $hasManifests) {
        Write-Fail "Chep model Ollama xong nhung khong thay file trong $manifestDir."
        Exit-Setup 5
    }
    Write-Done "Da khoi phuc model Ollama vao $OllamaTarget"
}

# Reranker nam o thu muc models CANH du an (reranker-service\server.py mac dinh doc ..\models\bge-reranker-v2-m3-int8).
# switch-ip.ps1 (buoc 6) tu bat AI_RERANKER_ENABLED=1, s.bat tu chay dich vu. Day la tinh nang tuy chon: thieu hoac chep loi thi chi canh bao, khong dung cai dat.
$RerankerTarget = Join-Path (Split-Path -Parent $TargetDir) $RerankerRel
$rerankerFiles  = @('model.onnx', 'tokenizer.json')

function Test-RerankerFiles([string]$Dir) {
    foreach ($f in $rerankerFiles) {
        if (-not (Test-Path -LiteralPath (Join-Path $Dir $f))) { return $false }
    }
    return $true
}

$rerankerOk = $false
if (-not (Test-RerankerFiles $SrcReranker)) {
    $rerankerOk = Test-RerankerFiles $RerankerTarget
    if ($rerankerOk) {
        Write-Enough "Model reranker da co san tai $RerankerTarget"
    } else {
        Write-WarnMsg "Goi Migrate khong co model reranker ($RerankerRel) -> Bo qua (chat AI van chay binh thuong)."
    }
} elseif ($SrcReranker.TrimEnd('\') -ieq $RerankerTarget.TrimEnd('\')) {
    $rerankerOk = $true
    Write-Enough "Model reranker da nam dung cho tai $RerankerTarget"
} else {
    try {
        $rrSrcFiles = @(Get-ChildItem -LiteralPath $SrcReranker -File -Force)
        $rrNeed = [double]($rrSrcFiles | Measure-Object -Property Length -Sum).Sum
        $rrFree = Get-DriveFreeBytes $RerankerTarget
        if (-not (Test-RerankerFiles $RerankerTarget) -and $rrFree -ge 0 -and $rrFree -lt ($rrNeed + 200MB)) {
            throw "o dia dich chi con $(Format-Bytes $rrFree), can $(Format-Bytes $rrNeed)"
        }
        Run-Robocopy $SrcReranker $RerankerTarget @() "Chep Model Reranker"
        # Doi chieu dung luong tung file de khong nhan nham ban chep do dang
        $rrBad = @($rrSrcFiles | Where-Object {
            $df = Join-Path $RerankerTarget $_.Name
            -not (Test-Path -LiteralPath $df) -or (Get-Item -LiteralPath $df -Force).Length -ne $_.Length
        })
        if ($rrBad.Count -gt 0) { throw "file thieu hoac sai dung luong: $(($rrBad | ForEach-Object { $_.Name }) -join ', ')" }
        $rerankerOk = $true
        Write-Enough "Model reranker da du tai $RerankerTarget"
    } catch {
        Write-WarnMsg "Chua chep duoc model reranker: $($_.Exception.Message)"
        Write-WarnMsg "Cai dat van tiep tuc. Chep tay sau: '$SrcReranker' -> '$RerankerTarget'"
    }
}

if ($rerankerOk) {
    $rrLib = Invoke-QuietNative $PyExe @('-W', 'ignore', '-c', "import numpy, onnxruntime, tokenizers; print('OK')")
    if ($rrLib.ExitCode -ne 0) {
        $rerankerOk = $false
        Write-WarnMsg "Python tai $PyTarget thieu thu vien onnxruntime/tokenizers -> Reranker chua chay duoc. Chep de '$SrcPython' len '$PyTarget' de bo sung."
    }
}

# ==============================================================================
# BUOC 5: SQL SERVER (MIXED MODE, TCP 1433) + KIEM TRA / RESTORE QK7_ThuVienSo.bak
# ==============================================================================
Write-Step 82 "[5/7] Kiem tra SQL Server, Database QK7_ThuVienSo & backend\.env"

$BackendEnvPath = Join-Path $TargetDir 'backend\.env'
$envMap = Read-DotEnv $BackendEnvPath
$dbServer   = if ($envMap['DB_SERVER']) { $envMap['DB_SERVER'] } else { 'localhost' }
$dbPort     = if ($envMap['DB_PORT']) { $envMap['DB_PORT'] } else { '1433' }
$dbName     = if ($envMap['DB_DATABASE']) { $envMap['DB_DATABASE'] } else { 'QK7_ThuVienSo' }
$dbUser     = if ($envMap['DB_USER']) { $envMap['DB_USER'] } else { 'sa' }
$dbPassword = $envMap['DB_PASSWORD']

# Cau hinh Mixed Mode + TCP Port 1433 qua Registry cho instance hien tai
$instKeyName = if ($sqlSvc.Name -eq 'MSSQL$SQLEXPRESS') { 'SQLEXPRESS' } else { 'MSSQLSERVER' }
$instRegId = (Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Microsoft SQL Server\Instance Names\SQL' -ErrorAction SilentlyContinue).$instKeyName
$sqlRestartNeeded = $false
if ($instRegId) {
    $mssqlReg = "HKLM:\SOFTWARE\Microsoft\Microsoft SQL Server\$instRegId\MSSQLServer"
    $tcpReg   = "$mssqlReg\SuperSocketNetLib\Tcp"
    $ipAllReg = "$tcpReg\IPAll"

    if (Test-Path $mssqlReg) {
        $lm = (Get-ItemProperty -Path $mssqlReg -Name LoginMode -ErrorAction SilentlyContinue).LoginMode
        if ($lm -ne 2) {
            if ($IsAdmin) {
                Set-ItemProperty -Path $mssqlReg -Name LoginMode -Value 2
                $sqlRestartNeeded = $true
                Write-Info "Da bat SQL Mixed Mode Authentication (LoginMode=2)."
            } else {
                Write-WarnMsg "SQL Server chua bat Mixed Mode (LoginMode=$lm) va thieu quyen Admin de sua Registry."
            }
        }
    }
    if (Test-Path $tcpReg) {
        $tcpEn = (Get-ItemProperty -Path $tcpReg -Name Enabled -ErrorAction SilentlyContinue).Enabled
        if ($tcpEn -ne 1) {
            if ($IsAdmin) {
                Set-ItemProperty -Path $tcpReg -Name Enabled -Value 1
                $sqlRestartNeeded = $true
                Write-Info "Da bat giao thuc TCP/IP cho SQL Server."
            } else {
                Write-WarnMsg "SQL Server chua bat TCP/IP va thieu quyen Admin de sua Registry."
            }
        }
    }
    if (Test-Path $ipAllReg) {
        $curPort = (Get-ItemProperty -Path $ipAllReg -Name TcpPort -ErrorAction SilentlyContinue).TcpPort
        $curDyn  = (Get-ItemProperty -Path $ipAllReg -Name TcpDynamicPorts -ErrorAction SilentlyContinue).TcpDynamicPorts
        if ($curPort -ne $dbPort -or -not [string]::IsNullOrEmpty($curDyn)) {
            if ($IsAdmin) {
                Set-ItemProperty -Path $ipAllReg -Name TcpDynamicPorts -Value ''
                Set-ItemProperty -Path $ipAllReg -Name TcpPort -Value $dbPort
                $sqlRestartNeeded = $true
                Write-Info "Da dat cong co dinh TCP Port = $dbPort cho SQL Server."
            } else {
                Write-WarnMsg "SQL Server TCP Port hien la '$curPort' (can $dbPort) nhung thieu quyen Admin de sua Registry."
            }
        }
    }
}
if ($sqlRestartNeeded -and $IsAdmin) {
    Write-Info "Dang khoi dong lai dich vu $($sqlSvc.Name) de ap dung Mixed Mode / TCP $dbPort..."
    Restart-Service -Name $sqlSvc.Name -Force
    $sqlSvc.WaitForStatus('Running', (New-TimeSpan -Seconds 30))
    Write-Done "Da khoi dong lai $($sqlSvc.Name)"
} else {
    Write-Enough "SQL Server da bat san Mixed Mode va TCP Port $dbPort"
}

# Lay duong dan DATA / LOG / BACKUP mac dinh cua SQL Server (bao dam 100% co quyen doc/ghi)
$dbExists    = [int](Invoke-SqlScalar $WinAuthMasterConn "SELECT COUNT(*) FROM sys.databases WHERE name = N'$dbName'")
$dataDir     = [string](Invoke-SqlScalar $WinAuthMasterConn "SELECT CAST(SERVERPROPERTY('InstanceDefaultDataPath') AS NVARCHAR(512))")
$logDir      = [string](Invoke-SqlScalar $WinAuthMasterConn "SELECT CAST(SERVERPROPERTY('InstanceDefaultLogPath') AS NVARCHAR(512))")
$sqlBakDir   = [string](Invoke-SqlScalar $WinAuthMasterConn "SELECT CAST(SERVERPROPERTY('InstanceDefaultBackupPath') AS NVARCHAR(512))")
$bakDirWritable = $false
if (-not [string]::IsNullOrWhiteSpace($sqlBakDir) -and (Test-Path $sqlBakDir)) {
    $probeFile = Join-Path $sqlBakDir ("qk7_probe_" + [guid]::NewGuid().ToString('N').Substring(0, 6) + ".tmp")
    try {
        [System.IO.File]::WriteAllText($probeFile, 'ok')
        Remove-Item -LiteralPath $probeFile -Force -ErrorAction SilentlyContinue
        $bakDirWritable = $true
    } catch {}
}
if (-not $bakDirWritable) {
    $sqlBakDir = 'C:\Temp'
    if (-not (Test-Path $sqlBakDir)) { New-Item -ItemType Directory -Path $sqlBakDir -Force | Out-Null }
}
$mdfDest = Join-Path $dataDir "$dbName.mdf"
$ldfDest = Join-Path $logDir "${dbName}_log.ldf"

$restoreMode = 'NONE' # FRESH | OVERWRITE | DROP_AND_RESTORE | KEEP
if ($dbExists -eq 0) {
    Write-Info "Chua co Database [$dbName] tren SQL Server may moi -> Tu dong Restore tu $SrcBak..."
    $restoreMode = 'FRESH'
} else {
    $curTblCount = 0
    try {
        $curTblCount = [int](Invoke-SqlScalar "Server=$SqlInstanceServer;Database=$dbName;Integrated Security=True;TrustServerCertificate=True;" "SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES")
    } catch {}
    Write-WarnMsg "Phat hien Database [$dbName] DA TON TAI tren SQL Server may moi (hien co $curTblCount bang)."

    $dbChoice = ''
    if ($AutoMode) {
        $dbChoice = switch ($AutoDbMode) {
            'KEEP' { '3' }
            'DROP' { '2' }
            default { '1' }
        }
        Write-Info "[AUTO] Chon che do xu ly Database [$dbName]: $AutoDbMode (phuong an [$dbChoice])"
    } else {
        Write-Host "    [1] Cai DE  : Backup phong ho DB cu roi Restore DE (WITH REPLACE) tu ban backup .bak" -ForegroundColor White
        Write-Host "    [2] Xoa sach: XOA HAN DB cu (DROP DATABASE) roi Restore moi lai tu file backup .bak" -ForegroundColor White
        Write-Host "    [3] Giu cu  : Dung Database [$dbName] hien tai tren may moi (bo qua buoc restore)" -ForegroundColor White

        while ($dbChoice -notin @('1', '2', '3')) {
            $dbChoice = (Read-Host "  Ban chon phuong an nao? (nhap 1, 2 hoac 3)").Trim()
            if ($dbChoice -notin @('1', '2', '3')) {
                Write-Fail "Vui long nhap chinh xac 1, 2 hoac 3."
            }
        }
    }

    if ($dbChoice -eq '1') {
        $oldBak = Join-Path $sqlBakDir ("${dbName}_OLD_" + (Get-Date -Format 'yyyyMMdd_HHmmss') + ".bak")
        Write-Info "Dang backup phong ho DB cu ra: $oldBak ..."
        try {
            Invoke-SqlNonQuery $WinAuthMasterConn "BACKUP DATABASE [$dbName] TO DISK = N'$oldBak' WITH INIT, STATS = 10" -ShowProgress
            Write-Done "Da backup phong ho DB cu."
        } catch {
            Write-WarnMsg "Khong the backup DB cu ($($_.Exception.Message)) -> Tiep tuc restore de..."
        }
        $restoreMode = 'OVERWRITE'
    } elseif ($dbChoice -eq '2') {
        $askSafety = if ($AutoMode) { 'Y' } else { Read-Host "  Truoc khi XOA HAN [$dbName], ban co muon backup phong ho 1 ban khong? (Y/n)" }
        if ($askSafety -notmatch '^(n|no)$') {
            $oldBak = Join-Path $sqlBakDir ("${dbName}_BEFORE_DROP_" + (Get-Date -Format 'yyyyMMdd_HHmmss') + ".bak")
            Write-Info "Dang backup phong ho truoc khi xoa ra: $oldBak ..."
            try {
                Invoke-SqlNonQuery $WinAuthMasterConn "BACKUP DATABASE [$dbName] TO DISK = N'$oldBak' WITH INIT, STATS = 10" -ShowProgress
                Write-Done "Da backup phong ho xong."
            } catch {
                Write-WarnMsg "Khong the backup DB cu ($($_.Exception.Message)) -> Tiep tuc xoa DB cu..."
            }
        }
        $restoreMode = 'DROP_AND_RESTORE'
    } else {
        Write-Enough "Giu nguyen va dung Database [$dbName] hien tai tren may moi"
        $restoreMode = 'KEEP'
    }
}

if ($restoreMode -in @('FRESH', 'OVERWRITE', 'DROP_AND_RESTORE')) {
    if (-not (Test-Path $SrcBak)) {
        Write-Fail "Khong tim thay file backup: $SrcBak"
        Exit-Setup 6
    }
    $localBak = Join-Path $sqlBakDir "$dbName.bak"
    Write-Info "Dang copy file backup sang thu muc SQL Server: $localBak ..."
    Copy-Item -LiteralPath $SrcBak -Destination $localBak -Force

    $logicalData = 'QK7_ThuVienSo'
    $logicalLog  = 'QK7_ThuVienSo_log'
    try {
        $flConn = New-Object System.Data.SqlClient.SqlConnection($WinAuthMasterConn)
        $flConn.Open()
        $flCmd = $flConn.CreateCommand()
        $flCmd.CommandText = "RESTORE FILELISTONLY FROM DISK = N'$localBak'"
        $flDa = New-Object System.Data.SqlClient.SqlDataAdapter($flCmd)
        $flDt = New-Object System.Data.DataTable
        [void]$flDa.Fill($flDt)
        foreach ($row in $flDt.Rows) {
            if ($row['Type'] -eq 'D' -and $row['LogicalName']) { $logicalData = [string]$row['LogicalName'] }
            elseif ($row['Type'] -eq 'L' -and $row['LogicalName']) { $logicalLog = [string]$row['LogicalName'] }
        }
        $flConn.Dispose()
    } catch {}

    if ($restoreMode -eq 'DROP_AND_RESTORE') {
        Write-Info "Dang ngat ket noi va XOA HAN Database cu [$dbName]..."
        $dropSql = @"
IF EXISTS (SELECT 1 FROM sys.databases WHERE name = N'$dbName')
BEGIN
    IF (SELECT state_desc FROM sys.databases WHERE name = N'$dbName') = N'ONLINE'
        ALTER DATABASE [$dbName] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
    DROP DATABASE [$dbName];
END
"@
        Invoke-SqlNonQuery $WinAuthMasterConn $dropSql
        Write-Done "Da xoa sach Database cu [$dbName]. Bat dau Restore moi tu file .bak..."
        $restoreSql = @"
RESTORE DATABASE [$dbName]
FROM DISK = N'$localBak'
WITH MOVE N'$logicalData' TO N'$mdfDest',
     MOVE N'$logicalLog' TO N'$ldfDest',
     STATS = 5;
"@
        Invoke-SqlNonQuery $WinAuthMasterConn $restoreSql -ShowProgress
    } else {
        Write-Info "Dang Restore [$dbName] tu $localBak ..."
        $restoreSql = @"
IF EXISTS (SELECT 1 FROM sys.databases WHERE name = N'$dbName')
BEGIN
    IF (SELECT state_desc FROM sys.databases WHERE name = N'$dbName') = N'ONLINE'
        ALTER DATABASE [$dbName] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
END
RESTORE DATABASE [$dbName]
FROM DISK = N'$localBak'
WITH MOVE N'$logicalData' TO N'$mdfDest',
     MOVE N'$logicalLog' TO N'$ldfDest',
     REPLACE,
     STATS = 5;
ALTER DATABASE [$dbName] SET MULTI_USER;
"@
        Invoke-SqlNonQuery $WinAuthMasterConn $restoreSql -ShowProgress
    }
    Write-Done "Restore Database [$dbName] thanh cong!"
}

# Kiem tra ket noi theo dung backend\.env (DB_SERVER, DB_PORT, DB_USER, DB_PASSWORD)
if ($dbServer -eq 'host.docker.internal') {
    Write-Info "Phat hien DB_SERVER=host.docker.internal trong backend\.env -> Cap nhat thanh localhost cho chay truc tiep."
    Set-DotEnvValue $BackendEnvPath 'DB_SERVER' 'localhost'
    $dbServer = 'localhost'
}

function Test-BackendSqlConn([string]$Srv, [string]$Port, [string]$Db, [string]$Usr, [string]$Pwd) {
    $cs = "Server=$Srv,$Port;Database=$Db;User Id=$Usr;Password=$Pwd;Encrypt=False;TrustServerCertificate=True;Connection Timeout=5;"
    try {
        $cnt = [int](Invoke-SqlScalar $cs "SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES")
        return $cnt
    } catch {
        return -1
    }
}

$tblCount = Test-BackendSqlConn $dbServer $dbPort $dbName $dbUser $dbPassword
if ($tblCount -lt 0 -and $dbUser -ieq 'sa' -and $dbPassword) {
    Write-WarnMsg "Ket noi SQL bang tai khoan '$dbUser' theo backend\.env that bai (co the may moi chua bat 'sa' hoac khac mat khau)."
    $syncSa = if ($AutoMode) { 'Y' } else { Read-Host "  Ban co muon kich hoat 'sa' va dong bo mat khau 'sa' tren SQL Server theo backend\.env khong? (Y/n)" }
    if ($syncSa -notmatch '^(n|no)$') {
        $escapedPwd = $dbPassword.Replace("'", "''")
        Invoke-SqlNonQuery $WinAuthMasterConn "ALTER LOGIN [sa] ENABLE; ALTER LOGIN [sa] WITH PASSWORD = N'$escapedPwd';"
        $tblCount = Test-BackendSqlConn $dbServer $dbPort $dbName $dbUser $dbPassword
    }
}
if ($tblCount -lt 0) {
    Write-Fail "Backend van chua ket noi duoc SQL Server ($dbServer`:$dbPort / DB=$dbName / User=$dbUser). Hay kiem tra lai backend\.env."
    Exit-Setup 6
}
Write-Enough "Xac minh ket noi SQL Server theo backend\.env thanh cong ($tblCount bang trong [$dbName])"

# ==============================================================================
# BUOC 6: DONG BO IP LAN (SERVER_IP, DNS, SSL, HOSTS, VAN TAY) VA MO FIREWALL
# ==============================================================================
Write-Step 92 "[6/7] Dong bo IP LAN, SERVER_IP (.env), DNS, SSL va Firewall"

$lanIp = Get-PrimaryLanIP
Write-Info "IP LAN hien tai cua may chu: $lanIp"

$RootEnvPath = Join-Path $TargetDir '.env'
if (-not (Test-Path $RootEnvPath)) {
    $rootEnvEx = Join-Path $TargetDir '.env.example'
    if (Test-Path $rootEnvEx) {
        Copy-Item -LiteralPath $rootEnvEx -Destination $RootEnvPath -Force
        Write-Info "Da tao .env goc tu .env.example."
    }
}

$rootEnvMap = Read-DotEnv $RootEnvPath
$backEnvMap = Read-DotEnv $BackendEnvPath
$rootIpOk   = ($rootEnvMap['SERVER_IP'] -eq $lanIp)
$backIpOk   = ($backEnvMap['SERVER_IP'] -eq $lanIp)
$domainName = if ($rootEnvMap['SERVER_DOMAIN']) { $rootEnvMap['SERVER_DOMAIN'] } else { 'trungtamdulieuso.tqsqk7.edu' }

$certPath = Join-Path $TargetDir 'backend\certs\cert.pem'
$keyPath  = Join-Path $TargetDir 'backend\certs\private-key.pem'
$certValidForIp = $false

if ((Test-Path $certPath) -and (Test-Path $keyPath)) {
    try {
        $x509 = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($certPath)
        $sanExt = $x509.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.17' } | Select-Object -First 1
        if ($sanExt) {
            $sanText = $sanExt.Format($true)
            if ($sanText -match [regex]::Escape($lanIp)) {
                $certValidForIp = $true
            }
        }
        $x509.Dispose()
    } catch {}
}

$hostsPath = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
$hostsOk = $false
if (Test-Path $hostsPath) {
    $hostsContent = Get-Content -LiteralPath $hostsPath -ErrorAction SilentlyContinue
    if ($hostsContent | Where-Object { $_ -match "^\s*$([regex]::Escape($lanIp))\s+$([regex]::Escape($domainName))\b" }) {
        $hostsOk = $true
    }
}

if ($rootIpOk -and $backIpOk -and $certValidForIp -and ($hostsOk -or -not $IsAdmin)) {
    Write-Enough "SERVER_IP ($lanIp) va chung chi SSL da dong bo khop IP LAN hien tai"
} else {
    Write-Info "Phat hien IP may moi ($lanIp) chua dong bo day du (.env=$rootIpOk, backend=$backIpOk, SSL=$certValidForIp, hosts=$hostsOk)."
    Write-WarnMsg "LUU Y: Neu Windows hien hop thoai 'Security Warning / Install Certificate', hay bam YES de tiep tuc!"
    $switchIpScript = Join-Path $TargetDir 'scripts\switch-ip.ps1'
    if (Test-Path $switchIpScript) {
        Write-Info "Dang chay scripts\switch-ip.ps1 -NewIP $lanIp de dong bo 7 tang (SERVER_IP, ADMIN_ALLOWED_IP, SSL, hosts, DNS, client.info)..."
        $oldEap6 = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $switchIpScript -NewIP $lanIp -Hostname $domainName
            $swCode = $LASTEXITCODE
        } finally {
            $ErrorActionPreference = $oldEap6
        }
        if ($swCode -ne 0) {
            Write-WarnMsg "switch-ip.ps1 tra ve ma $swCode -> Dang dong bo bo sung SERVER_IP va SSL..."
        }
    }

    # Bao dam SERVER_IP trong .env goc & backend\.env luon khop IP may moi cho dns-server.js
    if (Test-Path $RootEnvPath) {
        $curRootIp = (Read-DotEnv $RootEnvPath)['SERVER_IP']
        if ($curRootIp -ne $lanIp) { Set-DotEnvValue $RootEnvPath 'SERVER_IP' $lanIp }
    }
    if (Test-Path $BackendEnvPath) {
        $curBackIp = (Read-DotEnv $BackendEnvPath)['SERVER_IP']
        if ($curBackIp -ne $lanIp) { Set-DotEnvValue $BackendEnvPath 'SERVER_IP' $lanIp }
    }

    # Kiem tra lai cert.pem neu chua co/chua khop thi goi gen_cert.ps1
    $certRecheck = $false
    if ((Test-Path $certPath) -and (Test-Path $keyPath)) {
        try {
            $x509 = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($certPath)
            $sanExt = $x509.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.17' } | Select-Object -First 1
            if ($sanExt -and ($sanExt.Format($true) -match [regex]::Escape($lanIp))) { $certRecheck = $true }
            $x509.Dispose()
        } catch {}
    }
    if (-not $certRecheck) {
        $genCertScript = Join-Path $TargetDir 'scripts\gen_cert.ps1'
        $oldEapCert = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $genCertScript -Mode mkcert -Domain $lanIp -Hostname $domainName
            $gcCode = $LASTEXITCODE
        } finally {
            $ErrorActionPreference = $oldEapCert
        }
        if ($gcCode -ne 0) {
            Write-Fail "Cap chung chi SSL that bai."
            Exit-Setup 7
        }
    }
    Write-Done "Da dong bo SERVER_IP=$lanIp vao .env (cho DNS :53), SSL, hosts va cau hinh tram van tay"
}

# Dam bao rootCA.pem duoc tin cay trong LocalMachine\Root
$rootCaPem = Join-Path $TargetDir 'backend\certs\rootCA.pem'
if (Test-Path $rootCaPem) {
    $caObj = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($rootCaPem)
    $inStore = Get-ChildItem Cert:\LocalMachine\Root -ErrorAction SilentlyContinue | Where-Object { $_.Thumbprint -eq $caObj.Thumbprint } | Select-Object -First 1
    if ($inStore) {
        Write-Enough "Root CA da co trong Windows Trusted Root Store"
    } elseif ($IsAdmin) {
        Import-Certificate -FilePath $rootCaPem -CertStoreLocation Cert:\LocalMachine\Root | Out-Null
        Write-Done "Da nap Root CA vao Windows Trusted Root Store"
    } else {
        Write-WarnMsg "Chua co quyen Admin de nap Root CA vao LocalMachine\Root (hay chay scripts\doi-ip.bat bang Admin neu can)."
    }
    $caObj.Dispose()
}

# Mo Firewall 8000 (TCP), 443 (TCP), 80 (TCP), 53 (UDP + TCP cho DNS noi bo)
$fwSvc = Get-Service MpsSvc -ErrorAction SilentlyContinue
if ($fwSvc -and $fwSvc.Status -ne 'Running') {
    Write-WarnMsg "Dich vu Windows Firewall (MpsSvc) dang tat -> Bo qua tao rule Firewall."
} elseif (-not $IsAdmin) {
    Write-WarnMsg "Dang chay khong co quyen Administrator -> Tam bo qua tao rule Firewall va sua hosts he thong (chay scripts\doi-ip.bat bang Run as Administrator neu can mo LAN)."
} else {
    $fwSpecs = @(
        @{ Name = 'QK7 Backend 8000';        Port = '8000'; Proto = 'TCP' },
        @{ Name = 'QK7 HTTPS 443';           Port = '443';  Proto = 'TCP' },
        @{ Name = 'QK7 Bai giang 8443';      Port = '8443'; Proto = 'TCP' },
        @{ Name = 'QK7 HTTP Redirect 80';    Port = '80';   Proto = 'TCP' },
        @{ Name = 'QK7 Internal DNS 53 UDP'; Port = '53';   Proto = 'UDP' },
        @{ Name = 'QK7 Internal DNS 53 TCP'; Port = '53';   Proto = 'TCP' }
    )
    foreach ($fw in $fwSpecs) {
        $existing = Get-NetFirewallRule -DisplayName $fw.Name -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($existing) {
            if ($existing.Enabled -ne 'True') { Enable-NetFirewallRule -DisplayName $fw.Name | Out-Null }
            Write-Enough "Firewall da mo $($fw.Proto) cong $($fw.Port) ($($fw.Name))"
        } else {
            New-NetFirewallRule -DisplayName $fw.Name -Direction Inbound -LocalPort $fw.Port -Protocol $fw.Proto -Action Allow -Profile Any | Out-Null
            Write-Done "Da tao rule Firewall mo $($fw.Proto) cong $($fw.Port)"
        }
    }
}

# ==============================================================================
# BUOC 7: TONG KIEM TRA CUOI CUNG (100%) VA KHOI CHAY scripts\s.bat
# ==============================================================================
Write-Step 100 "[7/7] Tong kiem tra toan bo he thong truoc khi khoi chay"

$finalRootIp = if (Test-Path $RootEnvPath) { (Read-DotEnv $RootEnvPath)['SERVER_IP'] } else { '' }
$finalChecks = @(
    @{ Label = 'Node.js >= 22.13';                 Ok = [bool]($nodeVer -and $nodeVer -ge [version]'22.13.0') },
    @{ Label = 'Python 3.13 + thu vien + PATH';    Ok = [bool]($pyState -and $pyState.Ok) },
    @{ Label = 'OCR venv chay duoc';               Ok = [bool]($ocrCheck) },
    @{ Label = 'Backend, ca-portal & Frontend';    Ok = ((Test-Path (Join-Path $TargetDir 'backend\node_modules')) -and (Test-Path (Join-Path $TargetDir 'backend\src\ca-portal.js')) -and (Test-Path (Join-Path $TargetDir 'backend\public\index.html'))) },
    @{ Label = 'Cac file .env (goc/backend/ai)';   Ok = ((Test-Path $RootEnvPath) -and (Test-Path $BackendEnvPath) -and (Test-Path (Join-Path $TargetDir 'boxchat\.env'))) },
    @{ Label = "SERVER_IP (.env) khop IP ($lanIp)"; Ok = ($finalRootIp -eq $lanIp) },
    @{ Label = 'Ollama + Model AI';                Ok = ([bool]$ollamaExe -and $hasManifests) },
    @{ Label = "SQL [$dbName] ket noi OK";         Ok = ($tblCount -ge 0) },
    @{ Label = 'Chung chi SSL (cert.pem)';         Ok = ((Test-Path $certPath) -and (Test-Path $keyPath)) }
)

$allOk = $true
foreach ($chk in $finalChecks) {
    if ($chk.Ok) {
        Write-Host "  [DAT]   $($chk.Label)" -ForegroundColor Green
    } else {
        Write-Host "  [THIEU] $($chk.Label)" -ForegroundColor Red
        $allOk = $false
    }
}

if ($rerankerOk) {
    Write-Host "  [DAT]   Model reranker (AI_RERANKER_ENABLED=$((Read-DotEnv $BackendEnvPath)['AI_RERANKER_ENABLED']))" -ForegroundColor Green
} else {
    Write-WarnMsg "Model reranker (tuy chon) chua san sang - khong anh huong cac phan khac."
}

if (-not $allOk) {
    Write-Fail "He thong van con muc chua dat. Vui long xem danh sach [THIEU] phia tren."
    Exit-Setup 8
}

if ($NoLaunch) {
    Write-Header "TAT CA DA DU 100%! (Bo qua khoi chay theo --no-launch)"
} else {
    Write-Header "TAT CA DA DU 100%! DANG KHOI CHAY HE THONG (scripts\s.bat)..."
    $startBat = Join-Path $TargetDir 'scripts\s.bat'
    Start-Process -FilePath 'cmd.exe' -ArgumentList "/c `"$startBat`"" -WorkingDirectory $TargetDir
    Write-Host ""
    Write-Host "  Da mo cua so khoi dong QK7 DataHub!" -ForegroundColor Green
    Write-Host "  Truy cap Web: https://$domainName  (hoac https://$lanIp`:8000)" -ForegroundColor Cyan
}
Write-Host "  Nhat ky cai dat: $SetupLogPath" -ForegroundColor DarkGray
Write-Host ""
if (-not $AutoMode) {
    Read-Host "Bam Enter de dong trinh cai dat" | Out-Null
}
Exit-Setup 0
