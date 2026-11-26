# Motion Studio

Studio render video motion lokal (tanpa limit kuota LLM) yang mendukung **Remotion React (2D & 3D Three.js)** serta **Vanilla HTML Canvas / WebGL** (termasuk sintesis audio prosedural `mix.py` dan muxing audio eksternal).

## Prasyarat (Sekali Pasang di PC)
1. **Node.js 20+** — [nodejs.org](https://nodejs.org) atau `winget install OpenJS.NodeJS.LTS`
2. **FFmpeg** — `winget install Gyan.FFmpeg`
3. **Python 3.9+** *(opsional, hanya jika proyek menggunakan skrip `mix.py` dengan `numpy` & `scipy`)*

## Cara Instalasi (Windows)
1. Clone repo ini (`git clone https://github.com/yasirhakim2026-cell/motion-render-studio.git`) atau ekstrak file ZIP ke folder mana saja.
2. Klik dua kali **`setup.bat`** — skrip akan otomatis menginstal dependensi dan membuat ikon aplikasi **Motion Studio** di Desktop & Start Menu.
3. Selesai! Kapan pun ingin memakai aplikasi, cukup klik ikon **Motion Studio** di Desktop/Start Menu (tanpa perlu membuka jendela CMD).

## Cara Update ke Versi Terbaru
Jika Anda menginstal lewat `git clone`, cukup klik dua kali **`update.bat`** untuk menarik pembaruan terbaru dari GitHub tanpa menghapus video hasil render di folder `out/`.

## Alur Penggunaan
1. Buka **Motion Studio** lalu klik ikon **`>_` (Template Prompt AI)** di pojok kanan atas.
2. Salin template prompt ke Claude / DeepSeek dan unduh kode hasil `.zip`.
3. Drag & drop file `.zip` ke tab **Studio**, atur kualitas/audio, lalu klik **Mulai Render**.
4. Hasil video `.mp4` tersimpan otomatis di folder `out/` dan bisa langsung diputar atau diunduh dari tab **Hasil**.
