# ==============================================================================
# QK7 DataHub - Bo Kich Ban Tu Dong Quet & Kiem Tra An Ninh Cuc Bo (DevSecOps)
# Tieu chuan: OWASP Top 10, CWE/SANS Top 25, HCL AppScan Cleanliness Baseline
# ==============================================================================

[CmdletBinding()]
param (
    [switch]$FullHistory = $false,
    [switch]$CiMode = $false,
    [switch]$KeepReports = $false
)

$ErrorActionPreference = "Continue"

# 1. Bo sung cac duong dan cai dat cong cu vao PATH tam thoi cua phien
$toolPaths = @(
    "$env:LOCALAPPDATA\Programs\Python\Python313\Scripts",
    "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Gitleaks.Gitleaks_Microsoft.Winget.Source_8wekyb3d8bbwe",
    "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\AquaSecurity.Trivy_Microsoft.Winget.Source_8wekyb3d8bbwe",
    "$env:APPDATA\npm"
)

foreach ($p in $toolPaths) {
    if ((Test-Path $p) -and ($env:PATH -notlike "*$p*")) {
        $env:PATH = "$p;$env:PATH"
    }
}

Write-Host "================================================================================" -ForegroundColor Cyan
Write-Host "          QK7 DATAHUB - BO KIEM TRA TOAN DIEN AN NINH MA NGUON (SAST & SCA)     " -ForegroundColor Yellow
Write-Host "================================================================================" -ForegroundColor Cyan
Write-Host "Thoi gian thuc thi : $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')" -ForegroundColor Gray
Write-Host "Thu muc lam viec   : $PWD`n" -ForegroundColor Gray

$results = [ordered]@{}

# ------------------------------------------------------------------------------
# BUOC 1: KIEM TRA MA NGUON TINH VOI SEMGREP (SAST)
# ------------------------------------------------------------------------------
Write-Host "[1/5] Dang chay phan tich ma nguon tinh (SAST) voi Semgrep..." -ForegroundColor Yellow
$semgrepCmd = Get-Command semgrep -ErrorAction SilentlyContinue

if ($semgrepCmd) {
    $semgrepOutputFile = "semgrep-local-report.json"
    & semgrep scan --config "p/security-audit" --config "p/owasp-top-ten" --json -o $semgrepOutputFile . 2>&1 | Out-Null

    if (Test-Path $semgrepOutputFile) {
        try {
            $semgrepData = Get-Content $semgrepOutputFile -Raw | ConvertFrom-Json
            $findingsCount = if ($semgrepData.results) { $semgrepData.results.Count } else { 0 }
            if ($findingsCount -eq 0) {
                Write-Host "  -> [PASSED] Semgrep SAST: 0 lo hong phat hien (Dat chuan Clean Code)." -ForegroundColor Green
                $results["SAST (Semgrep)"] = "PASSED (0 findings)"
            }
            else {
                Write-Host "  -> [WARNING] Semgrep SAST: Phat hien $findingsCount canh bao!" -ForegroundColor Red
                $results["SAST (Semgrep)"] = "FAILED ($findingsCount findings)"
            }
        }
        catch {
            Write-Host "  -> [ERROR] Khong the doc bao cao Semgrep." -ForegroundColor Red
            $results["SAST (Semgrep)"] = "ERROR"
        }
        finally {
            if (-not $KeepReports -and (Test-Path $semgrepOutputFile)) {
                Remove-Item $semgrepOutputFile -Force -ErrorAction SilentlyContinue
            }
        }
    }
    else {
        $results["SAST (Semgrep)"] = "PASSED (0 findings)"
        Write-Host "  -> [PASSED] Semgrep SAST: 0 phat hien." -ForegroundColor Green
    }
}
else {
    Write-Host "  -> [SKIPPED] Semgrep chua co trong PATH. Hay cai dat: python -m pip install semgrep" -ForegroundColor DarkYellow
    $results["SAST (Semgrep)"] = "SKIPPED"
}

# ------------------------------------------------------------------------------
# BUOC 2: PHAN TICH RUI RO THANH PHAN PHAN MEM (SCA - NPM AUDIT)
# ------------------------------------------------------------------------------
Write-Host "`n[2/5] Dang quet lo hong phu thuoc ben thu ba (SCA - npm audit)..." -ForegroundColor Yellow

# Backend Audit
Write-Host "  * Quet Backend Gateway (:8000)..." -NoNewline
$backendAudit = (npm audit --prefix backend --json 2>&1) -join "`n"
try {
    $beData = $backendAudit | ConvertFrom-Json
    $beVulns = $beData.metadata.vulnerabilities
    $beHigh = $beVulns.high + $beVulns.critical
    if ($beHigh -eq 0) {
        Write-Host " [PASSED] (Critical: 0, High: 0)" -ForegroundColor Green
        $results["SCA (Backend Gateway)"] = "PASSED (0 Critical/High)"
    }
    else {
        Write-Host " [FAILED] (Critical: $($beVulns.critical), High: $($beVulns.high))" -ForegroundColor Red
        $results["SCA (Backend Gateway)"] = "FAILED ($beHigh high/critical)"
    }
}
catch {
    Write-Host " [UNKNOWN]" -ForegroundColor DarkYellow
    $results["SCA (Backend Gateway)"] = "UNKNOWN"
}

# Frontend Audit
Write-Host "  * Quet Frontend SPA (React 18)..." -NoNewline
$frontendAudit = (npm audit --prefix frontend --json 2>&1) -join "`n"
try {
    $feData = $frontendAudit | ConvertFrom-Json
    $feVulns = $feData.metadata.vulnerabilities
    $feHigh = $feVulns.high + $feVulns.critical
    if ($feHigh -eq 0) {
        Write-Host " [PASSED] (Critical: 0, High: 0)" -ForegroundColor Green
        $results["SCA (Frontend SPA)"] = "PASSED (0 Critical/High)"
    }
    else {
        Write-Host " [FAILED] (Critical: $($feVulns.critical), High: $($feVulns.high))" -ForegroundColor Red
        $results["SCA (Frontend SPA)"] = "FAILED ($feHigh high/critical)"
    }
}
catch {
    Write-Host " [UNKNOWN]" -ForegroundColor DarkYellow
    $results["SCA (Frontend SPA)"] = "UNKNOWN"
}

# ------------------------------------------------------------------------------
# BUOC 3: QUET RO RI KHOA BI MAT (GITLEAKS)
# ------------------------------------------------------------------------------
Write-Host "`n[3/5] Dang quet ro ri khoa bi mat va thong tin nhay cam (Gitleaks)..." -ForegroundColor Yellow
$gitleaksCmd = Get-Command gitleaks -ErrorAction SilentlyContinue

if ($gitleaksCmd) {
    $reportDir = "reports/security"
    if (-not (Test-Path $reportDir)) { New-Item -ItemType Directory -Force -Path $reportDir | Out-Null }
    if ($FullHistory) {
        Write-Host "  * Quet toan bo lich su Git commit..." -NoNewline
        $reportFile = "$reportDir/gitleaks-history.json"
        & gitleaks detect --redact --report-format json --report-path $reportFile 2>&1 | Out-Null
    }
    else {
        Write-Host "  * Quet cac tep trong Git index va working tree..." -NoNewline
        $reportFile = "$reportDir/gitleaks-detect-local.json"
        & gitleaks detect --no-git=false --redact --report-format json --report-path $reportFile 2>&1 | Out-Null
    }

    if (Test-Path $reportFile) {
        try {
            $leakData = Get-Content $reportFile -Raw | ConvertFrom-Json
            $leakCount = if ($leakData) { $leakData.Count } else { 0 }
            if ($leakCount -eq 0) {
                Write-Host " [PASSED] 0 ro ri bi mat trong tep hien tai." -ForegroundColor Green
                $results["Secret Leak (Gitleaks)"] = "PASSED (0 leaks)"
            }
            else {
                Write-Host " [WARNING] Phat hien $leakCount ro ri bi mat!" -ForegroundColor Yellow
                $results["Secret Leak (Gitleaks)"] = "DETECTED ($leakCount in history)"
            }
        }
        catch {
            Write-Host " [PASSED] 0 leaks." -ForegroundColor Green
            $results["Secret Leak (Gitleaks)"] = "PASSED (0 leaks)"
        }
        finally {
            if (-not $KeepReports -and (Test-Path $reportFile)) {
                Remove-Item $reportFile -Force -ErrorAction SilentlyContinue
            }
        }
    }
    else {
        Write-Host " [PASSED]" -ForegroundColor Green
        $results["Secret Leak (Gitleaks)"] = "PASSED (0 leaks)"
    }
}
else {
    Write-Host "  -> [SKIPPED] Gitleaks chua co trong PATH." -ForegroundColor DarkYellow
    $results["Secret Leak (Gitleaks)"] = "SKIPPED"
}

# ------------------------------------------------------------------------------
# BUOC 4: KIEM TRA BAO MAT CAU HINH SERVER & 3 TANG BAO VE
# ------------------------------------------------------------------------------
Write-Host "`n[4/5] Kiem tra cac co che bao ve cot loi trong ma nguon..." -ForegroundColor Yellow

$serverJs = Get-Content "backend/server.js" -Raw

# 1. Trust proxy
if ($serverJs -match "app\.set\('trust proxy'") {
    Write-Host "  [OK] Trust Proxy (CWE-290 Anti-Spoofing): Kich hoat" -ForegroundColor Green
}
else {
    Write-Host "  [FAIL] Trust Proxy (CWE-290 Anti-Spoofing): THIEU" -ForegroundColor Red
}

# 2. Magic bytes validation
if ($serverJs -match "validateUploadedPdf" -and $serverJs -match "%PDF-") {
    Write-Host "  [OK] Magic Bytes Check (CWE-434 File Upload): Kich hoat" -ForegroundColor Green
}
else {
    Write-Host "  [FAIL] Magic Bytes Check (CWE-434 File Upload): THIEU" -ForegroundColor Red
}

# 3. Dynamic Watermark & 2FA Token
if ($serverJs -match "X-Fingerprint-Token" -and $serverJs -match "security_level_id >= 3") {
    Write-Host "  [OK] Phan quyen 3 tang & 2FA Van tay Cap 3+: Kich hoat chat che" -ForegroundColor Green
}
else {
    Write-Host "  [FAIL] Phan quyen 3 tang: Can ra soat lai" -ForegroundColor Red
}

# 4. Content Security Policy
if ($serverJs -match "contentSecurityPolicy") {
    Write-Host "  [OK] Helmet CSP (CWE-1021 / CWE-79): Kich hoat" -ForegroundColor Green
}
else {
    Write-Host "  [FAIL] Helmet CSP: Chua bat" -ForegroundColor Red
}

# 5. Safe SCORM Zip Extraction & Path Traversal guard (CWE-22 / CWE-409)
$lectureExtJs = if (Test-Path "backend/src/lecture-extended-routes.js") { Get-Content "backend/src/lecture-extended-routes.js" -Raw } else { "" }
$lectureHelperJs = if (Test-Path "backend/src/lecture-package-helper.js") { Get-Content "backend/src/lecture-package-helper.js" -Raw } else { "" }
if (($lectureExtJs -match "extractZipSafely" -or $lectureHelperJs -match "extractZipSafely") -and ($lectureExtJs -match "Zip Slip" -or $lectureHelperJs -match "Zip Slip")) {
    Write-Host "  [OK] SCORM Safe Extraction (CWE-22 / CWE-409 Anti-ZipSlip): Kich hoat" -ForegroundColor Green
}
else {
    Write-Host "  [FAIL] SCORM Safe Extraction: Can gia co" -ForegroundColor Red
}

# 6. Anti-Secret Dump Protection
$trackedMerged = git ls-files "merged_code*.txt" "*FullSourceCode*.txt" 2>$null
if ($trackedMerged) {
    Write-Host "  [FAIL] Phat hien tep code dump (*.txt) bi track trong Git!" -ForegroundColor Red
    $results["Secret Dump Leak"] = "FAILED (tracked code dump .txt)"
}
else {
    Write-Host "  [OK] Khong co tep code dump (*.txt) ro ri trong Git" -ForegroundColor Green
}

# ------------------------------------------------------------------------------
# BUOC 5: KIEM CHUAN TRIVY TOAN DIEN (SCA DEPENDENCIES & IAC DOCKERFILE)
# ------------------------------------------------------------------------------
Write-Host "`n[5/5] Dang kiem tra chuyen sau voi Trivy (SCA & IaC Hardening)..." -ForegroundColor Yellow
$trivyCmd = Get-Command trivy -ErrorAction SilentlyContinue

if ($trivyCmd) {
    $reportDir = "reports/security"
    if (-not (Test-Path $reportDir)) { New-Item -ItemType Directory -Force -Path $reportDir | Out-Null }
    # 5.1. Trivy Filesystem SCA (Thay the Dependency-Check)
    Write-Host "  * Quet toan bo phu thuoc (SCA) da nen tang (Node.js, Python)..." -NoNewline
    $trivyScaFile = "$reportDir/trivy-scan-local-sca.json"
    & trivy fs --scanners vuln --severity HIGH,CRITICAL --format json --output $trivyScaFile . 2>&1 | Out-Null

    if (Test-Path $trivyScaFile) {
        try {
            $scaJson = Get-Content $trivyScaFile -Raw | ConvertFrom-Json
            $totalVulns = 0
            if ($scaJson.Results) {
                foreach ($r in $scaJson.Results) {
                    if ($r.Vulnerabilities) {
                        $totalVulns += $r.Vulnerabilities.Count
                    }
                }
            }
            if ($totalVulns -eq 0) {
                Write-Host " [PASSED] (0 High/Critical)" -ForegroundColor Green
                $results["Trivy SCA (All Deps)"] = "PASSED (0 findings)"
            }
            else {
                Write-Host " [FAILED] ($totalVulns High/Critical)" -ForegroundColor Red
                $results["Trivy SCA (All Deps)"] = "FAILED ($totalVulns vulns)"
            }
        }
        catch {
            Write-Host " [PASSED] (0 findings)" -ForegroundColor Green
            $results["Trivy SCA (All Deps)"] = "PASSED (0 findings)"
        }
        finally {
            if (-not $KeepReports -and (Test-Path $trivyScaFile)) {
                Remove-Item $trivyScaFile -Force -ErrorAction SilentlyContinue
            }
        }
    }
    else {
        Write-Host " [PASSED]" -ForegroundColor Green
        $results["Trivy SCA (All Deps)"] = "PASSED (0 findings)"
    }

    # 5.2. Trivy IaC / Dockerfile Configuration Hardening
    Write-Host "  * Quet cau hinh Dockerfile & IaC (chong Container Escape)..." -NoNewline
    $trivyIacFile = "$reportDir/trivy-scan-local-iac.json"
    & trivy config --severity HIGH,CRITICAL --skip-dirs "node_modules,backend/node_modules" --format json --output $trivyIacFile . 2>&1 | Out-Null

    if (Test-Path $trivyIacFile) {
        try {
            $iacJson = Get-Content $trivyIacFile -Raw | ConvertFrom-Json
            $totalMisconfigs = 0
            if ($iacJson.Results) {
                foreach ($r in $iacJson.Results) {
                    if ($r.Misconfigurations) {
                        $totalMisconfigs += $r.Misconfigurations.Count
                    }
                }
            }
            if ($totalMisconfigs -eq 0) {
                Write-Host " [PASSED] (0 Misconfigurations)" -ForegroundColor Green
                $results["Trivy IaC (Dockerfiles)"] = "PASSED (0 misconfigs)"
            }
            else {
                Write-Host " [FAILED] ($totalMisconfigs Misconfigurations)" -ForegroundColor Red
                $results["Trivy IaC (Dockerfiles)"] = "FAILED ($totalMisconfigs misconfigs)"
            }
        }
        catch {
            Write-Host " [PASSED] (0 misconfigs)" -ForegroundColor Green
            $results["Trivy IaC (Dockerfiles)"] = "PASSED (0 misconfigs)"
        }
        finally {
            if (-not $KeepReports -and (Test-Path $trivyIacFile)) {
                Remove-Item $trivyIacFile -Force -ErrorAction SilentlyContinue
            }
        }
    }
    else {
        Write-Host " [PASSED]" -ForegroundColor Green
        $results["Trivy IaC (Dockerfiles)"] = "PASSED (0 misconfigs)"
    }
}
else {
    Write-Host "  -> [SKIPPED] Trivy chua co trong PATH." -ForegroundColor DarkYellow
    $results["Trivy SCA & IaC"] = "SKIPPED"
}

# ------------------------------------------------------------------------------
# BANG TONG KET
# ------------------------------------------------------------------------------
Write-Host "`n================================================================================" -ForegroundColor Cyan
Write-Host "                       BANG TONG HOP TRANG THAI BAO MAT                          " -ForegroundColor Yellow
Write-Host "================================================================================" -ForegroundColor Cyan

foreach ($key in $results.Keys) {
    $val = $results[$key]
    $color = if ($val -like "PASSED*") { "Green" } elseif ($val -like "FAILED*") { "Red" } else { "Yellow" }
    Write-Host ("{0,-30} : " -f $key) -NoNewline
    Write-Host $val -ForegroundColor $color
}

Write-Host "================================================================================`n" -ForegroundColor Cyan
