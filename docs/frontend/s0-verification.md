# Verifikasi Slice 0

Tanggal: 19 Desember 2026 (Asia/Jakarta). Folder kerja `C:\Projects\Dexa-WFH\apps\web`, branch `feat/s0-foundation`. Cakupan hanya S0; tidak ada push atau implementasi fitur S1.

## Implementasi

- Scaffold selektif Vite 6, React, TypeScript strict, Tailwind 3.4, PostCSS/Autoprefixer, ESLint; provider React Router dan TanStack Query. react-hook-form dan Zod tersedia untuk integrasi form berikutnya. Tidak ada UI kit/test runner tambahan.
- `src/components/ui`: Button, Input (termasuk toggle password), Select native, Badge, Skeleton. Halaman `src/dev/Foundation.tsx` hanya di-load pada DEV; angka jam adalah contoh tipografi, bukan waktu domain.
- `src/lib/attendance/rules.ts`: satu sumber state dan klasifikasi; `metrics.ts`: agregasi scope sebelum pagination, null denominator, monthly. Interface existing dipertahankan.
- `src/api/index.ts` dan `select-adapter.ts`: bootstrap promise tunggal, dynamic imports, validasi mode/base URL, tanpa fallback HTTP. Error konsisten dan retry bootstrap.
- `src/api/mock`: clock injeksi, seed deterministik 17 karyawan/6 divisi + Ratna terpisah, interval aktif, storage whitelist Zod, dataset versi 1 per scenario, fallback memory dengan pemberitahuan, session/evidence/GPS in-memory. Evidence juga dipisah per scenario; reset hanya membersihkan scenario yang dipilih.
- Transport: latency 300–700 ms, AbortSignal sebelum/saat/setelah delay, otorisasi sebelum lookup dan diulang setelah latency, failure default off dengan probabilitas 20%, logout/kontrol demo dikecualikan.
- Seluruh file `src/types`, interface `src/api/client.ts`, `tokens.css`, mapping Tailwind, HTML 04D, aset dan favicon existing tidak diubah. `.env.local`, runtime portable, cache, hasil build/test/browser diabaikan Git.

## Environment dan perintah

Node awal v20.18.2, npm 10.8.2. Dependency lint yang telah diperbaiki membutuhkan Node lebih baru; verifikasi final menggunakan **Node v24.24.0 / npm 11.21.3** portable di `.s0-tools`, sesuai target Node 24. Tidak mengubah instalasi global. Semua terminal memakai CMD.

```cmd
cd /d C:\Projects\Dexa-WFH\apps\web
set PATH=C:\Projects\Dexa-WFH\.s0-tools\node-v24.24.0-win-x64;%PATH%
npm run typecheck
npm run lint
npm test
npm run build
npm run dev -- --port 5173 --strictPort
```

Dev: http://127.0.0.1:5173/. Restart dengan perintah dev yang sama setelah Ctrl+C. Preview mock: port 4173. Preview HTTP untuk verifikasi: port 4174, output terpisah di `.browser-artifacts/http-dist`.

## Hasil otomatis

| Pemeriksaan | Hasil |
|---|---|
| `npm run typecheck` | PASS, source aplikasi/config dan graph test strict |
| `npm run lint` | PASS, 0 warning |
| `npm test` | PASS, 43 test, 0 gagal/skip |
| `npm run build` | PASS, production mock |
| Build dengan env HTTP | PASS, output terpisah; base URL contoh tanpa backend nyata |
| Audit dependency saat instalasi final | 0 vulnerability |
| Git whitespace/diff dan perlindungan handoff | Tidak ada perubahan kontrak, token, prototype atau aset |

Build mengeluarkan dua warning upstream dari komentar `@__PURE__` Zod 4.6.7 yang posisinya tidak dikenali Rollup. Rollup membuang komentar tersebut dan build selesai sukses; warning tidak disembunyikan.

43 test mencakup seluruh delapan boundary yang diminta (termasuk 08:01:01 dan 08:12:00), weekend, record sah setelah tutup, timestamp ekuivalen UTC, midnight WIB, future/ineligible/past, serta pending/closed/no-record. Rekonsiliasi 17 eligible, 10 HADIR, 2 TERLAMBAT, 5 kosong menghasilkan checkedIn 12 dan punctuality 83,333…%, berubah kategori tanpa insert. Uji tambahan mencakup monthly/scope, keenam scenario, idempotensi/reload, reset terisolasi, persistence data terlarang, storage gagal, validasi mode, HTTP tanpa fallback, RBAC transport, failure toggle, dan abort.

## Bukti browser

Edge headless terpasang, dikendalikan lewat Chrome DevTools Protocol dengan native WebSocket Node. Script dapat diulang melalui `npm run test:browser` (dev server harus aktif); hasil JSON dan screenshot berada di `apps/web/.browser-artifacts` dan tidak dikomit.

| Mode | Lebar | Hasil |
|---|---|---|
| DEV/mock | 390 dan 1440 px | PASS; screenshot `dev-390.png`, `dev-1440.png`, laporan `dev-report.json` |
| Production/mock | 390 dan 1440 px | PASS; `production-report.json` |
| Production/HTTP | 390 dan 1440 px | PASS; `http-report.json` |

Browser memverifikasi font WOFF2 lokal benar-benar dimuat, semua 5 URL icon HTTP 200, theme-color, ukuran title/padding responsif, angka tabular, warna clock/chart/status dan arsiran. Tidak ada overflow horizontal, error console, atau response resource 4xx/5xx. Screenshot dev pada kedua lebar juga diperiksa visual.

Keyboard Tab menampilkan outline `#334155` dan offset putih di kartu ink; Enter mengaktifkan tombol. Tombol disabled/loading tidak memicu aksi, loading memakai aria-busy, field invalid memiliki label/deskripsi error, dan reduced motion mengatur durasi ke 0. StrictMode/reload mempertahankan isi storage identik tanpa duplikasi. Production tidak memuat chunk halaman Foundation atau UI Mode demo. HTTP tidak meminta chunk mock/fixture dan tidak membuat seed localStorage. Ini pemeriksaan runtime; bundle HTTP masih dapat memiliki chunk mock yang tidak dimuat karena kedua adapter menggunakan dynamic import.

Masalah yang diperbaiki selama verifikasi: watcher Vite sempat berhenti akibat cache Edge terkunci; `.browser-artifacts` dan `.test-dist` kini dikecualikan. Script browser menunggu dokumen baru setelah reload sebelum menguji keyboard. Pemeriksaan headless bukan audit screen reader atau pengujian perangkat fisik; alur produk dan breakpoint tambahan tetap scope S1–S4.

## Keputusan draft dan operasi deferred

- Keterlambatan: floor detik/60, minimum 1 bila positif; 08:00:01 dan 08:01:01 = 1 menit. Presisi keputusan jam adalah detik.
- CLOSED_TODAY mulai 17.00 sampai midnight WIB, kemudian TANPA_CATATAN untuk tanggal lampau. Label bisnis: “Tidak ada catatan”. Status turunan tidak pernah disimpan sebagai record.
- Seed 14 tanggal kalender, eligibleFrom awal seed; interval aktif `[from, to)` (tanggal akhir eksklusif). Snapshot eligibility dan rounding perlu konfirmasi Tahap 2.
- Auth biasa/demo login, seluruh method `employees`, `attendance`, dan `monitoring` masih deferred. Mock memeriksa session/role lebih dahulu (401/403); operasi deferred yang terotorisasi menolak dengan 501 NOT_IMPLEMENTED. `auth.me` membaca session memory dan `auth.logout` membersihkannya. Tidak ada login sukses fiktif.
- Demo plumbing `setScenario`, `setFailureEnabled`, `reset` hanya tersedia DEV/mock; tidak ada UI kontrol demo S0. Integrasi cache antar-role/scenario dan auth UI adalah S1.
- Semua operasi HTTP menolak 501; request HTTP, DTO, multipart, idempotency dan endpoint backend belum dikerjakan. Metadata receipt tidak memiliki foto/GPS; response detail/foto belum tersedia sampai S3. Setelah reload, memory evidence memang kosong; perilaku endpoint photo 404/metadata photoAvailable=false akan diintegrasikan bersama endpoint tersebut.

## Status review

S0 siap untuk review: seluruh pemeriksaan wajib lulus, dengan satu commit lokal S0 sebagai penutup. S1 belum dimulai. Estimasi dua jam efektif bukan pengukuran durasi: ada jeda layanan approval karena kredit workspace serta setup runtime/browser; tidak ada acceptance criteria yang dikurangi karena estimasi.
