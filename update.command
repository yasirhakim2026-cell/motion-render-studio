#!/bin/bash
cd "$(dirname "$0")"

echo "========================================================"
echo "   Motion Studio — Cek & Pasang Update (macOS)"
echo "========================================================"
echo ""

if ! command -v git >/dev/null 2>&1; then
  echo "[ERROR] Git belum terpasang! Jalankan: xcode-select --install"
  read -p "Tekan Enter untuk keluar..."
  exit 1
fi

if [ ! -d ".git" ]; then
  echo "[ERROR] Folder ini bukan hasil git clone."
  echo "Untuk memakai auto-update, clone ulang repo dari GitHub."
  read -p "Tekan Enter untuk keluar..."
  exit 1
fi

# Hentikan server lokal jika sedang berjalan
OLD_PID=$(lsof -ti :3000 2>/dev/null)
if [ -n "$OLD_PID" ]; then
  echo "[Info] Menghentikan server sementara (PID: $OLD_PID)..."
  kill -9 $OLD_PID 2>/dev/null || true
fi

echo "[1/2] Mengunduh pembaruan terbaru..."
git pull origin main
if [ $? -ne 0 ]; then
  echo "[ERROR] Gagal menarik update dari GitHub. Cek koneksi internet Anda."
  read -p "Tekan Enter untuk keluar..."
  exit 1
fi

echo ""
echo "[2/2] Memeriksa dependensi paket..."
npm install --no-audit --no-fund
chmod +x setup.command start.command update.command 2>/dev/null || true

echo ""
echo "========================================================"
echo "   SELESAI! Motion Studio sudah di versi terbaru."
echo "   Folder out/ dan proyek Anda tetap aman."
echo "========================================================"
echo ""
read -p "Buka Motion Studio sekarang? (Y/n): " RUNNOW
if [[ ! "$RUNNOW" =~ ^[Nn]$ ]]; then
  node launch.js &
fi
