@echo off
chcp 65001 >nul
set "DNS_TITLE=TQS QK7 DataHub - May Chu DNS Noi Bo Tu Chu (Port 53)"
title %DNS_TITLE%
cd /d "%~dp0.."

REM ==============================================================================
REM scripts\start-dns.bat - Khoi dong May chu DNS Noi bo (Phuong An 2)
REM Giup moi PC Windows & iPad Air M4 trong mang LAN/Wi-Fi tu dong hieu ten mien
REM https://trungtamdulieuso.tqsqk7.edu ma KHONG can sua file hosts tren may con!
REM ==============================================================================

net session >nul 2>&1
if %errorlevel% neq 0 (
    echo [ADMIN] Dang xin quyen Administrator de mo cong DNS 53 va Firewall...
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)

REM Tu dong mo tuong lua cong DNS 53 (UDP + TCP) cho mang LAN noi bo, bo qua neu Windows Firewall dang tat.
REM Dung netsh: Get-NetFirewallRule cua PowerShell mat 5-6 giay moi lan khoi dong.
sc query MpsSvc | findstr /c:"RUNNING" >nul
if errorlevel 1 (
    echo [DNS] Windows Firewall dang tat - khong can mo cong 53.
) else (
    for %%P in (UDP TCP) do (
        netsh advfirewall firewall show rule name="QK7 Internal DNS 53 %%P" >nul 2>&1 || netsh advfirewall firewall add rule name="QK7 Internal DNS 53 %%P" dir=in action=allow protocol=%%P localport=53 profile=any >nul
    )
)

REM --setup-window: dns-server.js goi console-setup.ps1 (phong co dau, tat bam chuot la tam dung). Goi tu day
REM thi cmd bat lai che do chon chu khi script ket thuc. Dong "Dang khoi dong..." cung do dns-server.js in.
node "%~dp0dns-server.js" --setup-window "%DNS_TITLE%"
pause
