@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
title QK7 DATAHUB - DONG BO DU AN VA DATABASE SANG O DI DONG

REM ==============================================================================
REM scripts\dongbocode.bat
REM
REM Muc tieu:
REM   Menu 3 lua chon dong bo toan dien tu may goc (D:\QK7_DataHub\qk7-datahub)
REM   sang goi di chuyen tren o di dong (F:\QK7_Migrate):
REM     [1] Copy TOAN BO 100% du an sang F:\QK7_Migrate (BAO GOM CA SKILL)
REM         + ocr-nang-cao\venv + Python313 + ollama_models + Backup SQL .bak moi nhat
REM         + model OCR + model reranker (lay tu thu muc models canh du an).
REM     [2] Copy TOAN BO du an sang F:\QK7_Migrate NHUNG KHONG LAY SKILL
REM         (xoa sach & loai tru .agents, .agent, .claude, .design-references,
REM          ANTIGRAVITY_MASTER_BRAIN.md, skills-lock.json, CLAUDE.md)
REM         + ocr-nang-cao\venv + Python313 + ollama_models + Backup SQL .bak moi nhat
REM         + model OCR + model reranker (lay tu thu muc models canh du an).
REM     [3] Exit (Thoat).
REM
REM   Hien thi thanh % tien trinh truc quan va BAO CAO CHI TIET cac file them moi,
REM   cap nhat sua doi, da xoa va trang thai Database QK7_ThuVienSo.bak.
REM ==============================================================================

set "QK7_SELF=%~f0"
set "QK7_ARG1=%~1"

REM --- Ban tu nang quyen: %1=__QK7_ELEV__ %2=lua chon %3=LOCALAPPDATA %4=USERPROFILE cua user goc
if /i "%~1"=="__QK7_ELEV__" (
    set "QK7_ARG1=%~2"
    set "QK7_SRC_LOCALAPPDATA=%~3"
    set "QK7_SRC_USERPROFILE=%~4"
    goto :RUN_SYNC
)

net session >nul 2>&1
if not errorlevel 1 goto :RUN_SYNC

echo [ADMIN] Dang xin quyen Administrator (bam YES tren hop thoai UAC)...
set "QK7_CH=0"
if "%~1"=="1" set "QK7_CH=1"
if "%~1"=="2" set "QK7_CH=2"
if "%~1"=="3" set "QK7_CH=3"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$q=[char]34; $a='/s /c '+$q+$q+$env:QK7_SELF+$q+' __QK7_ELEV__ '+$env:QK7_CH+' '+$q+$env:LOCALAPPDATA+$q+' '+$q+$env:USERPROFILE+$q+$q; try { Start-Process -FilePath 'cmd.exe' -ArgumentList $a -Verb RunAs -ErrorAction Stop; exit 0 } catch { Write-Host ('[CANH BAO] ' + $_.Exception.Message); exit 1 }"
if not errorlevel 1 exit /b 0

echo.
echo [CANH BAO] Khong nhan duoc quyen Administrator (UAC bi tu choi hoac loi).
echo            Van tiep tuc dong bo o che do thuong: robocopy va Backup SQL van chay,
echo            chi bo qua buoc them ngoai le Windows Defender (chep co the cham hon).
echo.
pause

:RUN_SYNC
powershell -NoProfile -ExecutionPolicy Bypass -Command "$raw = (Get-Content -LiteralPath $env:QK7_SELF -Encoding UTF8) -join [Environment]::NewLine; $parts = $raw -split ('#__PS_' + 'START__'); if ($parts.Length -lt 2) { Write-Error 'Khong doc duoc khoi PowerShell nhung trong file .bat'; exit 99 }; & ([ScriptBlock]::Create($parts[1])) $env:QK7_SELF $env:QK7_ARG1; exit $LASTEXITCODE"
set "PS_ERR=%errorlevel%"
if not "%PS_ERR%"=="0" (
    echo.
    echo [LOI] Qua trinh dong bo dung voi ma loi: %PS_ERR%
    pause
)
exit /b %PS_ERR%
#__PS_START__
param(
    [string]$BatPath,
    [string]$ArgChoice
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

# Tat QuickEdit Mode de bam chuot vao man hinh den khong lam treo tien trinh
try {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Qk7SyncConsole {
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
            mode &= ~0x0040u;
            mode |= 0x0080u;
            SetConsoleMode(h, mode);
        }
    }
}
"@ -ErrorAction SilentlyContinue
    [Qk7SyncConsole]::DisableQuickEdit()
} catch {}

function Write-Header([string]$Text) {
    Write-Host ""
    Write-Host "==============================================================================" -ForegroundColor Cyan
    Write-Host "  $Text" -ForegroundColor White
    Write-Host "==============================================================================" -ForegroundColor Cyan
}

function Write-Step([int]$OverallPct, [string]$Title) {
    $filled = [math]::Floor($OverallPct / 5)
    $empty  = 20 - $filled
    $bar    = ('#' * $filled) + ('-' * $empty)
    try { $Host.UI.RawUI.WindowTitle = "QK7 Dong Bo [$OverallPct%] - $Title" } catch {}
    Write-Host ""
    Write-Host "------------------------------------------------------------------------------" -ForegroundColor DarkCyan
    Write-Host ("  TIEN TRINH TONG: [{0}] {1,3}%  |  {2}" -f $bar, $OverallPct, $Title) -ForegroundColor Yellow
    Write-Host "------------------------------------------------------------------------------" -ForegroundColor DarkCyan
}

function Write-Info([string]$Msg)    { Write-Host "  [INFO]     $Msg" -ForegroundColor Cyan }
function Write-Done([string]$Msg)    { Write-Host "  [XONG]     $Msg" -ForegroundColor Green }
function Write-Enough([string]$Msg)  { Write-Host "  [DU ROI]   $Msg" -ForegroundColor Green }
function Write-WarnMsg([string]$Msg) { Write-Host "  [CANH BAO] $Msg" -ForegroundColor DarkYellow }
function Write-Fail([string]$Msg)    { Write-Host "  [LOI]      $Msg" -ForegroundColor Red }

function Format-CliPath([string]$PathStr) {
    if ($PathStr -match '^[A-Za-z]:\\?$') {
        return '"' + $PathStr.Substring(0, 2) + '\\"'
    }
    return '"' + $PathStr.TrimEnd('\') + '"'
}

function Format-Bytes([double]$Bytes) {
    if ($Bytes -ge 1GB) { return ('{0:N2} GB' -f ($Bytes / 1GB)) }
    if ($Bytes -ge 1MB) { return ('{0:N2} MB' -f ($Bytes / 1MB)) }
    if ($Bytes -ge 1KB) { return ('{0:N1} KB' -f ($Bytes / 1KB)) }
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
        if ($w -gt 55) { $width = $w }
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

function Resolve-RealFolder([string]$FolderPath) {
    if (-not (Test-Path -LiteralPath $FolderPath)) { return $null }
    try {
        $item = Get-Item -LiteralPath $FolderPath -Force -ErrorAction Stop
        if ($item.LinkType -and $item.Target) {
            $tgt = if ($item.Target -is [array]) { $item.Target[0] } else { [string]$item.Target }
            if ($tgt -and (Test-Path -LiteralPath $tgt)) { return $tgt }
        }
        return $item.FullName
    } catch {
        return $null
    }
}

function Remove-TargetSafe([string]$TargetPath) {
    if ([string]::IsNullOrWhiteSpace($TargetPath)) { return $false }
    $TargetPath = $TargetPath.TrimEnd('\')
    if (-not (Test-Path -LiteralPath $TargetPath)) { return $false }

    $item = Get-Item -LiteralPath $TargetPath -Force -ErrorAction SilentlyContinue
    if (-not $item) { return $false }

    if (-not $item.PSIsContainer) {
        try {
            & attrib.exe -r -h -s "$TargetPath" 2>$null | Out-Null
            Remove-Item -LiteralPath $TargetPath -Force -ErrorAction Stop
        } catch {
            & cmd.exe /c "del /f /q `"$TargetPath`" >nul 2>&1"
        }
        return (-not (Test-Path -LiteralPath $TargetPath))
    }

    if ($item.LinkType) {
        & cmd.exe /c "rd `"$TargetPath`" >nul 2>&1"
        return (-not (Test-Path -LiteralPath $TargetPath))
    }

    # Dung robocopy /MIR voi thu muc rong de xoa nhanh ca duong dan >260 ky tu va hang chuc nghin file skill
    $emptyTmp = Join-Path $env:TEMP ("qk7_empty_" + [guid]::NewGuid().ToString('N').Substring(0, 8))
    try {
        New-Item -ItemType Directory -Path $emptyTmp -Force | Out-Null
        $arg = "`"$emptyTmp`" `"$TargetPath`" /MIR /XJ /MT:8 /NFL /NDL /NJH /NJS /NC /NS /NP /R:1 /W:1"
        Start-Process -FilePath 'robocopy.exe' -ArgumentList $arg -WindowStyle Hidden -Wait | Out-Null
        & cmd.exe /c "rd /s /q `"$TargetPath`" >nul 2>&1"
    } finally {
        if (Test-Path -LiteralPath $emptyTmp) {
            Remove-Item -LiteralPath $emptyTmp -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    return (-not (Test-Path -LiteralPath $TargetPath))
}

function Get-RelativeDisplay([string]$FullPath, [string]$BaseSrc, [string]$BaseDst) {
    $p = $FullPath.Trim()
    $s = $BaseSrc.TrimEnd('\') + '\'
    $d = $BaseDst.TrimEnd('\') + '\'
    if ($p.StartsWith($s, [System.StringComparison]::OrdinalIgnoreCase)) {
        return $p.Substring($s.Length)
    }
    if ($p.StartsWith($d, [System.StringComparison]::OrdinalIgnoreCase)) {
        return $p.Substring($d.Length)
    }
    return $p
}

function Print-ClassifiedFileList([string]$HeaderTitle, [string[]]$RelPaths, [ConsoleColor]$Color, [int]$MaxShow = 18) {
    if (-not $RelPaths -or $RelPaths.Count -eq 0) { return }

    $gitCount   = 0
    $nmCount    = 0
    $venvCount  = 0
    $skillCount = 0
    $focusList  = New-Object System.Collections.Generic.List[string]

    foreach ($rp in $RelPaths) {
        if ($rp -match '^\.git(\\|$)') { $gitCount++; continue }
        if ($rp -match '(^|\\)node_modules\\') { $nmCount++; continue }
        if ($rp -match '(^|\\)(venv|Lib\\site-packages|blobs)\\') { $venvCount++; continue }
        if ($rp -match '^(\.agents|\.agent|\.claude|\.design-references)(\\|$)') { $skillCount++; continue }
        $focusList.Add($rp)
    }

    Write-Host ("    {0} ({1:N0} file):" -f $HeaderTitle, $RelPaths.Count) -ForegroundColor $Color
    $shown = 0
    foreach ($f in $focusList) {
        if ($shown -ge $MaxShow) { break }
        Write-Host "      $f" -ForegroundColor Gray
        $shown++
    }
    if ($focusList.Count -gt $MaxShow) {
        Write-Host ("      ... va {0:N0} file ma nguon/tai lieu khac" -f ($focusList.Count - $MaxShow)) -ForegroundColor DarkGray
    }
    $collapsedNotes = @()
    if ($skillCount -gt 0) { $collapsedNotes += ("{0:N0} file trong thu muc skill" -f $skillCount) }
    if ($nmCount -gt 0)    { $collapsedNotes += ("{0:N0} file trong node_modules" -f $nmCount) }
    if ($venvCount -gt 0)  { $collapsedNotes += ("{0:N0} file trong Python/venv/model blobs" -f $venvCount) }
    if ($gitCount -gt 0)   { $collapsedNotes += ("{0:N0} object lich su trong .git" -f $gitCount) }
    if ($collapsedNotes.Count -gt 0) {
        Write-Host ("      (Bao gom: " + ($collapsedNotes -join ' | ') + ")") -ForegroundColor DarkGray
    }
}

function Sync-FolderWithReport {
    param(
        [string]$Label,
        [string]$Src,
        [string]$Dst,
        [string[]]$ExcludeDirs = @(),
        [string[]]$ExcludeFiles = @(),
        [bool]$Mirror = $true
    )

    if (-not (Test-Path -LiteralPath $Src)) {
        Write-WarnMsg "Bo qua '$Label' vi khong tim thay thu muc nguon: $Src"
        return [pscustomobject]@{
            Label = $Label; SkippedAll = $true; Added = 0; Updated = 0; Deleted = 0; Unchanged = 0; BytesCopied = 0
        }
    }
    if (-not (Test-Path -LiteralPath $Dst)) {
        New-Item -ItemType Directory -Path $Dst -Force | Out-Null
    }

    Ensure-DefenderExclusion @($Src, $Dst)

    $qSrc = Format-CliPath $Src
    $qDst = Format-CliPath $Dst
    $modeFlag = if ($Mirror) { '/MIR' } else { '/E' }

    $extraParts = New-Object System.Collections.Generic.List[string]
    if ($ExcludeDirs -and $ExcludeDirs.Count -gt 0) {
        $extraParts.Add('/XD')
        foreach ($xd in $ExcludeDirs) {
            if ($xd -match '\s' -or $xd -match ':') { $extraParts.Add((Format-CliPath $xd)) } else { $extraParts.Add($xd) }
        }
    }
    if ($ExcludeFiles -and $ExcludeFiles.Count -gt 0) {
        $extraParts.Add('/XF')
        foreach ($xf in $ExcludeFiles) {
            if ($xf -match '\s' -or $xf -match ':') { $extraParts.Add('"' + $xf.Trim('"') + '"') } else { $extraParts.Add($xf) }
        }
    }
    $extraJoined = if ($extraParts.Count -gt 0) { ' ' + ($extraParts -join ' ') } else { '' }

    # 1) Quet phan loai thay doi truoc (/L)
    $dryLog = Join-Path $env:TEMP ("qk7_sync_dry_" + [guid]::NewGuid().ToString('N').Substring(0, 8) + ".log")
    $dryArg = "$qSrc $qDst /L $modeFlag /XJ /MT:8 /BYTES /NDL /NJH /NP /R:1 /W:1$extraJoined `"/UNILOG:$dryLog`""
    $drySw  = [System.Diagnostics.Stopwatch]::StartNew()
    $dryProc = Start-Process -FilePath 'robocopy.exe' -ArgumentList $dryArg -WindowStyle Hidden -PassThru
    $spin = @('|', '/', '-', '\')
    $sIdx = 0
    while (-not $dryProc.HasExited) {
        Start-Sleep -Milliseconds 300
        $sIdx = ($sIdx + 1) % 4
        Write-Host -NoNewline ("`r  [{0}] {1} - Dang doi chieu thay doi giua Nguon va Dich... ({2})   " -f $spin[$sIdx], $Label, $drySw.Elapsed.ToString('mm\:ss')) -ForegroundColor Cyan
    }
    $drySw.Stop()
    Write-Host ("`r  [INFO]     {0} - Quet doi chieu xong sau {1}.                                         " -f $Label, $drySw.Elapsed.ToString('mm\:ss')) -ForegroundColor Cyan

    $addedFiles   = New-Object System.Collections.Generic.List[string]
    $updatedFiles = New-Object System.Collections.Generic.List[string]
    $deletedFiles = New-Object System.Collections.Generic.List[string]
    $filesTotal   = [int64]0
    $filesToCopy  = [int64]0
    $filesSkipped = [int64]0
    $filesExtras  = [int64]0
    $bytesToCopy  = [double]0

    if (Test-Path -LiteralPath $dryLog) {
        $dryLines = Get-Content -LiteralPath $dryLog -Encoding Unicode -ErrorAction SilentlyContinue
        foreach ($ln in $dryLines) {
            if ($ln -match '^\s*(\*EXTRA File|New File|Newer|Older|Changed)\s+(\d+)\s+(.+)$') {
                $tag   = $Matches[1]
                $fPath = $Matches[3].Trim()
                $rel   = Get-RelativeDisplay $fPath $Src $Dst
                if ($tag -eq 'New File') {
                    $addedFiles.Add($rel)
                } elseif ($tag -eq '*EXTRA File') {
                    $deletedFiles.Add($rel)
                } else {
                    $updatedFiles.Add($rel)
                }
            } elseif ($ln -match '^\s*Files\s*:\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)') {
                $filesTotal   = [int64]$Matches[1]
                $filesToCopy  = [int64]$Matches[2]
                $filesSkipped = [int64]$Matches[3]
                $filesExtras  = [int64]$Matches[6]
            } elseif ($ln -match '^\s*Bytes\s*:\s*(\d+)\s+(\d+)') {
                $bytesToCopy  = [double]$Matches[2]
            }
        }
        Remove-Item -LiteralPath $dryLog -Force -ErrorAction SilentlyContinue
    }

    if ($filesToCopy -eq 0 -and $filesExtras -eq 0 -and $addedFiles.Count -eq 0 -and $updatedFiles.Count -eq 0 -and $deletedFiles.Count -eq 0) {
        Write-Enough ("$Label`: Khong co thay doi moi (Giu nguyen {0:N0} file da dong bo 100%)." -f $filesTotal)
        return [pscustomobject]@{
            Label = $Label; SkippedAll = $false; Added = 0; Updated = 0; Deleted = 0; Unchanged = $filesTotal; BytesCopied = 0
        }
    }

    Write-Info ("Phat hien thay doi [{0}]: [+] Them moi: {1:N0} | [~] Cap nhat: {2:N0} | [-] Xoa file cu: {3:N0} | Can chep: {4}" -f $Label, $addedFiles.Count, $updatedFiles.Count, $deletedFiles.Count, (Format-Bytes $bytesToCopy))

    # 2) Thuc thi dong bo that kem thanh % tien trinh
    $copyLog = Join-Path $env:TEMP ("qk7_sync_run_" + [guid]::NewGuid().ToString('N').Substring(0, 8) + ".log")
    $runArg  = "$qSrc $qDst $modeFlag /XJ /MT:8 /A-:RSH /BYTES /NDL /NJH /NJS /NC /NP /R:2 /W:1$extraJoined `"/UNILOG:$copyLog`""

    $startFree = Get-DriveFreeBytes $Dst
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $proc = Start-Process -FilePath 'robocopy.exe' -ArgumentList $runArg -WindowStyle Hidden -PassThru

    $logOffset = [int64]0
    $filesDone = [int64]0
    $logBytes  = [double]0
    $bestBytes = [double]0
    $lastFile  = 'Dang xu ly...'
    $spinIdx   = 0

    try {
        while (-not $proc.HasExited) {
            Start-Sleep -Milliseconds 400
            $spinIdx = ($spinIdx + 1) % 4

            if (Test-Path -LiteralPath $copyLog) {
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

            $curFree = Get-DriveFreeBytes $Dst
            $deltaBytes = if ($startFree -gt 0 -and $curFree -ge 0) { [math]::Max(0.0, $startFree - $curFree) } else { 0.0 }
            $estBytes = [math]::Max($logBytes, $deltaBytes)
            if ($bytesToCopy -gt 0 -and $estBytes -gt $bytesToCopy) { $estBytes = $bytesToCopy }
            if ($estBytes -gt $bestBytes) { $bestBytes = $estBytes }

            $pct = 0
            if ($bytesToCopy -gt 0) {
                $pct = [int][math]::Floor(($bestBytes * 100.0) / $bytesToCopy)
                if ($pct -ge 100) { $pct = 99 }
            } elseif (($filesToCopy + $filesExtras) -gt 0) {
                $pct = [int][math]::Min(99, [math]::Floor(($filesDone * 100.0) / [math]::Max(1, $filesToCopy)))
            }

            $elapsedSec = [math]::Max(0.5, $sw.Elapsed.TotalSeconds)
            $speedMb    = ($bestBytes / 1MB) / $elapsedSec
            $shortName  = if ($lastFile.Length -gt 28) { $lastFile.Substring(0, 25) + '...' } else { $lastFile }
            $detail     = ("{0} {1}/{2} | {3:N1} MB/s | {4} | {5}" -f $spin[$spinIdx], (Format-Bytes $bestBytes), (Format-Bytes $bytesToCopy), $speedMb, $sw.Elapsed.ToString('mm\:ss'), $shortName)
            Render-InlineBar $pct $detail
        }

        $sw.Stop()
        if ($proc.ExitCode -ge 8) {
            Write-Host ""
            Write-Fail "Robocopy gap loi tai '$Label' (ExitCode=$($proc.ExitCode)). 10 dong cuoi:"
            if (Test-Path -LiteralPath $copyLog) {
                Get-Content -LiteralPath $copyLog -Encoding Unicode -Tail 10 -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "    $_" -ForegroundColor Red }
            }
            throw "Dong bo '$Label' that bai (ExitCode=$($proc.ExitCode))."
        }

        $totalSec = [math]::Max(0.1, $sw.Elapsed.TotalSeconds)
        $avgMb    = ($bytesToCopy / 1MB) / $totalSec
        Render-InlineBar 100 ("Hoan tat {0} | +{1} moi, ~{2} sua, -{3} xoa | TB {4:N1} MB/s | {5}" -f (Format-Bytes $bytesToCopy), $addedFiles.Count, $updatedFiles.Count, $deletedFiles.Count, $avgMb, $sw.Elapsed.ToString('mm\:ss'))
        Write-Host ""

        # In danh sach chi tiet cac file vua duoc cap nhat
        Print-ClassifiedFileList "[+] File moi duoc them"       $addedFiles.ToArray()   ([ConsoleColor]::Green)
        Print-ClassifiedFileList "[~] File duoc cap nhat moi"   $updatedFiles.ToArray() ([ConsoleColor]::Yellow)
        Print-ClassifiedFileList "[-] File cu du thua da don"   $deletedFiles.ToArray() ([ConsoleColor]::DarkYellow)
    } finally {
        if (Test-Path -LiteralPath $copyLog) {
            Remove-Item -LiteralPath $copyLog -Force -ErrorAction SilentlyContinue
        }
    }

    return [pscustomobject]@{
        Label       = $Label
        SkippedAll  = $false
        Added       = $addedFiles.Count
        Updated     = $updatedFiles.Count
        Deleted     = $deletedFiles.Count
        Unchanged   = $filesSkipped
        BytesCopied = $bytesToCopy
    }
}

function Read-DotEnv([string]$Path) {
    $map = @{}
    if (-not (Test-Path -LiteralPath $Path)) { return $map }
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

function Invoke-SqlBackupWithProgress([string]$ConnStr, [string]$Sql) {
    $conn = New-Object System.Data.SqlClient.SqlConnection($ConnStr)
    try {
        $handler = [System.Data.SqlClient.SqlInfoMessageEventHandler]{
            param($sender, $eventArgs)
            foreach ($err in $eventArgs.Errors) {
                $msg = $err.Message.Trim()
                if ($msg -match '(\d+)\s+percent\s+processed') {
                    Render-InlineBar ([int]$Matches[1]) "SQL Backup: $msg"
                }
            }
        }
        $conn.add_InfoMessage($handler)
        $conn.Open()
        $cmd = $conn.CreateCommand()
        $cmd.CommandTimeout = 0
        $cmd.CommandText = $Sql
        [void]$cmd.ExecuteNonQuery()
        Render-InlineBar 100 "SQL Server da xuat xong file backup 100%."
        Write-Host ""
    } finally {
        if ($conn.State -ne 'Closed') { $conn.Close() }
        $conn.Dispose()
    }
}

# ==============================================================================
# XAC DINH DUONG DAN NGUON (D:\QK7_DataHub\qk7-datahub) VA DICH (F:\QK7_Migrate)
# ==============================================================================
$SourceProject = 'D:\QK7_DataHub\qk7-datahub'
if ($BatPath) {
    $batDir = Split-Path -Parent $BatPath
    $maybeRoot = Split-Path -Parent $batDir
    if (Test-Path -LiteralPath (Join-Path $batDir 'backend\server.js')) {
        $SourceProject = $batDir
    } elseif ($maybeRoot -and (Test-Path -LiteralPath (Join-Path $maybeRoot 'backend\server.js'))) {
        $SourceProject = $maybeRoot
    }
}
if (-not (Test-Path -LiteralPath (Join-Path $SourceProject 'backend\server.js'))) {
    Write-Fail "Khong tim thay du an nguon tai '$SourceProject'."
    exit 1
}

$MigrateRoot = $null
if (Test-Path -LiteralPath 'F:\') {
    $MigrateRoot = 'F:\QK7_Migrate'
} else {
    foreach ($drv in ([System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady -and $_.Name -ne 'C:\' })) {
        $cand = Join-Path $drv.Name 'QK7_Migrate'
        if ((Test-Path -LiteralPath $cand) -and ($cand -notlike "$($SourceProject.Substring(0,2))*")) {
            $MigrateRoot = $cand
            break
        }
    }
}

while (-not $MigrateRoot) {
    Write-WarnMsg "Chua cam o F:\ hoac khong tim thay F:\QK7_Migrate."
    $inPath = (Read-Host "  Nhap thu muc dich tren o di dong (vd F:\QK7_Migrate, hoac Enter de thoat)").Trim().Trim('"')
    if ([string]::IsNullOrWhiteSpace($inPath)) { exit 0 }
    $rootDrv = [System.IO.Path]::GetPathRoot($inPath)
    if ($rootDrv -and (Test-Path -LiteralPath $rootDrv)) {
        $MigrateRoot = $inPath.TrimEnd('\')
    } else {
        Write-Fail "O dia '$rootDrv' chua san sang. Hay cam o di dong roi thu lai."
    }
}

$DestProject = Join-Path $MigrateRoot 'qk7-datahub'
$DestPython  = Join-Path $MigrateRoot 'Python313'
$DestOllama  = Join-Path $MigrateRoot 'ollama_models'
$DestBak     = Join-Path $MigrateRoot 'QK7_ThuVienSo.bak'

# Reranker nam o thu muc models CANH du an (reranker-service\server.py mac dinh doc ..\models\bge-reranker-v2-m3-int8)
$RerankerRel  = 'models\bge-reranker-v2-m3-int8'
$SrcReranker  = Join-Path (Split-Path -Parent $SourceProject) $RerankerRel
$DestReranker = Join-Path $MigrateRoot $RerankerRel

# Cac thu muc model OCR trong du an co the la Junction tro sang ..\models (robocopy /XJ se bo qua Junction)
$OcrModelDirs = @('ocr-service\model_weight', 'ocr-nang-cao\model', 'ocr-nang-cao\ppocr', 'ocr-nang-cao\tessdata')

# Khi tu nang quyen bang tai khoan Admin khac, dung lai thu muc cua user goc da truyen sang
$userLocalApp = if ($env:QK7_SRC_LOCALAPPDATA -and (Test-Path -LiteralPath $env:QK7_SRC_LOCALAPPDATA)) { $env:QK7_SRC_LOCALAPPDATA } else { $env:LOCALAPPDATA }
$userProfile  = if ($env:QK7_SRC_USERPROFILE -and (Test-Path -LiteralPath $env:QK7_SRC_USERPROFILE)) { $env:QK7_SRC_USERPROFILE } else { $env:USERPROFILE }
$SrcPython   = Join-Path $userLocalApp 'Programs\Python\Python313'
$SrcOllama   = Join-Path $userProfile '.ollama\models'

# ==============================================================================
# HIEN THI MENU 3 LUA CHON
# ==============================================================================
$choice = ''
if ($ArgChoice -in @('1', '2', '3')) {
    $choice = $ArgChoice
} else {
    $destFreeGb = [math]::Round((Get-DriveFreeBytes $MigrateRoot) / 1GB, 2)
    $oldBakInfo = 'Chua co tren o dich'
    if (Test-Path -LiteralPath $DestBak) {
        $bi = Get-Item -LiteralPath $DestBak
        $oldBakInfo = ("{0} ({1})" -f $bi.LastWriteTime.ToString('dd/MM/yyyy HH:mm:ss'), (Format-Bytes $bi.Length))
    }

    Write-Header "QK7 DATAHUB - DONG BO DU AN & DATABASE SANG O DI DONG"
    Write-Host "  Nguon du an   : $SourceProject" -ForegroundColor Cyan
    Write-Host "  Goi dich      : $MigrateRoot  (Con trong: $destFreeGb GB)" -ForegroundColor Cyan
    Write-Host "  Ban SQL .bak  : $oldBakInfo" -ForegroundColor Gray
    Write-Host ""
    Write-Host "  CHON CHE DO DONG BO:" -ForegroundColor Yellow
    Write-Host "    [1] Copy TOAN BO 100% du an tu D: sang F: (BAO GOM CA TOAN BO SKILL)" -ForegroundColor Green
    Write-Host "        -> Chep du qk7-datahub (co skill) + ocr-nang-cao\venv + Python313" -ForegroundColor Gray
    Write-Host "           + model OCR + reranker + ollama_models + Backup moi nhat QK7_ThuVienSo.bak hom nay." -ForegroundColor Gray
    Write-Host ""
    Write-Host "    [2] Copy TOAN BO du an tu D: sang F: NHUNG KHONG LAY SKILL (Gon nhe cho Server)" -ForegroundColor Cyan
    Write-Host "        -> Don sach & loai bo (.agents, .agent, .claude, .design-references," -ForegroundColor Gray
    Write-Host "           ANTIGRAVITY_MASTER_BRAIN.md, skills-lock.json, CLAUDE.md)" -ForegroundColor Gray
    Write-Host "           + van chep du 100% ocr-nang-cao\venv + Python313 + model OCR + reranker + ollama_models + SQL .bak." -ForegroundColor Gray
    Write-Host ""
    Write-Host "    [3] Exit (Thoat)" -ForegroundColor White
    Write-Host ""

    while ($choice -notin @('1', '2', '3')) {
        $choice = (Read-Host "  Nhap lua chon cua ban (1, 2 hoac 3)").Trim()
        if ($choice -notin @('1', '2', '3')) {
            Write-Fail "Vui long nhap chinh xac 1, 2 hoac 3."
        }
    }
}

if ($choice -eq '3') {
    Write-Info "Da chon Thoat. Hen gap lai!"
    exit 0
}

$includeSkills = ($choice -eq '1')
$totalSw = [System.Diagnostics.Stopwatch]::StartNew()
$reports = New-Object System.Collections.Generic.List[object]

if (-not (Test-Path -LiteralPath $MigrateRoot)) {
    New-Item -ItemType Directory -Path $MigrateRoot -Force | Out-Null
}

$skillDirs  = @('.agents', '.agent', '.claude', '.design-references')
$skillFiles = @('ANTIGRAVITY_MASTER_BRAIN.md', 'skills-lock.json', 'CLAUDE.md')

# ==============================================================================
# NEU LUA CHON [2]: DON SACH SKILL CU TREN F:\QK7_Migrate\qk7-datahub TRUOC
# ==============================================================================
$removedSkillsList = New-Object System.Collections.Generic.List[string]
if (-not $includeSkills -and (Test-Path -LiteralPath $DestProject)) {
    Write-Step 5 "[CHUAN BI] Kiem tra & don sach cac thu muc/file Skill tren $DestProject"
    foreach ($sd in $skillDirs) {
        $p = Join-Path $DestProject $sd
        if (Test-Path -LiteralPath $p) {
            Write-Info "Dang go bo thu muc skill tren dich: $sd ..."
            if (Remove-TargetSafe $p) { $removedSkillsList.Add("$sd\") }
        }
    }
    foreach ($sf in ($skillFiles + @('config\skills-lock.json'))) {
        $p = Join-Path $DestProject $sf
        if (Test-Path -LiteralPath $p) {
            if (Remove-TargetSafe $p) { $removedSkillsList.Add($sf) }
        }
    }
    if ($removedSkillsList.Count -gt 0) {
        Write-Done ("Da go sach $($removedSkillsList.Count) muc skill cu tren F:: " + ($removedSkillsList -join ', '))
    } else {
        Write-Enough "Tren $DestProject da sach san skill (0 muc ton tai)."
    }
}

# ==============================================================================
# BUOC 1/6: DONG BO DU AN CHINH qk7-datahub (D: -> F:)
# ==============================================================================
$modeLabel = if ($includeSkills) { "CO SKILL (Full 100%)" } else { "KHONG SKILL (Sach gon cho Server)" }
Write-Step 15 "[1/6] Dong bo du an qk7-datahub [$modeLabel]"

# Bao ve cac thu muc dich ma ben nguon la Junction (ocr-nang-cao\venv, model OCR, uiverse-galaxy\library) khoi bi /MIR xoa nham
$srcOcrAdvVenv = Join-Path $SourceProject 'ocr-nang-cao\venv'
$dstOcrAdvVenv = Join-Path $DestProject   'ocr-nang-cao\venv'
$srcGalaxyLib  = Join-Path $SourceProject '.claude\skills\uiverse-galaxy\library'
$dstGalaxyLib  = Join-Path $DestProject   '.claude\skills\uiverse-galaxy\library'

$xdProject = New-Object System.Collections.Generic.List[string]
$xdProject.Add('__pycache__')
$xdProject.Add('.mypy_cache')
$xdProject.Add((Join-Path $SourceProject 'backend\node_modules\qk7-datahub'))
$xdProject.Add((Join-Path $DestProject   'backend\node_modules\qk7-datahub'))
$xdProject.Add($srcOcrAdvVenv)
$xdProject.Add($dstOcrAdvVenv)
foreach ($md in $OcrModelDirs) {
    $xdProject.Add((Join-Path $SourceProject $md))
    $xdProject.Add((Join-Path $DestProject   $md))
}

$xfProject = New-Object System.Collections.Generic.List[string]
$xfProject.Add('*.lock')

if ($includeSkills) {
    $xdProject.Add($srcGalaxyLib)
    $xdProject.Add($dstGalaxyLib)
} else {
    foreach ($sd in $skillDirs)  { $xdProject.Add($sd) }
    foreach ($sf in $skillFiles) { $xfProject.Add($sf) }
}

$repProj = Sync-FolderWithReport -Label 'Du an qk7-datahub' -Src $SourceProject -Dst $DestProject -ExcludeDirs $xdProject.ToArray() -ExcludeFiles $xfProject.ToArray() -Mirror $true
$reports.Add($repProj)

# Neu Lua chon 1 (Co Skill) va .claude\skills\uiverse-galaxy\library la Junction, chep noi dung that sang F:
if ($includeSkills) {
    $realGalaxyLib = Resolve-RealFolder $srcGalaxyLib
    if ($realGalaxyLib) {
        $repGal = Sync-FolderWithReport -Label 'Skill uiverse-galaxy\library (giai Junction)' -Src $realGalaxyLib -Dst $dstGalaxyLib -ExcludeDirs @('__pycache__') -Mirror $true
        $reports.Add($repGal)
    }
}

# Chep model OCR tu thu muc that vao dung vi tri cu trong goi (may moi khong can Junction)
foreach ($md in $OcrModelDirs) {
    $realModel = Resolve-RealFolder (Join-Path $SourceProject $md)
    if ($realModel) {
        $repModel = Sync-FolderWithReport -Label "Model $md" -Src $realModel -Dst (Join-Path $DestProject $md) -ExcludeDirs @('__pycache__') -Mirror $true
        $reports.Add($repModel)
    } else {
        Write-WarnMsg "Khong tim thay $md tren may goc -> Bo qua (giu nguyen ban cu trong goi neu co)."
    }
}

# ==============================================================================
# BUOC 2/6: DONG BO MOI TRUONG AO ocr-nang-cao\venv (:8003 - GIAI JUNCTION SANG FILE THAT)
# ==============================================================================
Write-Step 50 "[2/6] Dong bo moi truong ocr-nang-cao\venv (giai Junction sang thu muc that)"
$realOcrAdvVenv = Resolve-RealFolder $srcOcrAdvVenv
if ($realOcrAdvVenv) {
    Write-Info "Nguon that cua ocr-nang-cao\venv: $realOcrAdvVenv"
    $repOcrAdv = Sync-FolderWithReport -Label 'ocr-nang-cao\venv' -Src $realOcrAdvVenv -Dst $dstOcrAdvVenv -ExcludeDirs @('__pycache__', '.mypy_cache') -Mirror $true
    $reports.Add($repOcrAdv)
} else {
    Write-WarnMsg "Khong tim thay ocr-nang-cao\venv tren may goc -> Bo qua."
}

# ==============================================================================
# BUOC 3/6: DONG BO PYTHON 3.13 (%LOCALAPPDATA%\Programs\Python\Python313 -> F:\QK7_Migrate\Python313)
# ==============================================================================
Write-Step 65 "[3/6] Dong bo Python 3.13 & thu vien he thong (boxchat / fingerprint)"
$repPy = Sync-FolderWithReport -Label 'Python313' -Src $SrcPython -Dst $DestPython -ExcludeDirs @('__pycache__') -Mirror $true
$reports.Add($repPy)

# ==============================================================================
# BUOC 4/6: DONG BO MODEL AI OLLAMA (%USERPROFILE%\.ollama\models -> F:\QK7_Migrate\ollama_models)
# ==============================================================================
Write-Step 78 "[4/6] Dong bo Model AI Ollama (qwen2.5 / bge-m3) & Reranker"
$repOl = Sync-FolderWithReport -Label 'ollama_models' -Src $SrcOllama -Dst $DestOllama -Mirror $true
$reports.Add($repOl)

# Reranker la tinh nang tuy chon (mac dinh tat): may goc khong co thi chi canh bao, khong tinh la loi
$hasReranker = Test-Path -LiteralPath (Join-Path $SrcReranker 'model.onnx')
if ($hasReranker) {
    $repRr = Sync-FolderWithReport -Label $RerankerRel -Src $SrcReranker -Dst $DestReranker -Mirror $true
    $reports.Add($repRr)
} else {
    Write-WarnMsg "Khong tim thay model reranker tai $SrcReranker -> Bo qua."
}

# ==============================================================================
# BUOC 5/6: BACKUP MOI NHAT DATABASE SQL SERVER (QK7_ThuVienSo -> F:\QK7_Migrate\QK7_ThuVienSo.bak)
# ==============================================================================
Write-Step 88 "[5/6] Backup moi nhat Database SQL Server (QK7_ThuVienSo.bak)"

$prevBakDesc = 'Chua co'
if (Test-Path -LiteralPath $DestBak) {
    $pbi = Get-Item -LiteralPath $DestBak
    $prevBakDesc = ("{0} ({1})" -f $pbi.LastWriteTime.ToString('dd/MM/yyyy HH:mm:ss'), (Format-Bytes $pbi.Length))
}

$backEnv = Read-DotEnv (Join-Path $SourceProject 'backend\.env')
$dbName  = if ($backEnv['DB_DATABASE']) { $backEnv['DB_DATABASE'] } else { 'QK7_ThuVienSo' }

$sqlSvc = Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq 'MSSQL$SQLEXPRESS' -and $_.Status -eq 'Running' } | Select-Object -First 1
if (-not $sqlSvc) {
    $sqlSvc = Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq 'MSSQLSERVER' -and $_.Status -eq 'Running' } | Select-Object -First 1
}
if (-not $sqlSvc) {
    $sqlSvc = Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'MSSQL*' } | Select-Object -First 1
    if ($sqlSvc -and $sqlSvc.Status -ne 'Running') {
        Write-Info "Dang khoi dong dich vu $($sqlSvc.Name)..."
        Start-Service -Name $sqlSvc.Name
        $sqlSvc.WaitForStatus('Running', (New-TimeSpan -Seconds 25))
    }
}
if (-not $sqlSvc) {
    Write-Fail "Khong tim thay dich vu SQL Server tren may nay de Backup Database [$dbName]."
    exit 5
}

$sqlInstance = if ($sqlSvc.Name -eq 'MSSQL$SQLEXPRESS') { 'localhost\SQLEXPRESS' } elseif ($sqlSvc.Name -eq 'MSSQLSERVER') { 'localhost' } else { 'localhost\' + ($sqlSvc.Name -replace '^MSSQL\$', '') }
$sqlConnStr  = "Server=$sqlInstance;Database=master;Integrated Security=True;TrustServerCertificate=True;"

$sqlConnOk = $false
try {
    [void](Invoke-SqlScalar $sqlConnStr "SELECT 1")
    $sqlConnOk = $true
} catch {
    if ($backEnv['DB_USER'] -and $backEnv['DB_PASSWORD']) {
        $srvPort = ($backEnv['DB_SERVER'], $backEnv['DB_PORT'] | Where-Object { $_ }) -join ','
        if (-not $srvPort) { $srvPort = 'localhost,1433' }
        $sqlConnStr = "Server=$srvPort;Database=master;User Id=$($backEnv['DB_USER']);Password=$($backEnv['DB_PASSWORD']);Encrypt=False;TrustServerCertificate=True;"
        [void](Invoke-SqlScalar $sqlConnStr "SELECT 1")
        $sqlConnOk = $true
    }
}
if (-not $sqlConnOk) {
    Write-Fail "Khong ket noi duoc SQL Server ($sqlInstance) de backup [$dbName]."
    exit 5
}

$tableCount = [int](Invoke-SqlScalar $sqlConnStr "SELECT COUNT(*) FROM [$dbName].INFORMATION_SCHEMA.TABLES")
$sqlDefaultBakDir = [string](Invoke-SqlScalar $sqlConnStr "SELECT CAST(SERVERPROPERTY('InstanceDefaultBackupPath') AS NVARCHAR(512))")
if ([string]::IsNullOrWhiteSpace($sqlDefaultBakDir) -or -not (Test-Path -LiteralPath $sqlDefaultBakDir)) {
    $sqlDefaultBakDir = $env:TEMP
}
$tmpBakFile = Join-Path $sqlDefaultBakDir ("${dbName}_migrate_tmp.bak")

Write-Info "Dang xuat Backup [$dbName] ($tableCount bang) tu $sqlInstance..."
try {
    # Xuat vao thu muc Backup cua SQL Server truoc (khong bao gio dinh loi quyen ghi USB) roi chep ra F:
    Invoke-SqlBackupWithProgress $sqlConnStr "BACKUP DATABASE [$dbName] TO DISK = N'$tmpBakFile' WITH INIT, STATS = 10"
    Copy-Item -LiteralPath $tmpBakFile -Destination $DestBak -Force
} finally {
    if (Test-Path -LiteralPath $tmpBakFile) {
        Remove-Item -LiteralPath $tmpBakFile -Force -ErrorAction SilentlyContinue
    }
}

$newBakItem = Get-Item -LiteralPath $DestBak
$newBakDesc = ("{0} ({1})" -f $newBakItem.LastWriteTime.ToString('dd/MM/yyyy HH:mm:ss'), (Format-Bytes $newBakItem.Length))
Write-Done "Da cap nhat QK7_ThuVienSo.bak: Cu [$prevBakDesc] -> Moi [$newBakDesc] ($tableCount bang)"

# ==============================================================================
# BUOC 6/6: CAP NHAT TRINH CAI 1-CLICK & KIEM DINH GOI F:\QK7_Migrate 100%
# ==============================================================================
Write-Step 96 "[6/6] Cap nhat trinh cai 1-Click & Kiem dinh toan ven goi $MigrateRoot"

$srcInstallerBat = Join-Path $SourceProject 'scripts\cai-dat-may-moi-offline.bat'
$topInstallerBat = Join-Path $MigrateRoot   'cai-dat-may-moi-offline.bat'
if (Test-Path -LiteralPath $srcInstallerBat) {
    Copy-Item -LiteralPath $srcInstallerBat -Destination $topInstallerBat -Force
    Write-Done "Da dat san file 1-Click tai: $topInstallerBat"
}

$auditItems = @(
    @{ Name = 'qk7-datahub\.env (goc)';                 Ok = (Test-Path -LiteralPath (Join-Path $DestProject '.env')) },
    @{ Name = 'qk7-datahub\backend\.env';               Ok = (Test-Path -LiteralPath (Join-Path $DestProject 'backend\.env')) },
    @{ Name = 'qk7-datahub\backend\server.js';          Ok = (Test-Path -LiteralPath (Join-Path $DestProject 'backend\server.js')) },
    @{ Name = 'qk7-datahub\backend\node_modules';       Ok = ((Test-Path -LiteralPath (Join-Path $DestProject 'backend\node_modules')) -and -not (Test-Path -LiteralPath (Join-Path $DestProject 'backend\node_modules\qk7-datahub'))) },
    @{ Name = 'qk7-datahub\backend\public\index.html';  Ok = (Test-Path -LiteralPath (Join-Path $DestProject 'backend\public\index.html')) },
    @{ Name = 'qk7-datahub\backend\uploads';            Ok = (Test-Path -LiteralPath (Join-Path $DestProject 'backend\uploads')) },
    @{ Name = 'qk7-datahub\frontend\node_modules';      Ok = (Test-Path -LiteralPath (Join-Path $DestProject 'frontend\node_modules')) },
    @{ Name = 'qk7-datahub\boxchat + qdrant_data';      Ok = ((Test-Path -LiteralPath (Join-Path $DestProject 'boxchat\.env')) -and (Test-Path -LiteralPath (Join-Path $DestProject 'boxchat\local_storage\qdrant_data'))) },
    @{ Name = 'qk7-datahub\ocr-service (venv + model)'; Ok = ((Test-Path -LiteralPath (Join-Path $DestProject 'ocr-service\venv\Scripts\python.exe')) -and (Test-Path -LiteralPath (Join-Path $DestProject 'ocr-service\model_weight\vietocr\vgg_seq2seq.pth')) -and (Test-Path -LiteralPath (Join-Path $DestProject 'ocr-service\model_weight\paddleocr\paddlex_cache\official_models\PP-OCRv5_mobile_det'))) },
    @{ Name = 'qk7-datahub\ocr-nang-cao (venv + model)';Ok = ((Test-Path -LiteralPath (Join-Path $DestProject 'ocr-nang-cao\venv\Scripts\python.exe')) -and (Test-Path -LiteralPath (Join-Path $DestProject 'ocr-nang-cao\model\model.safetensors')) -and (Test-Path -LiteralPath (Join-Path $DestProject 'ocr-nang-cao\ppocr\PP-OCRv6_rec_medium.onnx')) -and (Test-Path -LiteralPath (Join-Path $DestProject 'ocr-nang-cao\tessdata\vie.traineddata'))) },
    @{ Name = 'cai-dat-may-moi-offline.bat (1-Click)';  Ok = ((Test-Path -LiteralPath (Join-Path $DestProject 'scripts\cai-dat-may-moi-offline.bat')) -and (Test-Path -LiteralPath $topInstallerBat)) },
    @{ Name = 'Python313\python.exe';                   Ok = (Test-Path -LiteralPath (Join-Path $DestPython 'python.exe')) },
    @{ Name = 'ollama_models\manifests';                Ok = (Test-Path -LiteralPath (Join-Path $DestOllama 'manifests')) },
    @{ Name = "QK7_ThuVienSo.bak (hom nay)";            Ok = ((Test-Path -LiteralPath $DestBak) -and ((Get-Item -LiteralPath $DestBak).LastWriteTime -gt (Get-Date).AddMinutes(-10))) }
)

if ($hasReranker) {
    $auditItems += @{
        Name = "$RerankerRel (reranker)";
        Ok   = ((Test-Path -LiteralPath (Join-Path $DestReranker 'model.onnx')) -and (Test-Path -LiteralPath (Join-Path $DestReranker 'tokenizer.json')))
    }
}

if ($includeSkills) {
    $auditItems += @{
        Name = 'Che do [1] CO SKILL (.agents + Master Brain)';
        Ok   = ((Test-Path -LiteralPath (Join-Path $DestProject '.agents\skills')) -and (Test-Path -LiteralPath (Join-Path $DestProject 'ANTIGRAVITY_MASTER_BRAIN.md')))
    }
} else {
    $leftoverSkills = @()
    foreach ($sd in $skillDirs)  { if (Test-Path -LiteralPath (Join-Path $DestProject $sd)) { $leftoverSkills += $sd } }
    foreach ($sf in ($skillFiles + @('config\skills-lock.json'))) { if (Test-Path -LiteralPath (Join-Path $DestProject $sf)) { $leftoverSkills += $sf } }
    $auditItems += @{
        Name = 'Che do [2] KHONG SKILL (0 skill tren F:)';
        Ok   = ($leftoverSkills.Count -eq 0)
    }
}

$totalSw.Stop()
Write-Step 100 "HOAN TAT DONG BO & BAO CAO TONG KET CAP NHAT"

Write-Host "  1. BANG THONG KE CAP NHAT THEO HANG MUC:" -ForegroundColor White
$sumAdd = 0; $sumUpd = 0; $sumDel = 0; $sumBytes = [double]0
foreach ($r in $reports) {
    if ($r.SkippedAll) { continue }
    $sumAdd   += $r.Added
    $sumUpd   += $r.Updated
    $sumDel   += $r.Deleted
    $sumBytes += $r.BytesCopied
    Write-Host ("     - {0,-38} : +{1,5} moi | ~{2,5} sua | -{3,5} xoa | ={4,7:N0} giu nguyen ({5})" -f $r.Label, $r.Added, $r.Updated, $r.Deleted, $r.Unchanged, (Format-Bytes $r.BytesCopied)) -ForegroundColor Cyan
}
if (-not $includeSkills -and $removedSkillsList.Count -gt 0) {
    Write-Host ("     - Da go sach Skill cu tren F:            : " + ($removedSkillsList -join ', ')) -ForegroundColor Yellow
}
Write-Host ("     => TONG CONG FILE THAY DOI               : +{0:N0} moi | ~{1:N0} sua | -{2:N0} xoa | Da chep: {3}" -f $sumAdd, $sumUpd, $sumDel, (Format-Bytes $sumBytes)) -ForegroundColor Green
Write-Host ("     => DATABASE SQL [$dbName]              : $newBakDesc ($tableCount bang)" ) -ForegroundColor Green

Write-Host ""
Write-Host "  2. KIEM DINH $($auditItems.Count) THANH PHAN TRONG $MigrateRoot`:" -ForegroundColor White
$allAuditOk = $true
foreach ($ai in $auditItems) {
    if ($ai.Ok) {
        Write-Host "     [DAT 100%] $($ai.Name)" -ForegroundColor Green
    } else {
        Write-Host "     [THIEU]    $($ai.Name)" -ForegroundColor Red
        $allAuditOk = $false
    }
}

Write-Host ""
if ($allAuditOk) {
    Write-Header "GOI $MigrateRoot DA DAY DU TUYET DOI 100%! (Thoi gian: $($totalSw.Elapsed.ToString('mm\:ss')))"
    Write-Host "  Khi cam o di dong sang may Server moi, ban chi can click dup:" -ForegroundColor Cyan
    Write-Host "    -> $topInstallerBat" -ForegroundColor Yellow
} else {
    Write-Fail "Co hang muc chua dat 100%, vui long kiem tra dong [THIEU] o tren."
    exit 8
}

if (-not ($ArgChoice -in @('1', '2', '3'))) {
    Write-Host ""
    Read-Host "  Bam Enter de dong cua so" | Out-Null
}
exit 0
