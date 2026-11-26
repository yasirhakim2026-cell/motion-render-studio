#!/bin/bash
cd "$(dirname "$0")"

echo "========================================================"
echo "   Motion Studio — One-Click Setup (macOS)"
echo "========================================================"
echo ""

# 1. Cek Node.js
if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js belum terpasang!"
  echo "Install dari https://nodejs.org atau lewat Homebrew: brew install node"
  read -p "Tekan Enter untuk keluar..."
  exit 1
fi
echo "[OK] Node.js $(node -v) terdeteksi."

# 2. Cek FFmpeg
if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "[PERINGATAN] FFmpeg belum terdeteksi."
  echo "Render HTML Canvas + Audio butuh FFmpeg. Install via Homebrew: brew install ffmpeg"
  echo ""
else
  echo "[OK] FFmpeg terdeteksi."
fi

# 3. Install dependensi NPM
echo ""
echo "[1/2] Memasang dependensi Motion Studio (Remotion, Three.js, Playwright)..."
npm install --no-audit --no-fund
if [ $? -ne 0 ]; then
  echo "[ERROR] Gagal memasang dependensi. Cek koneksi internet lalu coba lagi."
  read -p "Tekan Enter untuk keluar..."
  exit 1
fi

# 4. Pastikan skrip .command bisa dijalankan
echo ""
echo "[2/2] Mengatur izin eksekusi launcher macOS..."
chmod +x setup.command start.command update.command 2>/dev/null || true

echo ""
echo "========================================================"
echo "   SELESAI! Motion Studio siap digunakan di macOS."
echo "   Klik dua kali 'start.command' untuk membuka aplikasi."
echo "========================================================"
echo ""
read -p "Buka Motion Studio sekarang? (Y/n): " RUNNOW
if [[ ! "$RUNNOW" =~ ^[Nn]$ ]]; then
  node launch.js &
fi
