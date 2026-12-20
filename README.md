# Dexa WFH · Frontend 1B

Panduan porting untuk AI coding di VS Code. Paket menggabungkan Pesan 1 dan Pesan 2. Semua patch sudah masuk ke file tujuannya. **Tidak perlu menjalankan patch manual.**

## Mulai di VS Code

1. Ekstrak ZIP dan pilih **File → Open Folder… → Dexa-WFH**. Pastikan README.md dan AGENTS.md berada di root Explorer.
2. Untuk mencoba aplikasi contoh, buka [Dexa-Absensi-WFH-04D.html](docs/design/reference/Dexa-Absensi-WFH-04D.html) lewat browser. Dari Explorer pilih **Reveal in File Explorer** lalu klik dua kali file HTML. Aset sudah inline.
3. Pilih akun **Karyawan**, coba absen, buka Riwayat dan Profil, lalu Keluar. Dalam tab yang sama masuk sebagai **Admin HRD** untuk memeriksa Monitoring dan Master Karyawan. Gunakan data contoh. Muat ulang hanya jika ingin memulai ulang demo.
4. Untuk mulai porting, baca [AGENTS.md](AGENTS.md) lalu [rencana slice](docs/frontend/slices.md). Folder apps/web sudah berisi kontrak dan aset. Pertahankan file ini saat membuat scaffold Vite.

**Status** — Slice 0 menyediakan scaffold React, primitives custom, aturan dan metrik absensi, serta fondasi mock. Slice 1 menambahkan login, session, guard per role, AppShell Karyawan/HRD, logout dan Mode demo (DEV + mock); halaman pemeriksaan S0 pindah ke `/__dev/foundation`. Slice 2 menambahkan dashboard karyawan (ClockCard, kalender, ringkasan bulanan, jam masuk tujuh hari kerja) serta alur absensi dengan lokasi, kamera atau unggah foto, success dan bukti metadata; lab komponen DEV ada di `/__dev/s2-lab`. Riwayat, Profil, Monitoring dan Master masih placeholder (S3–S4). HTML 04D tetap menjadi referensi terpisah.

## Menjalankan React (Windows CMD)

Gunakan Node **24 LTS** dan npm, dari `apps/web`. Satu package manifest dan lockfile aplikasi berada di folder ini. Verifikasi S0 memakai Node 24.24.0 dan npm 11.21.3. Node 20.18.2 bawaan mesin terlalu lama untuk dependency lint terbaru; runtime portable untuk sesi implementasi ada di `.s0-tools` (diabaikan Git), tanpa perubahan instalasi global.

```cmd
cd /d C:\Projects\Dexa-WFH\apps\web
node --version
npm --version
npm ci
if not exist .env.local copy .env.example .env.local
npm run dev -- --port 5173 --strictPort
```

URL dev: http://127.0.0.1:5173/. Hentikan dengan Ctrl+C dan jalankan perintah dev yang sama untuk restart. Bila memakai runtime portable sesi ini, jalankan dahulu:

```cmd
set PATH=C:\Projects\Dexa-WFH\.s0-tools\node-v24.24.0-win-x64;%PATH%
```

`.env.example` berisi `VITE_API_MODE=mock` dan `VITE_API_BASE_URL=`. `.env.local` tidak masuk Git dan tidak ditimpa saat setup. Mode wajib `mock` atau `http`; HTTP memerlukan base URL absolut HTTP(S), tanpa credential. HTTP tidak pernah fallback ke mock. Konfigurasi Vite dibaca saat startup/build, sehingga perubahan env memerlukan restart/rebuild. Jangan menaruh secret pada variabel `VITE_*`.

Mock menggunakan scenario ON_TIME saat dev dan REAL saat production. Halaman S0 tidak membuka data domain atau menyediakan kontrol demo. Seed tersimpan dengan key `dexa.wfh.mock.v1`, versi dataset 1 dan isolasi per scenario. Session, evidence, credential, serta GPS presisi hanya in-memory/tidak dipersist. Storage gagal menampilkan pemberitahuan dan memakai memory. Detail/foto masih deferred, sehingga belum mengembalikan metadata evidence; perilaku 404 untuk foto yang hilang setelah reload akan diintegrasikan pada S3.

## Pemeriksaan S0

```cmd
npm run typecheck
npm run lint
npm test
npm run build
npm run preview -- --port 4173 --strictPort
```

Test menggunakan `node:test` dan `node:assert/strict`, dikompilasi strict dengan TypeScript ke `.test-dist` yang diabaikan Git. Browser check menggunakan Edge terpasang dan native WebSocket Node 24, tanpa dependency tambahan. Dengan dev server aktif, jalankan dari terminal CMD kedua:

```cmd
npm run test:browser
```

Untuk production preview: `npm run test:browser -- http://127.0.0.1:4173 --production`. Bila Edge berada di lokasi lain, set `EDGE_PATH`. Script membuka Edge headless dengan profil terisolasi, memeriksa 390/1440 px, dan menyimpan screenshot/report JSON ke `.browser-artifacts` (diabaikan Git). Vite tidak memantau direktori cache browser agar tidak terkena file lock Windows.

Lihat [laporan verifikasi S0](docs/frontend/s0-verification.md) untuk hasil aktual, method deferred, batas pengujian dan keputusan draft. Belum ada backend atau integrasi HTTP nyata.

## Pemeriksaan S1

Dengan dev server aktif, jalankan `node scripts\s1-browser-check.mjs` (29 skenario login, guard, logout, drawer dan Mode demo). Untuk preview tambahkan URL dan `--production` atau `--http`. Kredensial sintetis khusus mock, perintah build HTTP dan hasil aktual ada di [laporan verifikasi S1](docs/frontend/s1-verification.md).

## Pemeriksaan S2

Dengan dev server aktif, jalankan `node scripts\s2-browser-check.mjs` (36 skenario dashboard, dialog, kamera/lokasi, kalender, privasi dan gangguan). Untuk preview tambahkan URL dan `--production` atau `--http`. Screenshot dan ZIP tersimpan di `.browser-artifacts` (diabaikan Git). Hasil aktual, keputusan draft dan hal tertunda ada di [laporan verifikasi S2](docs/frontend/s2-verification.md).

## Peta berkas

| Kebutuhan | Lokasi |
|---|---|
| Instruksi AI | [AGENTS.md](AGENTS.md) |
| Arsitektur, route, guard dan caching | [architecture.md](docs/frontend/architecture.md) |
| Spesifikasi, kontras dan utility 3B | [design-spec-v2.md](docs/design/design-spec-v2.md) |
| Token dan mapping | [tokens.css](apps/web/src/styles/tokens.css) · [tailwind.config.ts](apps/web/tailwind.config.ts) |
| Props, states, aksesibilitas dan peta halaman | [components.md](docs/frontend/components.md) |
| Domain dan API | [types/index.ts](apps/web/src/types/index.ts) · [client.ts](apps/web/src/api/client.ts) |
| Kontrak rules serta agregasi | [rules.ts](apps/web/src/lib/attendance/rules.ts) · [metrics.ts](apps/web/src/lib/attendance/metrics.ts) |
| Mock, fixture dan RBAC | [mock-api.md](docs/frontend/mock-api.md) · [contract.md](docs/api/contract.md) |
| Rencana 12 jam dan keputusan terbuka | [slices.md](docs/frontend/slices.md) · [self-check.md](docs/frontend/self-check.md) |
| Prototype dan aset | [04D](docs/design/reference/Dexa-Absensi-WFH-04D.html) · [assets.md](docs/design/assets.md) |

## Batas referensi

HTML 04D dipertahankan persis seperti versi visual yang disetujui. Data demo 128 karyawan dan perilaku script lama hanya untuk referensi. Target React memakai 17 karyawan ditambah satu HRD. Ikuti dokumen terbaru untuk status tanpa catatan, hak akses bukti, perhitungan metrik dan token chart. Kontrak HTTP masih DRAFT v0.

## Prompt awal untuk AI coding

> Baca AGENTS.md, README.md dan seluruh acuan S0 di docs/frontend/slices.md. Periksa file yang sudah ada dan berikan rencana singkat. Kerjakan hanya S0 di apps/web tanpa menimpa kontrak, token, aset atau prototype 04D. Catat keputusan terbuka, jalankan pemeriksaan yang disyaratkan dan laporkan hasil aktual sebelum pindah slice.
