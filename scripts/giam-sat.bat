@echo off
chcp 65001 >nul
title QK7 Giam sat dich vu
cd /d "%~dp0.."
node scripts\giam-sat.js
timeout /t 10 >nul
