# Sound Sticker for WA Web (WASS)

Ekstensi browser (Chrome MV3 & Firefox MV2) untuk membuat dan mengirim **stiker bersuara** (statis maupun animasi) langsung di **WhatsApp Web** tanpa bot.

## Fitur Utama

- **Editor Dual-Mode bergaya CapCut (`#FFFFFF`)** — Nyaman dipakai di **Drawer kanan** sambil membaca chat, atau diperluas (`⤢`) menjadi **Studio Modal** di tengah layar.
- **Kanvas Interaktif 1:1** — Drag langsung untuk atur posisi, scroll untuk zoom, **Crop Box bebas / 1:1**, putar 90°, balik horizontal, dan *snap guide* garis tengah.
- **Multi-Layer Teks Stiker & Meme** — Tambah teks langsung di atas kanvas (drag, resize, rotate), lengkap dengan preset gaya (*Meme*, *Box Putih*, *Box Hitam*, *Kuning*, *Transparan*), pilihan font, warna, dan outline tebal.
- **Multi-Track Timeline & Preview Sinkron** — Trek filmstrip video/GIF (maks 6 detik) dan waveform audio sejajar dengan *trim handles*, *slip window*, *playhead scrubbing*, opsi **Link/Bebas**, rekam mikrofon, atau ambil suara langsung dari video.
- **Koleksi Lokal & Ekspor Otomatis** — Simpan stiker favorit di IndexedDB dan kirim ulang sekali klik; kompresi WebP otomatis `≤ 1 MB` + encoding audio Opus/OGG.

## Instalasi (Dari Releases)

Unduh file `.zip` terbaru di halaman **[Releases](https://github.com/andika0x10/WASS/releases)**:

### Chrome / Edge / Brave
1. Ekstrak file `wa-sound-sticker-maker-*-chrome.zip`.
2. Buka `chrome://extensions`, aktifkan **Developer mode**.
3. Klik **Load unpacked** lalu pilih folder hasil ekstrak.
4. Buka atau refresh [web.whatsapp.com](https://web.whatsapp.com/).

### Firefox
1. Buka `about:debugging#/runtime/this-firefox`.
2. Klik **Load Temporary Add-on…** dan pilih file `wa-sound-sticker-maker-*-firefox.zip`.
3. Buka atau refresh [web.whatsapp.com](https://web.whatsapp.com/).

## Pengembangan Lokal

```bash
npm install
npm run dev           # Jalankan mode dev (Chrome)
npm run dev:firefox   # Jalankan mode dev (Firefox)
npm run compile       # Cek TypeScript
npm test              # Jalankan unit test (Vitest)
npm run build         # Build produksi Chrome (.output/chrome-mv3)
npm run build:firefox # Build produksi Firefox (.output/firefox-mv2)
```

## Release Otomatis (GitHub Actions)

Workflow [.github/workflows/release.yml](.github/workflows/release.yml) otomatis menjalankan typecheck, unit test, build, lalu mengunggah paket `.zip` Chrome & Firefox ke **GitHub Releases** saat:
- Push tag versi, misalnya:
  ```bash
  git tag v1.0.0
  git push origin v1.0.0
  ```
- Atau dijalankan manual dari tab **Actions → Build & Release → Run workflow**.
