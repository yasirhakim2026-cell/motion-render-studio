@echo off
title Motion Studio - Local Server
cd /d "%~dp0"

echo ========================================================
echo    Motion Studio - Menyiapkan Server Lokal...
echo ========================================================
echo.

:: Bersihkan proses port 3000 lama jika masih tertinggal
for /f "tokens=5" %%a in ('netstat -aon ^| findstr :3000 ^| findstr LISTENING') do (
    echo [Info] Menutup server lama pada PID: %%a...
    taskkill /F /PID %%a >nul 2>&1
)

echo [OK] Menjalankan server di http://localhost:3000
echo.
node server.js
pause
