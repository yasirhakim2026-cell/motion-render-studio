# Template Prompt Claude / DeepSeek (Free Tier) untuk Motion Studio

Salin prompt di bawah ini ke **Claude Free** atau **DeepSeek** saat ingin membuat video motion 2D atau 3D:

```text
Saya ingin membuat video motion graphics menggunakan Remotion (React) yang akan dirender di mesin offline lokal saya.

Spesifikasi Proyek:
- Judul/Tema: [Contoh: Edukasi Cyber Security 101 / Finansial Tech]
- Durasi Total: [Contoh: 60 detik (1800 frames @ 30 FPS)]
- Resolusi: 1920x1080 (Landscape) atau 1080x1920 (Shorts/Reels)
- Gaya Visual: Modern, dinamis, typography kinetik (jika butuh elemen 3D gunakan @react-three/fiber Three.js).

Instruksi Output:
1. Buatkan file `src/Root.tsx` yang mendaftarkan `<Composition>` lengkap dengan id, durationInFrames, fps, dan komponen utamanya.
2. Buatkan komponen scene di dalam folder `src/` (misalnya `src/Scene1.tsx`, `src/Scene2.tsx`, dll.) menggunakan hook `useCurrentFrame()`, `interpolate()`, dan `spring()` dari 'remotion' untuk transisi yang smooth.
3. Bungkus seluruh kode ini ke dalam satu file .ZIP (dengan struktur folder `src/`) yang siap saya unduh.
```

## Cara Menjalankan Hasil ZIP di Render Studio:
1. Jalankan `start.bat` di folder `D:\motion-render-studio`.
2. Buka browser di `http://localhost:3000`.
3. Drag & drop file `.zip` dari Claude/DeepSeek ke kotak upload.
4. Pilih komposisi dan klik **Mulai Render ke MP4**.
5. Video MP4 hasil render akan tersimpan otomatis di `D:\motion-render-studio\out`.
