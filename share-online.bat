@echo off
title Share Online - Motion Studio (Cloudflare Tunnel)
cd /d "%~dp0"

echo ========================================================
echo    Motion Studio - Share Online via Cloudflare Tunnel
echo ========================================================
echo.

set "CF_BIN="
where cloudflared >nul 2>nul
if %errorlevel%==0 set "CF_BIN=cloudflared"
if not defined CF_BIN if exist "%~dp0cloudflared.exe" set "CF_BIN=%~dp0cloudflared.exe"

if not defined CF_BIN (
    echo [Info] Mengunduh Cloudflare Tunnel (sekali saja)...
    curl.exe -L -o "%~dp0cloudflared.exe" https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe
    if errorlevel 1 (
        echo [ERROR] Gagal mengunduh cloudflared. Cek koneksi internet Anda.
        pause
        exit /b 1
    )
    set "CF_BIN=%~dp0cloudflared.exe"
)

netstat -aon | findstr :3000 | findstr LISTENING >nul 2>nul
if errorlevel 1 (
    echo [1/2] Menyalakan server lokal Motion Studio di latar belakang...
    start "" /B node "%~dp0server.js" >nul 2>&1
    timeout /t 2 /nobreak >nul
) else (
    echo [1/2] Server lokal Motion Studio sudah aktif di port 3000.
)

echo [2/2] Membuka akses link HTTPS publik...
echo.
echo --------------------------------------------------------
echo   CARA PAKAI:
echo   1. Tunggu beberapa detik sampai muncul link:
echo      https://xxxx-xxxx.trycloudflare.com
echo   2. Salin link tersebut dan kirim ke teman Anda (Mac/HP).
echo   3. Biarkan jendela ini tetap terbuka selama teman merender.
echo   4. Tutup jendela ini (Ctrl+C) untuk mematikan akses online.
echo --------------------------------------------------------
echo.

"%CF_BIN%" tunnel --url http://localhost:3000
pause
