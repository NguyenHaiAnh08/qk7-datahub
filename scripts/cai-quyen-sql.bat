@echo off
REM Cap quyen cho bo giam sat bat/dung SQL Server. Windows se hoi quyen Administrator, bam Yes.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0cai-quyen-sql.ps1"
