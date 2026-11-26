@echo off
chcp 65001 >nul
title Setup — Motion Studio
cd /d "%~dp0"

echo ========================================================
echo    Motion Studio — One-Click Setup (Windows)
echo ========================================================
echo.

:: 1. Cek Node.js
where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js belum terpasang!
    echo Silakan install Node.js LTS dari https://nodejs.org
    echo Atau jalankan di terminal: winget install OpenJS.NodeJS.LTS
    echo.
    pause
    exit /b 1
)
echo [OK] Node.js terdeteksi.

:: 2. Cek FFmpeg
where ffmpeg >nul 2>nul
if errorlevel 1 (
    echo [PERINGATAN] FFmpeg belum terdeteksi di PATH.
    echo Render HTML Canvas + Audio butuh FFmpeg.
    echo Install cepat di terminal: winget install Gyan.FFmpeg
    echo.
) else (
    echo [OK] FFmpeg terdeteksi.
)

:: 3. Install dependensi NPM
echo.
echo [1/2] Memasang dependensi Motion Studio (Remotion, Three.js, Playwright)...
call npm install --no-audit --no-fund
if errorlevel 1 (
    echo [ERROR] Gagal memasang dependensi. Cek koneksi internet lalu coba lagi.
    pause
    exit /b 1
)

:: 4. Buat Shortcut Desktop & Start Menu secara dinamis sesuai folder saat ini
echo.
echo [2/2] Membuat shortcut Motion Studio di Desktop & Start Menu...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$dir = (Get-Location).Path; $shell = New-Object -ComObject WScript.Shell; foreach ($target in @([Environment]::GetFolderPath('Desktop'), (Join-Path ([Environment]::GetFolderPath('StartMenu')) 'Programs'))) { $sc = $shell.CreateShortcut((Join-Path $target 'Motion Studio.lnk')); $sc.TargetPath = \"$env:SystemRoot\System32\wscript.exe\"; $sc.Arguments = \"`\"$dir\launch-app.vbs`\"\"; $sc.WorkingDirectory = $dir; $sc.IconLocation = \"$dir\motion-studio.ico,0\"; $sc.Description = 'Motion Studio — Local Remotion & HTML Canvas Renderer'; $sc.Save() }"

echo.
echo ========================================================
echo    SELESAI! Motion Studio siap digunakan.
echo    Buka lewat ikon "Motion Studio" di Desktop atau Start Menu.
echo ========================================================
echo.
set /p RUNNOW="Buka Motion Studio sekarang? (Y/n): "
if /i not "%RUNNOW%"=="n" (
    wscript.exe "%~dp0launch-app.vbs"
)
