# Chay MOT LAN tren may chu: cho tai khoan chay bo giam sat duoc bat/dung rieng dich vu SQL Server,
# va dat Windows tu bat lai SQL Server khi no sap. Khong cap quyen nao khac.
# Ten dich vu SQL duoc tu nhan ra; chi can -Service khi may co nhieu ban SQL ma khong ro ban nao.
param([string]$Sid, [string]$Service)

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    # Nho tai khoan dang dung truoc khi nang quyen (cua so Administrator co the la tai khoan khac)
    $me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $argList = "-NoExit -NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Sid $me"
    if ($Service) { $argList += " -Service `"$Service`"" }
    Start-Process powershell.exe -Verb RunAs -ArgumentList $argList
    exit
}
if (-not $Sid) { $Sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value }

if (-not $Service) {
    $all = @(Get-CimInstance Win32_Service -Filter "Name='MSSQLSERVER' OR Name LIKE 'MSSQL`$%'")
    if (-not $all) {
        Write-Host "May nay khong co dich vu SQL Server. Neu CSDL nam o may khac thi chay tep nay tren may do." -ForegroundColor Yellow
        exit 1
    }
    if ($all.Count -eq 1) { $Service = $all[0].Name }
    else {
        # Nhieu ban: lay ban dang giu cong CSDL khai trong .env
        $root = Split-Path $PSScriptRoot -Parent
        $line = Get-Content "$root\.env", "$root\backend\.env" -ErrorAction SilentlyContinue | Where-Object { $_ -match '^\s*DB_PORT\s*=\s*\d+' } | Select-Object -First 1
        $port = if ($line) { [int]($line -replace '\D', '') } else { 1433 }
        $owner = @(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue).OwningProcess
        $Service = ($all | Where-Object { $owner -contains $_.ProcessId } | Select-Object -First 1).Name
        if (-not $Service) {
            Write-Host "May co nhieu ban SQL, khong ro ban nao dung cong $port : $($all.Name -join ', ')" -ForegroundColor Yellow
            Write-Host "Bat SQL Server roi chay lai, hoac chay: powershell -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Service 'TEN_DICH_VU'"
            exit 1
        }
    }
}
Write-Host "Dich vu SQL Server: $Service"

$sddl = (sc.exe sdshow $Service | Where-Object { $_ -match 'D:' } | Select-Object -First 1)
if (-not $sddl) { Write-Host "Khong tim thay dich vu $Service" -ForegroundColor Red; exit 1 }
$sddl = $sddl.Trim()
if ($sddl -like "*;;;$Sid)*") {
    Write-Host "Tai khoan da co quyen tren $Service."
} else {
    # LC: xem trang thai, RP: bat, WP: dung, LO: hoi trang thai, RC: doc quyen
    $ace = "(A;;LCRPWPLORC;;;$Sid)"
    $at = $sddl.IndexOf('S:')
    $new = if ($at -ge 0) { $sddl.Insert($at, $ace) } else { $sddl + $ace }
    Write-Host "Quyen cu (luu lai neu muon go bo): $sddl"
    sc.exe sdset $Service $new
}
# Windows tu bat lai khi dich vu sap: cho 1 phut, toi da 3 lan, dem lai sau 5 phut chay on
sc.exe failure $Service reset= 300 actions= restart/60000/restart/60000/restart/60000
Write-Host "Xong. Co the dong cua so nay." -ForegroundColor Green
