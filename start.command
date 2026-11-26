#!/bin/bash
cd "$(dirname "$0")"

echo "========================================================"
echo "   Motion Studio — Menjalankan Aplikasi (macOS)"
echo "========================================================"
echo ""

# Bersihkan proses lama pada port 3000 jika tertinggal
OLD_PID=$(lsof -ti :3000 2>/dev/null)
if [ -n "$OLD_PID" ]; then
  echo "[Info] Menutup server lama pada PID: $OLD_PID..."
  kill -9 $OLD_PID 2>/dev/null || true
fi

echo "[OK] Membuka Motion Studio di http://localhost:3000 ..."
node launch.js
