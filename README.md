# Motion Studio

Studio render video motion lokal (tanpa limit kuota LLM) yang mendukung **Remotion React (2D & 3D Three.js)** serta **Vanilla HTML Canvas / WebGL** (termasuk sintesis audio prosedural `mix.py` dan muxing audio eksternal). Mendukung **Windows** dan **macOS**.

## Prasyarat (Sekali Pasang)
* **Node.js 20+** — [nodejs.org](https://nodejs.org) (`winget install OpenJS.NodeJS.LTS` di Windows / `brew install node` di macOS)
* **FFmpeg** — `winget install Gyan.FFmpeg` di Windows / `brew install ffmpeg` di macOS
* **Python 3.9+** *(opsional, hanya jika proyek menggunakan skrip `mix.py` dengan `numpy` & `scipy`)*

## Cara Instalasi

### Windows
1. Clone repo (`git clone https://github.com/yasirhakim2026-cell/motion-render-studio.git`) atau ekstrak file ZIP ke folder mana saja.
2. Klik dua kali **`setup.bat`** — otomatis memasang dependensi dan membuat ikon **Motion Studio** di Desktop & Start Menu.
3. Klik ikon **Motion Studio** kapan pun ingin membuka aplikasi.

### macOS
1. Clone repo (`git clone https://github.com/yasirhakim2026-cell/motion-render-studio.git`) atau ekstrak file ZIP.
2. Klik dua kali **`setup.command`** *(jika diblokir Gatekeeper: klik kanan → **Open**; atau jalankan `sh setup.command` di Terminal)*.
3. Untuk membuka aplikasi selanjutnya, klik dua kali **`start.command`**.

## Cara Update ke Versi Terbaru
* **Windows:** Klik dua kali **`update.bat`**
* **macOS:** Klik dua kali **`update.command`**

Seluruh pembaruan kode akan terunduh otomatis tanpa menghapus video hasil render di folder `out/`.

## Alur Penggunaan
1. Buka **Motion Studio** lalu klik ikon **`>_` (Template Prompt AI)** di pojok kanan atas.
2. Salin template prompt ke Claude / DeepSeek dan unduh kode hasil `.zip`.
3. Drag & drop file `.zip` ke tab **Studio**, atur kualitas/audio, lalu klik **Mulai Render**.
4. Hasil video `.mp4` tersimpan otomatis di folder `out/` dan bisa langsung diputar atau diunduh dari tab **Hasil**.
