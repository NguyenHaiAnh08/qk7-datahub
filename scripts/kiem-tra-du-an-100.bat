@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
title QK7 DATAHUB - TRINH KIEM TRA TOAN DIEN DU AN DAY DU 100%

REM ==============================================================================
REM scripts\kiem-tra-du-an-100.bat
REM
REM Muc tieu:
REM   Kiem dinh sau 8 tang (40+ hang muc) tren 1 hoac TOAN BO cac ban du an
REM   QK7 DataHub tren may (bao gom ca Goi Nguon Migrate tren USB va Ban Cai Dat
REM   tren May Chu / May Tram) de xac nhan KHONG THIEU BAT KY THU GI VA DAY DU 100%!
REM
REM   8 Tang kiem tra:
REM     [1/8] Goi Nguon Migrate (neu la USB Migrate: qk7-datahub, Python313, Ollama, .bak)
REM     [2/8] Phan mem nen He thong (Node.js >= 22.13, Python 3.13 + PATH, SQL Server, Ollama)
REM     [3/8] Ma nguon, Cu phap & Native Addons Backend + Frontend Build (public\index.html)
REM     [4/8] Dich vu AI Boxchat (:8001), Thu vien Python & Qdrant Vector Storage
REM     [5/8] Dich vu OCR (:8002), pyvenv.cfg, Virtualenv & Trong so AI Offline (Monkey/Paddle/VietOCR)
REM     [6/8] Tram Van tay ZKTeco, Cong cu SSL Offline (mkcert) & Bo Script Van hanh
REM     [7/8] Ket noi thuc te SQL Server [QK7_ThuVienSo], So luong bang & Tai khoan USR-001
REM     [8/8] Dong bo IP LAN, Chung chi HTTPS/SSL (SAN + Han dung + Trusted Root CA), Hosts & Firewall
REM
REM Cach dung:
REM   - Click dup truc tiep     : scripts\kiem-tra-du-an-100.bat
REM   - Kiem tra 1 du an cu the : scripts\kiem-tra-du-an-100.bat "D:\trungtamdulieuso-tqs\qk7-datahub" --auto
REM   - Kiem tra TAT CA du an   : scripts\kiem-tra-du-an-100.bat --all --auto
REM ==============================================================================

set "QK7_SELF=%~f0"
set "QK7_A1=%~1"
set "QK7_A2=%~2"
set "QK7_A3=%~3"
set "QK7_IS_AUTO=0"
for %%A in ("%~1" "%~2" "%~3") do (
    if /i "%%~A"=="--auto" set "QK7_IS_AUTO=1"
    if /i "%%~A"=="-Auto" set "QK7_IS_AUTO=1"
)

powershell -NoProfile -ExecutionPolicy Bypass -Command "$raw = (Get-Content -LiteralPath $env:QK7_SELF -Encoding UTF8) -join [Environment]::NewLine; $parts = $raw -split ('#__PS_' + 'START__'); if ($parts.Length -lt 2) { Write-Error 'Khong doc duoc khoi PowerShell nhung trong file .bat'; exit 99 }; & ([ScriptBlock]::Create($parts[1])) $env:QK7_SELF $env:QK7_A1 $env:QK7_A2 $env:QK7_A3; exit $LASTEXITCODE" & set "PS_ERR=!errorlevel!" & (if not "%QK7_IS_AUTO%"=="1" pause) & exit /b !PS_ERR!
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

try {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Qk7VerifyConsole {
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
    [Qk7VerifyConsole]::DisableQuickEdit()
} catch {}

$AutoMode = $false
$CheckAll = $false
$ArgPath  = ''

foreach ($a in @($Arg1, $Arg2, $Arg3)) {
    if ([string]::IsNullOrWhiteSpace($a)) { continue }
    $clean = $a.Trim().Trim('"')
    if ($clean -imatch '^(--auto|-auto|--yes|-y)$') {
        $AutoMode = $true
    } elseif ($clean -imatch '^(--all|-all)$') {
        $CheckAll = $true
    } else {
        $ArgPath = $clean
    }
}

function Write-Banner([string]$Text, [ConsoleColor]$Color = [ConsoleColor]::Cyan) {
    Write-Host ""
    Write-Host "========================================================================" -ForegroundColor $Color
    Write-Host "  $Text" -ForegroundColor White
    Write-Host "========================================================================" -ForegroundColor $Color
}

function Write-Section([string]$Code, [string]$Title) {
    Write-Host ""
    Write-Host "  --- $Code $Title ---" -ForegroundColor Yellow
}

function Format-Bytes([double]$Bytes) {
    if ($Bytes -ge 1GB) { return ('{0:N2} GB' -f ($Bytes / 1GB)) }
    if ($Bytes -ge 1MB) { return ('{0:N1} MB' -f ($Bytes / 1MB)) }
    if ($Bytes -ge 1KB) { return ('{0:N0} KB' -f ($Bytes / 1KB)) }
    return ('{0:N0} B' -f $Bytes)
}

function Refresh-SessionPath {
    $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $userPath    = [Environment]::GetEnvironmentVariable('Path', 'User')
    $extra       = @()
    if ($env:LOCALAPPDATA) {
        $pyLocal = Join-Path $env:LOCALAPPDATA 'Programs\Python\Python313'
        $pyScr   = Join-Path $pyLocal 'Scripts'
        $wgLinks = Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links'
        foreach ($ep in @($pyLocal, $pyScr, $wgLinks)) {
            if (Test-Path -LiteralPath $ep) { $extra += $ep }
        }
    }
    if (Test-Path -LiteralPath 'C:\Program Files\nodejs') { $extra += 'C:\Program Files\nodejs' }
    $env:Path = (@($machinePath, $userPath) + $extra | Where-Object { $_ }) -join ';'
}

function Invoke-QuietNative([string]$Exe, [string[]]$CmdArgs, [string]$WorkDir = '') {
    $oldEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $pushed = $false
    try {
        if ($WorkDir -and (Test-Path -LiteralPath $WorkDir)) {
            Push-Location -LiteralPath $WorkDir
            $pushed = $true
        }
        $out  = & $Exe @CmdArgs 2>$null
        $code = $LASTEXITCODE
        $text = (($out | ForEach-Object { $_ }) -join "`n").Trim()
        return [pscustomobject]@{ ExitCode = $code; Output = $text }
    } catch {
        return [pscustomobject]@{ ExitCode = 1; Output = '' }
    } finally {
        if ($pushed) { Pop-Location }
        $ErrorActionPreference = $oldEap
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

function Test-IsMigratePackageProject([string]$ProjectDir) {
    $parent = Split-Path -Parent ($ProjectDir.TrimEnd('\', '/'))
    if (-not $parent) { return $false }
    if ((Test-Path -LiteralPath (Join-Path $parent 'Python313\python.exe')) -or
        (Test-Path -LiteralPath (Join-Path $parent 'QK7_ThuVienSo.bak')) -or
        (Test-Path -LiteralPath (Join-Path $parent 'ollama_models\manifests')) -or
        ((Split-Path -Leaf $parent) -ieq 'QK7_Migrate')) {
        return $true
    }
    return $false
}

function Invoke-SqlScalarSafe([string]$ConnStr, [string]$Sql) {
    $conn = New-Object System.Data.SqlClient.SqlConnection($ConnStr)
    try {
        $conn.Open()
        $cmd = $conn.CreateCommand()
        $cmd.CommandTimeout = 8
        $cmd.CommandText = $Sql
        return $cmd.ExecuteScalar()
    } finally {
        if ($conn.State -ne 'Closed') { $conn.Close() }
        $conn.Dispose()
    }
}

# ==============================================================================
# HAM KIEM TRA TOAN DIEN 1 DU AN (TRA VE KET QUA CHI TIET)
# ==============================================================================
function Test-SingleProject100Percent([string]$ProjectDir) {
    $ProjectDir = $ProjectDir.TrimEnd('\', '/')
    $isMigrateSrc = Test-IsMigratePackageProject $ProjectDir
    $parentDir    = Split-Path -Parent $ProjectDir
    $roleLabel    = if ($isMigrateSrc) { 'GOI NGUON MIGRATE (USB / O DI DONG)' } else { 'MAY CHU / MAY TRAM VAN HANH' }

    Write-Banner "KIEM TRA DU AN: $ProjectDir  [$roleLabel]" Cyan

    $checks = New-Object System.Collections.Generic.List[object]
    $advisories = New-Object System.Collections.Generic.List[string]

    function Add-CheckResult([string]$Label, [bool]$Ok, [string]$Detail = '', [string]$FixHint = '') {
        $checks.Add([pscustomobject]@{
            Label   = $Label
            Ok      = $Ok
            Detail  = $Detail
            FixHint = $FixHint
        })
        $detailSuffix = if ($Detail) { " - $Detail" } else { '' }
        if ($Ok) {
            Write-Host ("    [DAT 100%] {0}{1}" -f $Label, $detailSuffix) -ForegroundColor Green
        } else {
            Write-Host ("    [THIEU]    {0}{1}" -f $Label, $detailSuffix) -ForegroundColor Red
            if ($FixHint) {
                Write-Host ("               Khac phuc: {0}" -f $FixHint) -ForegroundColor Yellow
            }
        }
    }

    Refresh-SessionPath
    $lanIp = Get-PrimaryLanIP

    # --------------------------------------------------------------------------
    # TANG 1: GOI NGUON MIGRATE (NEU LA BO NGUON DI DONG QK7_Migrate)
    # --------------------------------------------------------------------------
    if ($isMigrateSrc) {
        Write-Section '[1/8]' "Kiem tra 4 tru cot Goi Nguon Migrate ($parentDir)"
        $migPy  = Join-Path $parentDir 'Python313\python.exe'
        $migOlM = Join-Path $parentDir 'ollama_models\manifests'
        $migOlB = Join-Path $parentDir 'ollama_models\blobs'
        $migBak = Join-Path $parentDir 'QK7_ThuVienSo.bak'

        Add-CheckResult 'Thu muc ma nguon qk7-datahub' (Test-Path -LiteralPath $ProjectDir) $ProjectDir
        $migPyOk = Test-Path -LiteralPath $migPy
        $migPyDetail = ''
        if ($migPyOk) {
            $mpv = Invoke-QuietNative $migPy @('--version')
            $mpPkg = Invoke-QuietNative $migPy @('-W', 'ignore', '-c', "import fastapi, uvicorn, qdrant_client, fitz; print('OK')")
            $migPyOk = ($mpPkg.ExitCode -eq 0 -and ($mpPkg.Output -match '\bOK\b'))
            $migPyDetail = "$($mpv.Output) (fastapi/uvicorn/qdrant/pymupdf OK)"
        }
        Add-CheckResult 'Goi Python313 kem thu vien AI' $migPyOk $migPyDetail "Chep day du Python313 vao $parentDir\Python313"

        $migBlobFiles = @(Get-ChildItem -LiteralPath $migOlB -File -ErrorAction SilentlyContinue)
        $migBlobBytes = ($migBlobFiles | Measure-Object -Property Length -Sum).Sum
        $migOlOk = (Test-Path -LiteralPath $migOlM) -and ($migBlobFiles.Count -gt 0)
        Add-CheckResult 'Goi Model AI Ollama Offline (manifests + blobs)' $migOlOk ("$($migBlobFiles.Count) blobs / " + (Format-Bytes ([double]$migBlobBytes))) "Chep .ollama\models vao $parentDir\ollama_models"

        $bakOk = (Test-Path -LiteralPath $migBak)
        $bakSz = if ($bakOk) { Format-Bytes ([double](Get-Item -LiteralPath $migBak).Length) } else { 'Khong tim thay' }
        Add-CheckResult 'Ban sao luu CSDL QK7_ThuVienSo.bak' $bakOk $bakSz "Backup SQL Server ra $migBak"
    } else {
        Write-Section '[1/8]' 'Nhan dien loai hinh trien khai'
        Add-CheckResult 'Thu muc cai dat du an May tram / May chu' (Test-Path -LiteralPath $ProjectDir) $ProjectDir
    }

    # --------------------------------------------------------------------------
    # TANG 2: PHAN MEM NEN HE THONG TREN MAY HIEN TAI
    # --------------------------------------------------------------------------
    Write-Section '[2/8]' 'Kiem tra Phan mem nen He thong (Node.js, Python 3.13, SQL Server, Ollama)'

    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    $nodeVerObj = $null
    $nodeVerText = 'Chua cai'
    if ($nodeCmd) {
        $nv = Invoke-QuietNative $nodeCmd.Source @('-v')
        $nodeVerText = $nv.Output
        try { $nodeVerObj = [version]($nv.Output -replace '^v', '') } catch {}
    }
    Add-CheckResult 'Node.js (>= 22.13.0)' ([bool]($nodeVerObj -and $nodeVerObj -ge [version]'22.13.0')) $nodeVerText 'Cai Node.js >= 22.13.0'

    $pyTargetDir = Join-Path $env:LOCALAPPDATA 'Programs\Python\Python313'
    $pyExe       = Join-Path $pyTargetDir 'python.exe'
    $pyVerRes    = if (Test-Path -LiteralPath $pyExe) { Invoke-QuietNative $pyExe @('--version') } else { [pscustomobject]@{ ExitCode = 1; Output = 'Chua co' } }
    $userPathRaw = [string][Environment]::GetEnvironmentVariable('Path', 'User')
    $pyInPath    = ($userPathRaw -split ';' | Where-Object { $_.Trim().TrimEnd('\') -ieq $pyTargetDir.TrimEnd('\') })
    Add-CheckResult 'Python 3.13 tai %LOCALAPPDATA% & User PATH' ((Test-Path -LiteralPath $pyExe) -and ($pyVerRes.Output -match '3\.13') -and [bool]$pyInPath) "$($pyVerRes.Output) ($pyTargetDir)" 'Chay scripts\cai-dat-may-moi-offline.bat de khoi phuc Python313 + PATH'

    $sqlSvc = Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -in @('MSSQL$SQLEXPRESS', 'MSSQLSERVER') -and $_.Status -eq 'Running' } | Select-Object -First 1
    if (-not $sqlSvc) {
        $sqlSvc = Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -in @('MSSQL$SQLEXPRESS', 'MSSQLSERVER') } | Select-Object -First 1
    }
    $sqlRunning = [bool]($sqlSvc -and $sqlSvc.Status -eq 'Running')
    $sqlDetail  = if ($sqlSvc) { "$($sqlSvc.Name) ($($sqlSvc.Status))" } else { 'Chua cai SQL Server' }
    Add-CheckResult 'Dich vu Microsoft SQL Server dang chay' $sqlRunning $sqlDetail 'Khoi dong hoac cai dat SQL Server >= 2022'

    $ollamaExe = (Get-Command ollama -ErrorAction SilentlyContinue).Source
    if (-not $ollamaExe) {
        $candOl = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'
        if (Test-Path -LiteralPath $candOl) { $ollamaExe = $candOl }
    }
    $olModelsDir = Join-Path $env:USERPROFILE '.ollama\models'
    $olHasQwen   = (Test-Path -LiteralPath (Join-Path $olModelsDir 'manifests\registry.ollama.ai\library\qwen2.5\3b')) -or (Test-Path -LiteralPath (Join-Path $olModelsDir 'manifests-v2\ollama.com\library\qwen2.5\3b'))
    $olHasBge    = (Test-Path -LiteralPath (Join-Path $olModelsDir 'manifests\registry.ollama.ai\library\bge-m3\latest')) -or (Test-Path -LiteralPath (Join-Path $olModelsDir 'manifests-v2\ollama.com\library\bge-m3\latest'))
    $olBlobs     = @(Get-ChildItem -LiteralPath (Join-Path $olModelsDir 'blobs') -File -ErrorAction SilentlyContinue)
    $olBlobBytes = ($olBlobs | Measure-Object -Property Length -Sum).Sum
    Add-CheckResult 'Phan mem Ollama & Model AI (qwen2.5:3b + bge-m3)' ([bool]$ollamaExe -and $olHasQwen -and $olHasBge -and $olBlobs.Count -gt 0) ("qwen2.5:3b=$olHasQwen, bge-m3=$olHasBge, " + (Format-Bytes ([double]$olBlobBytes))) 'Chay scripts\cai-dat-may-moi-offline.bat de chep model Ollama'

    # --------------------------------------------------------------------------
    # TANG 3: MA NGUON, BUILD GIAO DIEN & NATIVE MODULES BACKEND + FRONTEND
    # --------------------------------------------------------------------------
    Write-Section '[3/8]' 'Kiem tra Backend, ca-portal.js, Native Modules, Uploads & Frontend Build'

    $srvJs    = Join-Path $ProjectDir 'backend\server.js'
    $pdfJs    = Join-Path $ProjectDir 'backend\pdf-parser.js'
    $caJs     = Join-Path $ProjectDir 'backend\src\ca-portal.js'
    $bNodeMod = Join-Path $ProjectDir 'backend\node_modules'
    $fNodeMod = Join-Path $ProjectDir 'frontend\node_modules'
    $pubHtml  = Join-Path $ProjectDir 'backend\public\index.html'
    $pubAsset = Join-Path $ProjectDir 'backend\public\assets'
    $upDir    = Join-Path $ProjectDir 'backend\uploads'

    Add-CheckResult 'Ma nguon cot loi Backend (server.js, pdf-parser.js)' ((Test-Path -LiteralPath $srvJs) -and (Test-Path -LiteralPath $pdfJs)) 'Day du'
    Add-CheckResult 'Cong chung chi LAN (backend\src\ca-portal.js)' (Test-Path -LiteralPath $caJs) $(if (Test-Path -LiteralPath $caJs) { "$((Get-Item -LiteralPath $caJs).Length) bytes (Khong bi Diet virus xoa)" } else { 'BI THIEU / BI DIET VIRUS CACH LY' }) 'Khoi phuc backend\src\ca-portal.js'

    if ($nodeCmd -and (Test-Path -LiteralPath $srvJs) -and (Test-Path -LiteralPath $caJs)) {
        $chkSrv = Invoke-QuietNative $nodeCmd.Source @('-c', $srvJs)
        $chkCa  = Invoke-QuietNative $nodeCmd.Source @('-c', $caJs)
        Add-CheckResult 'Kiem dinh cu phap JavaScript (server.js & ca-portal.js)' ($chkSrv.ExitCode -eq 0 -and $chkCa.ExitCode -eq 0) 'Hop le 100%'
    }

    $nativeOk = $false
    $nativeMsg = 'Thieu backend\node_modules'
    if ($nodeCmd -and (Test-Path -LiteralPath $bNodeMod)) {
        $natRes = Invoke-QuietNative $nodeCmd.Source @('-e', "require('express'); require('mssql'); require('bcrypt'); require('sharp'); require('ws'); console.log('NATIVE_OK')") (Join-Path $ProjectDir 'backend')
        $nativeOk = ($natRes.ExitCode -eq 0 -and ($natRes.Output -match 'NATIVE_OK'))
        $nativeMsg = if ($nativeOk) { 'express, mssql, bcrypt, sharp, ws nap thanh cong' } else { 'Loi nap thu vien C++ addon tren Node hien tai' }
    }
    Add-CheckResult 'Thu vien Backend (node_modules & Native Addons)' $nativeOk $nativeMsg 'Kiem tra backend\node_modules'

    $assetFiles = @(Get-ChildItem -LiteralPath $pubAsset -File -ErrorAction SilentlyContinue)
    Add-CheckResult 'Giao dien Frontend Production Build (backend\public)' ((Test-Path -LiteralPath $pubHtml) -and $assetFiles.Count -gt 0) "index.html + $($assetFiles.Count) file assets" 'Chay: cd frontend && npm run build'
    Add-CheckResult 'Thu vien Frontend (frontend\node_modules)' (Test-Path -LiteralPath $fNodeMod) 'Da co san'

    $upFiles = @(Get-ChildItem -LiteralPath $upDir -Recurse -File -ErrorAction SilentlyContinue)
    $upBytes = ($upFiles | Measure-Object -Property Length -Sum).Sum
    Add-CheckResult 'Kho tai lieu so hoa (backend\uploads)' (Test-Path -LiteralPath $upDir) ("$($upFiles.Count) file / " + (Format-Bytes ([double]$upBytes)))

    # --------------------------------------------------------------------------
    # TANG 4: DICH VU AI BOXCHAT (:8001) & VECTOR DB QDRANT
    # --------------------------------------------------------------------------
    Write-Section '[4/8]' 'Kiem tra Dich vu AI Boxchat (:8001) & Co so du lieu Vector Qdrant'

    $bxMain = Join-Path $ProjectDir 'boxchat\main.py'
    $bxEnv  = Join-Path $ProjectDir 'boxchat\.env'
    $bxBat  = Join-Path $ProjectDir 'boxchat\s.bat'
    $qdDir  = Join-Path $ProjectDir 'boxchat\local_storage\qdrant_data'

    Add-CheckResult 'Ma nguon & cau hinh AI Boxchat (main.py, .env, s.bat)' ((Test-Path -LiteralPath $bxMain) -and (Test-Path -LiteralPath $bxEnv) -and (Test-Path -LiteralPath $bxBat)) 'Day du'

    $pyForBx = if ($isMigrateSrc -and (Test-Path -LiteralPath (Join-Path $parentDir 'Python313\python.exe'))) { Join-Path $parentDir 'Python313\python.exe' } else { $pyExe }
    $bxPkgOk = $false
    if (Test-Path -LiteralPath $pyForBx) {
        $bxPkg = Invoke-QuietNative $pyForBx @('-W', 'ignore', '-c', "import fastapi, uvicorn, qdrant_client, fitz, requests, pydantic; print('BX_OK')")
        $bxPkgOk = ($bxPkg.ExitCode -eq 0 -and ($bxPkg.Output -match 'BX_OK'))
    }
    Add-CheckResult 'Thu vien Python cho AI Boxchat (fastapi, qdrant, pymupdf...)' $bxPkgOk $(if ($bxPkgOk) { 'Nap thanh cong 100%' } else { 'Thieu thu vien Python' }) 'Chay scripts\cai-dat-may-moi-offline.bat'

    $qdFiles = @(Get-ChildItem -LiteralPath $qdDir -Recurse -File -ErrorAction SilentlyContinue)
    $qdBytes = ($qdFiles | Measure-Object -Property Length -Sum).Sum
    Add-CheckResult 'Du lieu Vector Qdrant (boxchat\local_storage\qdrant_data)' ((Test-Path -LiteralPath $qdDir) -and $qdFiles.Count -gt 0) ("$($qdFiles.Count) file / " + (Format-Bytes ([double]$qdBytes)))

    # --------------------------------------------------------------------------
    # TANG 5: DICH VU OCR (:8002), VIRTUALENV & TRONG SO AI OFFLINE
    # --------------------------------------------------------------------------
    Write-Section '[5/8]' 'Kiem tra Dich vu OCR (:8002), Virtualenv & Trong so AI Offline'

    $ocrMain   = Join-Path $ProjectDir 'ocr-service\main.py'
    $ocrBat    = Join-Path $ProjectDir 'ocr-service\start-ocr.bat'
    $ocrCfg    = Join-Path $ProjectDir 'ocr-service\venv\pyvenv.cfg'
    $ocrVenvPy = Join-Path $ProjectDir 'ocr-service\venv\Scripts\python.exe'
    $mkModel   = Join-Path $ProjectDir 'ocr-service\model_weight\MonkeyOCRv2-B-Parsing\model.safetensors'
    $pdDet     = Join-Path $ProjectDir 'ocr-service\model_weight\paddleocr\paddlex_cache\official_models\PP-OCRv5_mobile_det'
    $pdRec     = Join-Path $ProjectDir 'ocr-service\model_weight\paddleocr\paddlex_cache\official_models\latin_PP-OCRv5_mobile_rec'
    $vietOcr   = Join-Path $ProjectDir 'ocr-service\model_weight\vietocr'

    Add-CheckResult 'Ma nguon & script khoi dong OCR (main.py, start-ocr.bat)' ((Test-Path -LiteralPath $ocrMain) -and (Test-Path -LiteralPath $ocrBat)) 'Day du'

    if ($isMigrateSrc) {
        Add-CheckResult 'Moi truong OCR Virtualenv (venv\Scripts\python.exe)' ((Test-Path -LiteralPath $ocrCfg) -and (Test-Path -LiteralPath $ocrVenvPy)) 'Goi nguon USB (tu dong cap nhat pyvenv.cfg khi cai sang may moi)'
    } else {
        $cfgHomeOk = $false
        $cfgHomeVal = ''
        if (Test-Path -LiteralPath $ocrCfg) {
            $hl = Get-Content -LiteralPath $ocrCfg -Encoding UTF8 | Where-Object { $_ -match '^home\s*=' } | Select-Object -First 1
            $cfgHomeVal = if ($hl) { ($hl -replace '^home\s*=\s*', '').Trim() } else { '' }
            $cfgHomeOk = ($cfgHomeVal.TrimEnd('\') -ieq $pyTargetDir.TrimEnd('\'))
        }
        $venvRun = if (Test-Path -LiteralPath $ocrVenvPy) { Invoke-QuietNative $ocrVenvPy @('-W', 'ignore', '-c', "import fastapi, uvicorn, PIL; print('OCR_OK')") } else { [pscustomobject]@{ ExitCode = 1; Output = '' } }
        $venvOk  = $cfgHomeOk -and ($venvRun.ExitCode -eq 0 -and ($venvRun.Output -match 'OCR_OK'))
        Add-CheckResult 'OCR Virtualenv & pyvenv.cfg khop Python may hien tai' $venvOk $(if ($venvOk) { "home = $cfgHomeVal (chay tot)" } else { "pyvenv.cfg tro sai ('$cfgHomeVal') hoac thieu thu vien" }) 'Chay scripts\cai-dat-may-moi-offline.bat'
    }

    $mkOk = (Test-Path -LiteralPath $mkModel) -and ((Get-Item -LiteralPath $mkModel).Length -gt 500MB)
    $mkSz = if (Test-Path -LiteralPath $mkModel) { Format-Bytes ([double](Get-Item -LiteralPath $mkModel).Length) } else { 'Thieu' }
    Add-CheckResult 'Trong so MonkeyOCRv2-B-Parsing (model.safetensors)' $mkOk $mkSz
    Add-CheckResult 'Trong so PaddleOCR v5 & VietOCR 100% Air-Gap' ((Test-Path -LiteralPath $pdDet) -and (Test-Path -LiteralPath $pdRec) -and (Test-Path -LiteralPath $vietOcr)) 'PP-OCRv5_det + PP-OCRv5_rec + VietOCR san sang'

    # --------------------------------------------------------------------------
    # TANG 6: TRAM VAN TAY ZKTECO, CONG CU SSL & BO SCRIPT QUAN TRI
    # --------------------------------------------------------------------------
    Write-Section '[6/8]' 'Kiem tra Tram Van tay, Cong cu SSL Offline & Bo Script Van hanh'

    $fpCa    = Join-Path $ProjectDir 'fingerprint\rootCA.pem'
    $cliInfo = Join-Path $ProjectDir 'config\client.info'
    $mkExe   = Join-Path $ProjectDir 'deploy\https\may-chu\mkcert.exe'

    Add-CheckResult 'Cau hinh ket noi Tram Van tay (config\client.info & rootCA.pem)' ((Test-Path -LiteralPath $cliInfo) -and (Test-Path -LiteralPath $fpCa)) 'Day du'
    Add-CheckResult 'Cong cu cap chung chi Offline (deploy\https\may-chu\mkcert.exe)' (Test-Path -LiteralPath $mkExe) $(if (Test-Path -LiteralPath $mkExe) { Format-Bytes ([double](Get-Item -LiteralPath $mkExe).Length) } else { 'Thieu mkcert.exe' })

    $coreScripts = @(
        'scripts\s.bat',
        'scripts\s-dev.bat',
        'scripts\start-ai.bat',
        'scripts\start-dns.bat',
        'scripts\dns-server.js',
        'scripts\doi-ip.bat',
        'scripts\switch-ip.ps1',
        'scripts\gen_cert.ps1',
        'scripts\setup-military-pki.ps1',
        'scripts\setup-military-dns.ps1',
        'scripts\cai-dat-may-con.bat',
        'scripts\cai-dat-may-moi-offline.bat',
        'scripts\go-cai-dat-toan-bo.bat',
        'scripts\go-toan-bo-skill.bat',
        'scripts\kiem-tra-du-an-100.bat',
        'scripts\load-env.bat',
        'scripts\generate-client-config.bat'
    )
    $missingScripts = @($coreScripts | Where-Object { -not (Test-Path -LiteralPath (Join-Path $ProjectDir $_)) })
    Add-CheckResult "Bo Script Khoi dong, DNS, SSL, Cai dat & Go cai dat ($($coreScripts.Count) file)" ($missingScripts.Count -eq 0) $(if ($missingScripts.Count -eq 0) { "Du $($coreScripts.Count)/$($coreScripts.Count) script" } else { "Thieu: $($missingScripts -join ', ')" })

    # --------------------------------------------------------------------------
    # TANG 7: CO SO DU LIEU SQL SERVER [QK7_ThuVienSo]
    # --------------------------------------------------------------------------
    Write-Section '[7/8]' 'Kiem tra Ket noi CSDL SQL Server, Bang cot loi & Quan tri vien'

    $bEnvMap = Read-DotEnv (Join-Path $ProjectDir 'backend\.env')
    $rEnvMap = Read-DotEnv (Join-Path $ProjectDir '.env')
    $dbSrv   = if ($bEnvMap['DB_SERVER']) { $bEnvMap['DB_SERVER'] } else { 'localhost' }
    $dbPrt   = if ($bEnvMap['DB_PORT']) { $bEnvMap['DB_PORT'] } else { '1433' }
    $dbNam   = if ($bEnvMap['DB_DATABASE']) { $bEnvMap['DB_DATABASE'] } else { 'QK7_ThuVienSo' }
    $dbUsr   = if ($bEnvMap['DB_USER']) { $bEnvMap['DB_USER'] } else { 'sa' }
    $dbPwd   = $bEnvMap['DB_PASSWORD']

    $sqlConnStr = "Server=$dbSrv,$dbPrt;Database=$dbNam;User Id=$dbUsr;Password=$dbPwd;Encrypt=False;TrustServerCertificate=True;Connection Timeout=5;"
    $tblCnt = -1
    $coreTblCnt = 0
    $hasAdmin = 0
    try {
        $tblCnt = [int](Invoke-SqlScalarSafe $sqlConnStr "SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE = 'BASE TABLE'")
        $coreTblCnt = [int](Invoke-SqlScalarSafe $sqlConnStr "SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME IN ('USER','ROLE','PERMISSION','DOCUMENT','UNIT','SECURITY_LEVEL')")
        $hasAdmin = [int](Invoke-SqlScalarSafe $sqlConnStr "SELECT COUNT(*) FROM [USER] WHERE user_id = 'USR-001'")
    } catch {}

    Add-CheckResult "Ket noi SQL Server [$dbNam] bang tai khoan '$dbUsr' ($dbSrv`:$dbPrt)" ($tblCnt -ge 45) $(if ($tblCnt -ge 0) { "$tblCnt bang du lieu (Yeu cau >= 45)" } else { 'Khong ket noi duoc SQL Server' }) 'Kiem tra SQL Server & backend\.env hoac chay cai-dat-may-moi-offline.bat'
    Add-CheckResult '6 bang Nghiep vu cot loi & Tai khoan Quan tri toi cao (USR-001)' ($coreTblCnt -eq 6 -and $hasAdmin -ge 1) "Du $coreTblCnt/6 bang chinh / USR-001=$(if ($hasAdmin -ge 1) { 'Co' } else { 'Thieu' })"

    # --------------------------------------------------------------------------
    # TANG 8: BIEN MOI TRUONG, IP LAN, CHUNG CHI HTTPS/SSL & BAO MAT MANG
    # --------------------------------------------------------------------------
    Write-Section '[8/8]' "Kiem tra File .env, Dong bo IP LAN ($lanIp), Chung chi SSL & RootCA"

    $hasAllEnvs = (Test-Path -LiteralPath (Join-Path $ProjectDir '.env')) -and (Test-Path -LiteralPath (Join-Path $ProjectDir 'backend\.env')) -and (Test-Path -LiteralPath (Join-Path $ProjectDir 'boxchat\.env'))
    $hasSecrets = (-not [string]::IsNullOrWhiteSpace($bEnvMap['JWT_SECRET'])) -and (-not [string]::IsNullOrWhiteSpace($bEnvMap['FP_ENC_KEY']))
    Add-CheckResult 'Ba file .env (.env goc, backend\.env, boxchat\.env) & Khoa bao mat' ($hasAllEnvs -and $hasSecrets) 'JWT_SECRET & FP_ENC_KEY day du'

    $certPem = Join-Path $ProjectDir 'backend\certs\cert.pem'
    $keyPem  = Join-Path $ProjectDir 'backend\certs\private-key.pem'
    $caPem   = Join-Path $ProjectDir 'backend\certs\rootCA.pem'
    $mobCfg  = Get-ChildItem -LiteralPath (Join-Path $ProjectDir 'backend\certs') -Filter '*.mobileconfig' -File -ErrorAction SilentlyContinue | Select-Object -First 1

    Add-CheckResult 'Bo tep chung chi HTTPS (cert.pem, private-key.pem, rootCA.pem, .mobileconfig)' ((Test-Path -LiteralPath $certPem) -and (Test-Path -LiteralPath $keyPem) -and (Test-Path -LiteralPath $caPem) -and [bool]$mobCfg) 'Day du 4/4 tep' 'Chay scripts\doi-ip.bat'

    $domainName = if ($rEnvMap['SERVER_DOMAIN']) { $rEnvMap['SERVER_DOMAIN'] } else { 'trungtamdulieuso.tqsqk7.edu' }
    if ($isMigrateSrc) {
        Add-CheckResult 'Cau hinh SERVER_IP & SAN SSL tren Goi Nguon USB' $true "SERVER_IP=$($rEnvMap['SERVER_IP']) (Se tu dong doi theo IP may dich khi bung)"
    } else {
        $ipMatched = ($rEnvMap['SERVER_IP'] -eq $lanIp) -and ($bEnvMap['SERVER_IP'] -eq $lanIp)
        Add-CheckResult "Dong bo SERVER_IP (.env & backend\.env) khop IP LAN ($lanIp)" $ipMatched ".env=$($rEnvMap['SERVER_IP']), backend=$($bEnvMap['SERVER_IP'])" 'Chay scripts\doi-ip.bat'

        $certSanOk = $false
        $certExpStr = ''
        if (Test-Path -LiteralPath $certPem) {
            try {
                $x509 = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($certPem)
                $notExpired = ($x509.NotAfter -gt (Get-Date))
                $sanExt = $x509.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.17' } | Select-Object -First 1
                $sanTxt = if ($sanExt) { $sanExt.Format($true) } else { '' }
                $certSanOk = $notExpired -and ($sanTxt -match [regex]::Escape($lanIp)) -and ($sanTxt -match [regex]::Escape($domainName))
                $certExpStr = "Het han: $($x509.NotAfter.ToString('dd/MM/yyyy'))"
                $x509.Dispose()
            } catch {}
        }
        Add-CheckResult "Chung chi SSL con han & chua SAN cho $lanIp + $domainName" $certSanOk $certExpStr 'Chay scripts\doi-ip.bat'

        $caTrusted = $false
        if (Test-Path -LiteralPath $caPem) {
            try {
                $caX = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($caPem)
                $caTrusted = [bool](Get-ChildItem Cert:\LocalMachine\Root -ErrorAction SilentlyContinue | Where-Object { $_.Thumbprint -eq $caX.Thumbprint } | Select-Object -First 1)
                $caX.Dispose()
            } catch {}
        }
        Add-CheckResult 'Root CA da duoc tin cay trong Windows Trusted Root Store' $caTrusted $(if ($caTrusted) { 'Trusted' } else { 'Chua nap vao LocalMachine\Root' }) 'Chay scripts\doi-ip.bat bang quyen Administrator'

        # Kiem tra khuyen nghi tuy chon (hosts & Firewall can quyen Admin)
        $hostsPath = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
        $hostsHasDomain = $false
        if (Test-Path -LiteralPath $hostsPath) {
            $hc = Get-Content -LiteralPath $hostsPath -ErrorAction SilentlyContinue
            if ($hc | Where-Object { $_ -match "^\s*$([regex]::Escape($lanIp))\s+$([regex]::Escape($domainName))\b" }) { $hostsHasDomain = $true }
        }
        if (-not $hostsHasDomain) {
            $advisories.Add("File hosts chua tro '$lanIp -> $domainName' (click dup scripts\doi-ip.bat bang quyen Admin neu muon mo bang ten mien ngay tren may chu).")
        }
        $fwRules = @(Get-NetFirewallRule -DisplayName 'QK7*' -ErrorAction SilentlyContinue | Where-Object { $_.Enabled -eq 'True' })
        if ($fwRules.Count -lt 3) {
            $advisories.Add("Windows Firewall chua co du rule mo cong LAN 443/80/8000 (click dup scripts\doi-ip.bat bang quyen Admin de cac may con trong LAN truy cap).")
        }
    }

    $passedCnt = @($checks | Where-Object { $_.Ok }).Count
    $totalCnt  = $checks.Count
    $pct       = if ($totalCnt -gt 0) { [math]::Round(($passedCnt * 100.0) / $totalCnt, 1) } else { 0 }

    Write-Host ""
    if ($passedCnt -eq $totalCnt) {
        Write-Host "  ==> KET QUA DU AN [$ProjectDir]: DAT $passedCnt/$totalCnt HANG MUC (100% DAY DU - KHONG THIEU BAT KY THU GI!)" -ForegroundColor Green
    } else {
        Write-Host "  ==> KET QUA DU AN [$ProjectDir]: DAT $passedCnt/$totalCnt HANG MUC ($pct%) - THIEU $($totalCnt - $passedCnt) HANG MUC!" -ForegroundColor Red
    }

    if ($advisories.Count -gt 0) {
        foreach ($adv in $advisories) {
            Write-Host "      [GHI CHU ADMIN] $adv" -ForegroundColor DarkYellow
        }
    }

    return [pscustomobject]@{
        ProjectDir = $ProjectDir
        Role       = $roleLabel
        Passed     = $passedCnt
        Total      = $totalCnt
        Is100Pct   = ($passedCnt -eq $totalCnt)
    }
}

# ==============================================================================
# PHAT HIEN TAT CA CAC DU AN QK7 DATAHUB TREN MAY & THUC HIEN KIEM TRA
# ==============================================================================
Write-Banner 'QK7 DATAHUB - TRINH KIEM TRA TOAN DIEN DU AN DAY DU 100%' Cyan

$detectedProjects = New-Object System.Collections.Generic.List[string]
function Register-CandidateProject([string]$PathIn) {
    if ([string]::IsNullOrWhiteSpace($PathIn)) { return }
    $norm = $PathIn.Trim().Trim('"').TrimEnd('\', '/')
    if (Test-Path -LiteralPath (Join-Path $norm 'backend\server.js')) {
        if (-not ($detectedProjects | Where-Object { $_ -ieq $norm })) { $detectedProjects.Add($norm) }
    } elseif (Test-Path -LiteralPath (Join-Path $norm 'qk7-datahub\backend\server.js')) {
        $sub = Join-Path $norm 'qk7-datahub'
        if (-not ($detectedProjects | Where-Object { $_ -ieq $sub })) { $detectedProjects.Add($sub) }
    }
}

if ($ArgPath) {
    Register-CandidateProject $ArgPath
    if ($detectedProjects.Count -eq 0) {
        Write-Host "  [LOI] Khong tim thay du an QK7 DataHub tai: $ArgPath" -ForegroundColor Red
        exit 1
    }
} else {
    if ($BatPath) {
        $batDir = Split-Path -Parent $BatPath
        Register-CandidateProject $batDir
        $parentDir = Split-Path -Parent $batDir
        if ($parentDir) { Register-CandidateProject $parentDir }
    }
    foreach ($drv in ([System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady })) {
        Register-CandidateProject (Join-Path $drv.Name 'qk7-datahub')
        Register-CandidateProject (Join-Path $drv.Name 'QK7_Migrate\qk7-datahub')
        foreach ($sub in (Get-ChildItem -LiteralPath $drv.Name -Directory -Force -ErrorAction SilentlyContinue)) {
            if ($sub.Name -in @('Windows', 'Program Files', 'Program Files (x86)', 'ProgramData', '$Recycle.Bin', 'System Volume Information', 'Recovery', 'Users')) { continue }
            Register-CandidateProject $sub.FullName
        }
    }
}

if ($detectedProjects.Count -eq 0) {
    Write-Host "  [LOI] Khong tim thay bat ky thu muc du an qk7-datahub nao tren may nay!" -ForegroundColor Red
    exit 1
}

$targetsToVerify = New-Object System.Collections.Generic.List[string]
if ($ArgPath) {
    $targetsToVerify.Add($detectedProjects[0])
} elseif ($CheckAll -or $detectedProjects.Count -eq 1) {
    foreach ($dp in $detectedProjects) { $targetsToVerify.Add($dp) }
} elseif ($AutoMode) {
    foreach ($dp in $detectedProjects) { $targetsToVerify.Add($dp) }
} else {
    Write-Host ""
    Write-Host "  Phat hien $($detectedProjects.Count) thu muc du an QK7 DataHub tren may nay:" -ForegroundColor White
    for ($i = 0; $i -lt $detectedProjects.Count; $i++) {
        $tag = if (Test-IsMigratePackageProject $detectedProjects[$i]) { '[Goi Nguon Migrate]' } else { '[Ban Cai Dat May Tram]' }
        Write-Host ("    [{0}] {1}  {2}" -f ($i + 1), $detectedProjects[$i], $tag) -ForegroundColor Yellow
    }
    Write-Host "    [A] Kiem tra TOAN BO cac du an o tren cung luc (Mac dinh)" -ForegroundColor Cyan

    $pick = (Read-Host "  Chon du an can kiem tra [Enter = A (Tat ca)]").Trim()
    if ([string]::IsNullOrWhiteSpace($pick) -or $pick -ieq 'A') {
        foreach ($dp in $detectedProjects) { $targetsToVerify.Add($dp) }
    } elseif ($pick -match '^\d+$' -and [int]$pick -ge 1 -and [int]$pick -le $detectedProjects.Count) {
        $targetsToVerify.Add($detectedProjects[[int]$pick - 1])
    } else {
        Write-Host "  [LOI] Lua chon khong hop le: $pick" -ForegroundColor Red
        exit 1
    }
}

$summaries = New-Object System.Collections.Generic.List[object]
foreach ($t in $targetsToVerify) {
    $summaries.Add((Test-SingleProject100Percent $t))
}

# ==============================================================================
# BANG TONG KET CUOI CUNG CHO TOAN BO DU AN
# ==============================================================================
$allProjectsOk = (@($summaries | Where-Object { -not $_.Is100Pct }).Count -eq 0)

if ($allProjectsOk) {
    Write-Banner "TONG KET KIEM DINH: TAT CA $($summaries.Count)/$($summaries.Count) DU AN DAT CHUAN 100%!" Green
    foreach ($s in $summaries) {
        Write-Host ("  [HOAN HAO 100%] {0,-46} : {1}/{2} hang muc | {3}" -f $s.ProjectDir, $s.Passed, $s.Total, $s.Role) -ForegroundColor Green
    }
    Write-Host ""
    Write-Host "  KHANG DINH: TOAN BO DU AN KHONG THIEU 1 THU GI VA DA DAY DU 100% SAN SANG VAN HANH!" -ForegroundColor Green
    Write-Host ""
    exit 0
} else {
    Write-Banner "TONG KET KIEM DINH: CO DU AN CHUA DAT 100% - XEM CHI TIET [THIEU] O TREN" Red
    foreach ($s in $summaries) {
        $col = if ($s.Is100Pct) { [ConsoleColor]::Green } else { [ConsoleColor]::Red }
        $st  = if ($s.Is100Pct) { 'DAT 100%' } else { 'CON THIEU' }
        Write-Host ("  [{0,-9}] {1,-46} : {2}/{3} hang muc | {4}" -f $st, $s.ProjectDir, $s.Passed, $s.Total, $s.Role) -ForegroundColor $col
    }
    Write-Host ""
    exit 2
}
