@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
title QK7 DATAHUB - TRINH GO TOAN BO SKILL AI KHOI DU AN (SACH 100%)

REM ==============================================================================
REM scripts\go-toan-bo-skill.bat
REM
REM Muc tieu:
REM   1) Quet toan bo du an QK7 DataHub de tim TAT CA cac AI Skill, thu muc chua
REM      skill (.agents\skills, .agent\skills, .claude\skills, .cursor\skills,
REM      .gemini\skills, .codex\skills, .windsurf\skills, .github\skills, skills\),
REM      cac file SKILL.md don le va cac file khoa skill (skills-lock.json,
REM      config\skills-lock.json, nhat ky agent...).
REM   2) Go sach 100% (xu ly an toan ca Junction/Symlink, duong dan >260 ky tu,
REM      file Read-Only/Hidden, khong qua Thung rac).
REM   3) In danh sach chi tiet TOAN BO cac skill da go va quet xac minh lai lan
REM      cuoi de khang dinh 100% KHONG CON SOT bat ky skill nao trong du an!
REM
REM Cach dung:
REM   - Click dup truc tiep: scripts\go-toan-bo-skill.bat
REM   - Chi dinh duong dan:  scripts\go-toan-bo-skill.bat "D:\trungtamdulieuso-tqs\qk7-datahub"
REM   - Tu dong khong hoi:   scripts\go-toan-bo-skill.bat "D:\trungtamdulieuso-tqs\qk7-datahub" --auto
REM   - Xem truoc (Dry-Run): scripts\go-toan-bo-skill.bat --dry-run
REM ==============================================================================

set "QK7_SELF=%~f0"
set "QK7_A1=%~1"
set "QK7_A2=%~2"
set "QK7_A3=%~3"
set "QK7_IS_AUTO=0"
for %%A in ("%~1" "%~2" "%~3") do (
    if /i "%%~A"=="--auto" set "QK7_IS_AUTO=1"
    if /i "%%~A"=="-Auto" set "QK7_IS_AUTO=1"
    if /i "%%~A"=="--dry-run" set "QK7_IS_AUTO=1"
)

powershell -NoProfile -ExecutionPolicy Bypass -Command "$raw = (Get-Content -LiteralPath $env:QK7_SELF -Encoding UTF8) -join [Environment]::NewLine; $parts = $raw -split ('#__PS_' + 'START__'); if ($parts.Length -lt 2) { Write-Error 'Khong doc duoc khoi PowerShell nhung trong file .bat'; exit 99 }; & ([ScriptBlock]::Create($parts[1])) $env:QK7_SELF $env:QK7_A1 $env:QK7_A2 $env:QK7_A3; exit $LASTEXITCODE" & set "PS_ERR=!errorlevel!" & (if !PS_ERR! neq 0 (echo. & echo [LOI] Qua trinh go skill ket thuc voi ma loi: !PS_ERR!. & if not "%QK7_IS_AUTO%"=="1" pause)) & exit /b !PS_ERR!
#__PS_START__
param(
    [string]$BatPath,
    [string]$Arg1,
    [string]$Arg2,
    [string]$Arg3
)

$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

# Tat QuickEdit Mode de bam chuot vao cua so den khong lam treo tien trinh
try {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Qk7SkillCleanConsole {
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
    [Qk7SkillCleanConsole]::DisableQuickEdit()
} catch {}

$AutoMode = $false
$DryRun   = $false
$ArgPath  = ''

foreach ($a in @($Arg1, $Arg2, $Arg3)) {
    if ([string]::IsNullOrWhiteSpace($a)) { continue }
    $clean = $a.Trim().Trim('"')
    if ($clean -imatch '^(--auto|-auto|--yes|-y)$') {
        $AutoMode = $true
    } elseif ($clean -imatch '^(--dry-run|-dryrun)$') {
        $DryRun   = $true
        $AutoMode = $true
    } else {
        $ArgPath = $clean
    }
}

function Write-Header([string]$Text) {
    Write-Host ""
    Write-Host "========================================================================" -ForegroundColor Cyan
    Write-Host "  $Text" -ForegroundColor White
    Write-Host "========================================================================" -ForegroundColor Cyan
}

function Write-Info([string]$Msg)    { Write-Host "  [INFO]     $Msg" -ForegroundColor Cyan }
function Write-Done([string]$Msg)    { Write-Host "  [DA GO]    $Msg" -ForegroundColor Green }
function Write-WarnMsg([string]$Msg) { Write-Host "  [CANH BAO] $Msg" -ForegroundColor Yellow }
function Write-Fail([string]$Msg)    { Write-Host "  [LOI]      $Msg" -ForegroundColor Red }

function Format-Bytes([double]$Bytes) {
    if ($Bytes -ge 1GB) { return ('{0:N2} GB' -f ($Bytes / 1GB)) }
    if ($Bytes -ge 1MB) { return ('{0:N2} MB' -f ($Bytes / 1MB)) }
    if ($Bytes -ge 1KB) { return ('{0:N1} KB' -f ($Bytes / 1KB)) }
    return ('{0:N0} B' -f $Bytes)
}

function To-ExtPath([string]$PathStr) {
    if ([string]::IsNullOrWhiteSpace($PathStr)) { return $PathStr }
    $clean = $PathStr.TrimEnd('\')
    if ($clean -match '^\\\\\?\\') { return $clean }
    if ($clean -match '^[A-Za-z]:\\') { return '\\?\' + $clean }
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

function Measure-PathStats([string]$PathStr) {
    $files = [int64]0
    $bytes = [double]0
    if (-not (Test-PathExistsSafe $PathStr)) {
        return [pscustomobject]@{ Files = $files; Bytes = $bytes }
    }
    try {
        $item = Get-Item -LiteralPath $PathStr -Force -ErrorAction SilentlyContinue
        if ($item -and -not $item.PSIsContainer) {
            return [pscustomobject]@{ Files = 1; Bytes = [double]$item.Length }
        }
        if ($item -and (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)) {
            return [pscustomobject]@{ Files = 0; Bytes = 0 }
        }
        $allFiles = Get-ChildItem -LiteralPath $PathStr -Recurse -File -Force -ErrorAction SilentlyContinue
        foreach ($f in $allFiles) {
            $files++
            $bytes += [double]$f.Length
        }
    } catch {}
    return [pscustomobject]@{ Files = $files; Bytes = $bytes }
}

function Remove-ReparsePointsIterative([string]$RootDir) {
    if (-not (Test-PathExistsSafe $RootDir)) { return }
    $extRoot = To-ExtPath $RootDir
    try {
        $rootAttr = [System.IO.File]::GetAttributes($extRoot)
        if (($rootAttr -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
            try {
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
            foreach ($d in [System.IO.Directory]::EnumerateDirectories($cur)) {
                try {
                    $attr = [System.IO.File]::GetAttributes($d)
                    if (($attr -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
                        try {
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
    }
}

function Remove-SkillTargetSafe([string]$TargetPath) {
    if ([string]::IsNullOrWhiteSpace($TargetPath)) { return $true }
    $TargetPath = $TargetPath.TrimEnd('\')
    if (-not (Test-PathExistsSafe $TargetPath)) { return $true }
    $extPath = To-ExtPath $TargetPath

    if ([System.IO.File]::Exists($extPath)) {
        try {
            [System.IO.File]::SetAttributes($extPath, [System.IO.FileAttributes]::Normal)
            [System.IO.File]::Delete($extPath)
        } catch {
            & attrib.exe -r -h -s "$TargetPath" 2>$null | Out-Null
            & cmd.exe /c "del /f /q `"$TargetPath`" >nul 2>&1"
        }
        return (-not (Test-PathExistsSafe $TargetPath))
    }

    Remove-ReparsePointsIterative $TargetPath
    if (-not (Test-PathExistsSafe $TargetPath)) { return $true }

    $emptyDir = Join-Path $env:TEMP ("qk7_sk_empty_" + [guid]::NewGuid().ToString('N').Substring(0, 8))
    try {
        New-Item -ItemType Directory -Path $emptyDir -Force | Out-Null
        $rcArgs = "`"$emptyDir`" `"$TargetPath`" /MIR /XJ /NFL /NDL /NJH /NJS /NC /NS /NP /R:2 /W:1 /MT:8"
        Start-Process -FilePath 'robocopy.exe' -ArgumentList $rcArgs -WindowStyle Hidden -Wait | Out-Null
        try {
            [System.IO.File]::SetAttributes($extPath, [System.IO.FileAttributes]::Normal)
            [System.IO.Directory]::Delete($extPath, $true)
        } catch {
            & attrib.exe -r -h -s "$TargetPath" 2>$null | Out-Null
            & cmd.exe /c "rd /s /q `"\\?\$TargetPath`" >nul 2>&1"
            & cmd.exe /c "rd /s /q `"$TargetPath`" >nul 2>&1"
        }
    } finally {
        if (Test-Path -LiteralPath $emptyDir) {
            Remove-Item -LiteralPath $emptyDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    return (-not (Test-PathExistsSafe $TargetPath))
}

# Quet toan bo Skill, file SKILL.md va file khoa skill ben trong 1 thu muc du an
function Get-ProjectSkillInventory([string]$ProjectDir) {
    $ProjectDir = $ProjectDir.TrimEnd('\')
    $skillsList   = New-Object System.Collections.Generic.List[object]
    $lockFiles    = New-Object System.Collections.Generic.List[string]
    $containerDirs = New-Object System.Collections.Generic.List[string]
    $agentMetaFiles = New-Object System.Collections.Generic.List[string]
    $seenPaths    = New-Object System.Collections.Generic.HashSet[string]([StringComparer]::OrdinalIgnoreCase)

    # 1) Cac thu muc chua skill chuan cua cac Agent (.agents, .agent, .claude, .cursor, .gemini, .codex, .windsurf, .github, .roo, .cline, skills)
    $skillHubRels = @(
        '.agents\skills',
        '.agent\skills',
        '.claude\skills',
        '.cursor\skills',
        '.gemini\skills',
        '.codex\skills',
        '.windsurf\skills',
        '.github\skills',
        '.roo\skills',
        '.cline\skills',
        'skills'
    )

    foreach ($hubRel in $skillHubRels) {
        $hubFull = Join-Path $ProjectDir $hubRel
        if (-not (Test-PathExistsSafe $hubFull)) { continue }
        [void]$containerDirs.Add($hubFull)

        $entries = @(Get-ChildItem -LiteralPath $hubFull -Force -ErrorAction SilentlyContinue)
        foreach ($e in $entries) {
            if ($seenPaths.Add($e.FullName)) {
                # Dem so SKILL.md con ben trong neu la goi skill da tang (vd vesviet-ai-architect, usap-ciso...)
                $subSkillMdCount = 0
                if ($e.PSIsContainer) {
                    $subSkillMdCount = @(Get-ChildItem -LiteralPath $e.FullName -Recurse -File -Force -Filter 'SKILL.md' -ErrorAction SilentlyContinue).Count
                }
                $stats = Measure-PathStats $e.FullName
                $skillsList.Add([pscustomobject]@{
                    Name        = $e.Name
                    SourceGroup = $hubRel
                    FullPath    = $e.FullName
                    RelPath     = $e.FullName.Substring($ProjectDir.Length + 1)
                    SubSkillMds = $subSkillMdCount
                    FileCount   = $stats.Files
                    Bytes       = $stats.Bytes
                })
            }
        }
    }

    # 2) Tim bat ky file SKILL.md don le nao nam ngoai cac thu muc hub o tren (bo qua node_modules, venv, .git, model_weight, local_storage, uploads, public)
    $skipTopDirs = @('node_modules', 'venv', '.git', 'local_storage')
    $skipSubDirs = @('node_modules', 'venv', '.git', '__pycache__', 'model_weight', 'local_storage', 'uploads', 'public', 'dist')
    $topDirs = @(Get-ChildItem -LiteralPath $ProjectDir -Directory -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -notin $skipTopDirs })

    foreach ($td in $topDirs) {
        $alreadyUnderHub = $false
        foreach ($hd in $containerDirs) {
            if ($td.FullName.StartsWith($hd, [StringComparison]::OrdinalIgnoreCase)) { $alreadyUnderHub = $true; break }
        }
        if ($alreadyUnderHub) { continue }

        $stack = New-Object System.Collections.Generic.Stack[string]
        $stack.Push($td.FullName)
        while ($stack.Count -gt 0) {
            $cur = $stack.Pop()
            $isCovered = $false
            foreach ($sp in $seenPaths) {
                if ($cur.Equals($sp, [StringComparison]::OrdinalIgnoreCase) -or $cur.StartsWith("$sp\", [StringComparison]::OrdinalIgnoreCase)) {
                    $isCovered = $true
                    break
                }
            }
            if ($isCovered) { continue }

            try {
                $mdFile = Join-Path $cur 'SKILL.md'
                if (Test-Path -LiteralPath $mdFile) {
                    if ($seenPaths.Add($cur)) {
                        $stats = Measure-PathStats $cur
                        $skillsList.Add([pscustomobject]@{
                            Name        = (Split-Path -Leaf $cur)
                            SourceGroup = 'Standalone SKILL.md'
                            FullPath    = $cur
                            RelPath     = $cur.Substring($ProjectDir.Length + 1)
                            SubSkillMds = 1
                            FileCount   = $stats.Files
                            Bytes       = $stats.Bytes
                        })
                    }
                    continue
                }

                foreach ($sd in (Get-ChildItem -LiteralPath $cur -Directory -Force -ErrorAction SilentlyContinue)) {
                    if ($sd.Name -in $skipSubDirs) { continue }
                    if (($sd.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { continue }
                    $stack.Push($sd.FullName)
                }
            } catch {}
        }
    }

    # Check SKILL.md ngay tai thu muc goc neu co
    $rootSkillMd = Join-Path $ProjectDir 'SKILL.md'
    if ((Test-Path -LiteralPath $rootSkillMd) -and $seenPaths.Add($rootSkillMd)) {
        $st = Measure-PathStats $rootSkillMd
        $skillsList.Add([pscustomobject]@{
            Name        = 'SKILL.md (root)'
            SourceGroup = 'Root'
            FullPath    = $rootSkillMd
            RelPath     = 'SKILL.md'
            SubSkillMds = 1
            FileCount   = 1
            Bytes       = $st.Bytes
        })
    }

    # 3) Cac file khoa & cau hinh danh muc skill (skills-lock.json, config\skills-lock.json, .skill-lock.json)
    $lockCandidates = @(
        'skills-lock.json',
        '.skills-lock.json',
        '.skill-lock.json',
        'config\skills-lock.json',
        '.agents\skills-lock.json',
        '.agent\skills-lock.json',
        '.claude\skills-lock.json'
    )
    foreach ($lc in $lockCandidates) {
        $lp = Join-Path $ProjectDir $lc
        if (Test-PathExistsSafe $lp) {
            $lockFiles.Add($lp)
        }
    }

    # Doc them ten cac skill khai bao trong skills-lock.json (de thong ke day du neu chi con trong lockfile)
    $lockDeclaredNames = New-Object System.Collections.Generic.List[string]
    foreach ($lf in $lockFiles) {
        try {
            $jsonObj = Get-Content -LiteralPath $lf -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($jsonObj -and $jsonObj.skills) {
                foreach ($prop in $jsonObj.skills.PSObject.Properties) {
                    if (-not $lockDeclaredNames.Contains($prop.Name)) {
                        $lockDeclaredNames.Add($prop.Name)
                    }
                }
            }
        } catch {}
    }

    # 4) Cac file bao cao / log khoi tao bo skill trong .agents (company-setup-report.md, company-log.md...)
    $agentsDir = Join-Path $ProjectDir '.agents'
    if (Test-PathExistsSafe $agentsDir) {
        foreach ($mf in (Get-ChildItem -LiteralPath $agentsDir -File -Force -ErrorAction SilentlyContinue)) {
            $agentMetaFiles.Add($mf.FullName)
        }
    }

    return [pscustomobject]@{
        ProjectDir        = $ProjectDir
        Skills            = $skillsList
        LockFiles         = $lockFiles
        LockDeclaredNames = $lockDeclaredNames
        ContainerDirs     = $containerDirs
        AgentMetaFiles    = $agentMetaFiles
    }
}

# ==============================================================================
# BUOC 0: PHAT HIEN THU MUC DU AN QK7 DATAHUB
# ==============================================================================
Write-Header "QK7 DATAHUB - TRINH GO TOAN BO SKILL AI KHOI DU AN (SACH 100%)"

$detectedProjects = New-Object System.Collections.Generic.List[string]
function Add-CandidateProject([string]$PathIn) {
    if ([string]::IsNullOrWhiteSpace($PathIn)) { return }
    $norm = $PathIn.Trim().Trim('"').TrimEnd('\')
    if (Test-Path -LiteralPath (Join-Path $norm 'backend\server.js')) {
        if (-not ($detectedProjects | Where-Object { $_ -ieq $norm })) { $detectedProjects.Add($norm) }
    } elseif (Test-Path -LiteralPath (Join-Path $norm 'qk7-datahub\backend\server.js')) {
        $sub = Join-Path $norm 'qk7-datahub'
        if (-not ($detectedProjects | Where-Object { $_ -ieq $sub })) { $detectedProjects.Add($sub) }
    }
}

if ($ArgPath) {
    Add-CandidateProject $ArgPath
    if ($detectedProjects.Count -eq 0) {
        Write-Fail "Khong tim thay du an QK7 DataHub hop le tai: $ArgPath"
        exit 1
    }
} else {
    if ($BatPath) {
        $batDir = Split-Path -Parent $BatPath
        Add-CandidateProject $batDir
        $parentDir = Split-Path -Parent $batDir
        if ($parentDir) { Add-CandidateProject $parentDir }
    }
    foreach ($drv in ([System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady })) {
        Add-CandidateProject (Join-Path $drv.Name 'qk7-datahub')
        Add-CandidateProject (Join-Path $drv.Name 'QK7_Migrate\qk7-datahub')
        foreach ($sub in (Get-ChildItem -LiteralPath $drv.Name -Directory -Force -ErrorAction SilentlyContinue)) {
            if ($sub.Name -in @('Windows', 'Program Files', 'Program Files (x86)', 'ProgramData', '$Recycle.Bin', 'System Volume Information', 'Recovery', 'Users')) { continue }
            Add-CandidateProject $sub.FullName
        }
    }
}

if ($detectedProjects.Count -eq 0) {
    Write-Fail "Khong tim thay thu muc du an qk7-datahub nao tren may nay."
    exit 1
}

$selectedProjects = New-Object System.Collections.Generic.List[string]
if ($ArgPath -or ($AutoMode -and $detectedProjects.Count -ge 1)) {
    $selectedProjects.Add($detectedProjects[0])
} elseif ($detectedProjects.Count -eq 1) {
    $selectedProjects.Add($detectedProjects[0])
} else {
    Write-Host ""
    Write-Host "  Phat hien $($detectedProjects.Count) thu muc du an QK7 DataHub tren may nay:" -ForegroundColor White
    for ($i = 0; $i -lt $detectedProjects.Count; $i++) {
        $invTmp = Get-ProjectSkillInventory $detectedProjects[$i]
        Write-Host ("    [{0}] {1}  (Hien co: {2} goi skill, {3} file lock)" -f ($i + 1), $detectedProjects[$i], $invTmp.Skills.Count, $invTmp.LockFiles.Count) -ForegroundColor Yellow
    }
    Write-Host "    [A] Go sach Skill tren TAT CA cac thu muc du an o tren" -ForegroundColor Cyan

    $pick = (Read-Host "  Chon du an can go skill [Enter = 1]").Trim()
    if ([string]::IsNullOrWhiteSpace($pick)) { $pick = '1' }
    if ($pick -ieq 'A') {
        foreach ($dp in $detectedProjects) { $selectedProjects.Add($dp) }
    } elseif ($pick -match '^\d+$' -and [int]$pick -ge 1 -and [int]$pick -le $detectedProjects.Count) {
        $selectedProjects.Add($detectedProjects[[int]$pick - 1])
    } else {
        Write-Fail "Lua chon khong hop le: $pick"
        exit 1
    }
}

# ==============================================================================
# BUOC 1: KIEM KE CHI TIET TOAN BO SKILL TRONG DU AN
# ==============================================================================
$inventories = New-Object System.Collections.Generic.List[object]
$grandTotalSkills = 0
$grandTotalLocks  = 0
$grandTotalBytes  = [double]0

foreach ($proj in $selectedProjects) {
    $inv = Get-ProjectSkillInventory $proj
    $inventories.Add($inv)
    $grandTotalSkills += $inv.Skills.Count
    $grandTotalLocks  += $inv.LockFiles.Count
    foreach ($sk in $inv.Skills) { $grandTotalBytes += $sk.Bytes }
    foreach ($lf in $inv.LockFiles) { $grandTotalBytes += (Measure-PathStats $lf).Bytes }
    foreach ($mf in $inv.AgentMetaFiles) { $grandTotalBytes += (Measure-PathStats $mf).Bytes }
}

if ($grandTotalSkills -eq 0 -and $grandTotalLocks -eq 0) {
    Write-Host ""
    foreach ($proj in $selectedProjects) {
        Write-Host "  [SACH 100%] Du an '$proj' hien KHONG CO bat ky skill nao!" -ForegroundColor Green
        Write-Host "              (0 thu muc skill, 0 file SKILL.md, 0 file skills-lock.json)" -ForegroundColor Green
    }
    Write-Host ""
    if (-not $AutoMode) { Read-Host "  Bam Enter de dong cua so" | Out-Null }
    exit 0
}

foreach ($inv in $inventories) {
    Write-Header "KIEM KE SKILL TAI: $($inv.ProjectDir)"
    Write-Info ("Phat hien: {0} goi skill truc tiep | {1} file khoa skill | Tong dung luong: {2}" -f $inv.Skills.Count, $inv.LockFiles.Count, (Format-Bytes $grandTotalBytes))
    if ($inv.LockDeclaredNames.Count -gt 0) {
        Write-Info ("Danh muc khai bao trong skills-lock.json: {0} skill ({1})" -f $inv.LockDeclaredNames.Count, (($inv.LockDeclaredNames | Select-Object -First 6) -join ', ') + $(if ($inv.LockDeclaredNames.Count -gt 6) { ', ...' } else { '' }))
    }
    Write-Host ""
    $idx = 0
    foreach ($sk in $inv.Skills) {
        $idx++
        $subNote = if ($sk.SubSkillMds -gt 1) { " [$($sk.SubSkillMds) SKILL.md]" } else { "" }
        Write-Host ("    {0,3}. [{1,-16}] {2,-32} ({3,5} file | {4}){5}" -f $idx, $sk.SourceGroup, $sk.Name, $sk.FileCount, (Format-Bytes $sk.Bytes), $subNote) -ForegroundColor Gray
    }
    foreach ($lf in $inv.LockFiles) {
        $relLf = $lf.Substring($inv.ProjectDir.Length + 1)
        Write-Host ("      +  [Lockfile        ] {0}" -f $relLf) -ForegroundColor DarkYellow
    }
}

if ($DryRun) {
    Write-Host ""
    Write-WarnMsg "[DRY-RUN] Che do xem truoc - Khong co file nao bi xoa."
    exit 0
}

if (-not $AutoMode) {
    Write-Host ""
    $confirm = (Read-Host "  Ban co chac chan muon GO TOAN BO 100% cac skill tren khoi du an khong? (Y/n)").Trim()
    if ($confirm -match '^(n|no)$') {
        Write-WarnMsg "Da huy thao tac go skill. Khong co thay doi nao duoc thuc hien."
        Read-Host "  Bam Enter de dong cua so" | Out-Null
        exit 0
    }
}

# ==============================================================================
# BUOC 2: TIEN HANH GO SACH 100% TOAN BO SKILL + LOCKFILE + THU MUC RONG
# ==============================================================================
$allFailed = New-Object System.Collections.Generic.List[string]

foreach ($inv in $inventories) {
    Write-Header "DANG GO TOAN BO SKILL KHOI: $($inv.ProjectDir)"
    $removedSkills = New-Object System.Collections.Generic.List[object]
    $removedExtras = New-Object System.Collections.Generic.List[string]

    $k = 0
    foreach ($sk in $inv.Skills) {
        $k++
        $ok = Remove-SkillTargetSafe $sk.FullPath
        if ($ok) {
            $removedSkills.Add($sk)
        } else {
            $allFailed.Add($sk.FullPath)
            Write-Fail "Khong the xoa: $($sk.RelPath)"
        }
    }

    # Xoa cac thu muc container skill (.agents\skills, .agent\skills, .claude\skills...)
    foreach ($cd in $inv.ContainerDirs) {
        if (Test-PathExistsSafe $cd) {
            if (Remove-SkillTargetSafe $cd) {
                $removedExtras.Add($cd.Substring($inv.ProjectDir.Length + 1))
            } else {
                $allFailed.Add($cd)
            }
        }
    }

    # Xoa cac file khoa skill (skills-lock.json, config\skills-lock.json)
    foreach ($lf in $inv.LockFiles) {
        $relLf = $lf.Substring($inv.ProjectDir.Length + 1)
        if (Remove-SkillTargetSafe $lf) {
            $removedExtras.Add($relLf)
        } else {
            $allFailed.Add($lf)
        }
    }

    # Xoa cac file log khoi tao skill trong .agents va don sach thu muc cha (.agent, .agents, .claude...) neu rong
    foreach ($mf in $inv.AgentMetaFiles) {
        $relMf = $mf.Substring($inv.ProjectDir.Length + 1)
        if (Remove-SkillTargetSafe $mf) {
            $removedExtras.Add($relMf)
        }
    }

    foreach ($agentWrapper in @('.agents', '.agent', '.claude', '.cursor', '.gemini', '.codex', '.windsurf', '.roo', '.cline')) {
        $awPath = Join-Path $inv.ProjectDir $agentWrapper
        if (Test-PathExistsSafe $awPath) {
            $remainingItems = @(Get-ChildItem -LiteralPath $awPath -Force -ErrorAction SilentlyContinue)
            if ($remainingItems.Count -eq 0) {
                if (Remove-SkillTargetSafe $awPath) {
                    $removedExtras.Add("$agentWrapper\ (thu muc rong)")
                }
            }
        }
    }

    # ==========================================================================
    # BUOC 3: BAO CAO DANH SACH SKILL DA GO & QUET XAC MINH SACH 100%
    # ==========================================================================
    Write-Host ""
    Write-Host "  DANH SACH TOAN BO CAC SKILL DA GO THANH CONG ($($removedSkills.Count) goi skill):" -ForegroundColor Green
    for ($i = 0; $i -lt $removedSkills.Count; $i++) {
        $item = $removedSkills[$i]
        Write-Host ("    [{0,2}] DA GO: {1,-32} (Nguon: {2})" -f ($i + 1), $item.Name, $item.RelPath) -ForegroundColor Green
    }
    if ($inv.LockDeclaredNames.Count -gt 0) {
        Write-Host ""
        Write-Host "  DANH MUC SKILL TRONG LOCKFILE DA GO ($($inv.LockDeclaredNames.Count) muc khai bao):" -ForegroundColor Green
        Write-Host ("    " + ($inv.LockDeclaredNames -join ', ')) -ForegroundColor DarkGreen
    }
    if ($removedExtras.Count -gt 0) {
        Write-Host ""
        Write-Host "  CAC FILE KHOA & THU MUC AGENT DA DON SACH:" -ForegroundColor Cyan
        foreach ($ex in $removedExtras) {
            Write-Host "    - $ex" -ForegroundColor Gray
        }
    }

    # Quet hau kiem 100% toan du an
    Write-Host ""
    Write-Info "Dang quet kiem tra lai toan bo du an de xac minh khong con sot skill nao..."
    $postInv = Get-ProjectSkillInventory $inv.ProjectDir
    $leftSkills = $postInv.Skills.Count
    $leftLocks  = $postInv.LockFiles.Count
    $leftDirs   = $postInv.ContainerDirs.Count

    if ($leftSkills -eq 0 -and $leftLocks -eq 0 -and $leftDirs -eq 0) {
        Write-Host ""
        Write-Host "========================================================================" -ForegroundColor Green
        Write-Host "  [HOAN TAT & XAC MINH SACH 100%]" -ForegroundColor Green
        Write-Host "  Du an      : $($inv.ProjectDir)" -ForegroundColor White
        Write-Host "  Da go bo   : $($removedSkills.Count) goi skill ($(Format-Bytes $grandTotalBytes) duoc giai phong)" -ForegroundColor Yellow
        Write-Host "  Kiem tra   : 0 thu muc skill | 0 file SKILL.md | 0 file skills-lock.json" -ForegroundColor Green
        Write-Host "  KET LUAN   : DA GO TOAN BO 100% SKILL O DU AN - KHONG CON SOT SKILL NAO!" -ForegroundColor Green
        Write-Host "========================================================================" -ForegroundColor Green
    } else {
        Write-Fail "Phat hien van con sot $leftSkills skill hoac $leftLocks file lock tai $($inv.ProjectDir)!"
        foreach ($ls in $postInv.Skills) { Write-Host "    - Con sot: $($ls.RelPath)" -ForegroundColor Red }
        foreach ($ll in $postInv.LockFiles) { Write-Host "    - Con sot: $ll" -ForegroundColor Red }
        $allFailed.Add($inv.ProjectDir)
    }
}

Write-Host ""
if (-not $AutoMode) {
    Read-Host "  Bam Enter de dong cua so" | Out-Null
}
if ($allFailed.Count -gt 0) { exit 2 }
exit 0
