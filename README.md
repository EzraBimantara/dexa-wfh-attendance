# Dexa WFH · Frontend 1B

Panduan porting untuk AI coding di VS Code. Paket menggabungkan Pesan 1 dan Pesan 2. Semua patch sudah masuk ke file tujuannya. **Tidak perlu menjalankan patch manual.**

## Mulai di VS Code

1. Ekstrak ZIP dan pilih **File → Open Folder… → Dexa-WFH**. Pastikan README.md dan AGENTS.md berada di root Explorer.
2. Untuk mencoba aplikasi contoh, buka [Dexa-Absensi-WFH-04D.html](docs/design/reference/Dexa-Absensi-WFH-04D.html) lewat browser. Dari Explorer pilih **Reveal in File Explorer** lalu klik dua kali file HTML. Aset sudah inline.
3. Pilih akun **Karyawan**, coba absen, buka Riwayat dan Profil, lalu Keluar. Dalam tab yang sama masuk sebagai **Admin HRD** untuk memeriksa Monitoring dan Master Karyawan. Gunakan data contoh. Muat ulang hanya jika ingin memulai ulang demo.
4. Untuk mulai porting, baca [AGENTS.md](AGENTS.md) lalu [rencana slice](docs/frontend/slices.md). Folder apps/web sudah berisi kontrak dan aset. Pertahankan file ini saat membuat scaffold Vite.

**Status** — HTML 04D siap untuk demonstrasi. Paket React berada pada tahap persiapan. Belum ada package.json, entry Vite, komponen, halaman, hook, adapter runtime atau backend. Perintah npm install dan npm run dev baru berlaku setelah scaffold S0 dibuat.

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
