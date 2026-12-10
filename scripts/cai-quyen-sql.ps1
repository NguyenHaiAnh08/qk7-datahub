# Chay MOT LAN tren may chu: cho tai khoan chay bo giam sat duoc bat/dung rieng dich vu SQL Server,
# va dat Windows tu bat lai SQL Server khi no sap. Khong cap quyen nao khac.
param([string]$Sid, [string]$Service = 'MSSQLSERVER')

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    # Nho tai khoan dang dung truoc khi nang quyen (cua so Administrator co the la tai khoan khac)
    $me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    Start-Process powershell.exe -Verb RunAs -ArgumentList "-NoExit -NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Sid $me -Service $Service"
    exit
}
if (-not $Sid) { $Sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value }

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
