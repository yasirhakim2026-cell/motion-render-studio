@echo off
chcp 65001 >nul
title Update — Motion Studio
cd /d "%~dp0"

echo ========================================================
echo    Motion Studio — Cek & Pasang Update dari GitHub
echo ========================================================
echo.

where git >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Git belum terpasang!
    echo Install Git dari https://git-scm.com atau: winget install Git.Git
    pause
    exit /b 1
)

if not exist ".git" (
    echo [ERROR] Folder ini bukan hasil git clone.
    echo Untuk memakai auto-update, clone ulang repo dari GitHub.
    pause
    exit /b 1
)

:: Hentikan server lokal jika sedang berjalan di port 3000
for /f "tokens=5" %%a in ('netstat -aon ^| findstr :3000 ^| findstr LISTENING') do (
    echo [Info] Menghentikan server sementara (PID: %%a)...
    taskkill /F /PID %%a >nul 2>&1
)

echo [1/2] Mengunduh pembaruan terbaru...
git pull origin main
if errorlevel 1 (
    echo [ERROR] Gagal menarik update dari GitHub. Cek koneksi internet Anda.
    pause
    exit /b 1
)

echo.
echo [2/2] Memeriksa dependensi paket...
call npm install --no-audit --no-fund

echo.
echo ========================================================
echo    SELESAI! Motion Studio sudah di versi terbaru.
echo    Folder out/ dan proyek Anda tetap aman.
echo ========================================================
echo.
set /p RUNNOW="Buka Motion Studio sekarang? (Y/n): "
if /i not "%RUNNOW%"=="n" (
    wscript.exe "%~dp0launch-app.vbs"
)
