@echo off
rem Mot lenh duy nhat: s.bat = bang chon; s.bat start / stop / status
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Chua co Node.js. Cai Node.js roi chay lai, hoac chay setup\setup.bat.
  pause
  exit /b 1
)
node "%~dp0scripts\menu.js" %*
