# Verifikasi Slice 2

Tanggal: 20 Desember 2026 (Asia/Jakarta). Folder kerja `C:\Projects\Dexa-WFH\apps\web`, branch `feat/s2-employee-dashboard` dari `main` `f2f8cf4` (merge PR #2; commit S1 `9ccee6f` adalah ancestor). Cakupan hanya S2. Tidak ada push, merge atau pekerjaan S3.

## Ringkasan implementasi

- **Mock API** (`src/api/mock/attendance.ts`, wiring di `mock/index.ts`): `attendance.state`, `calendar(month)`, `submit`, `receipt(id)` dan `employees.self`. Semuanya memakai seed, store, transport, RBAC, clock, latency dan AbortSignal yang ada. Klasifikasi selalu lewat `rules.ts`. Setiap request terikat pada konteks saat mulai (revision session, scenario, dataset, user, tanggal kerja); konteks usang dibuang sebagai abort. Submit memvalidasi foto (magic bytes + header JPEG/PNG, maks 5 MiB, `src/lib/files/evidence.ts`) dan lokasi (`src/api/attendance-schema.ts`) sebelum critical section. Critical section sinkron menjalankan lookup idempotency → eligibility → duplikasi → jendela waktu → commit, sehingga replay identik setelah 17.00 tetap mengembalikan record yang sama. Foto dan lokasi presisi hanya di map in-memory per scenario; localStorage hanya menyimpan metadata dengan label lokasi kasar. `history`, `monitoring.*` dan operasi HRD tetap 501 setelah cek role.
- **Data UI** (`src/features/attendance/queries.ts`): key lewat `domainKey`, staleTime sesuai architecture §8, state di-refetch saat mount/focus/reconnect dan tepat setelah 06.00, 08.00.01, 17.00 dan tengah malam WIB. Jam tampilan = `serverNow` + delta monotonic (`clock-sync.ts`), tidak memakai jam perangkat. Submit memanggil ApiClient langsung (bukan useMutation) sehingga File dan koordinat tidak pernah masuk cache Query/Mutation; idempotency key dipakai ulang hanya untuk objek foto dan lokasi yang sama (`submit-flow.ts`).
- **Dashboard** (`src/features/employee-dashboard/EmployeeDashboardPage.tsx`, route lazy): sapaan + intro per state, ClockCard dan kalender dua kolom seimbang (container query, menumpuk di bawah ±764 px), "Ringkasan bulanan" dengan ArrivalChart tujuh hari kerja dan empat StatCard. Bulan kalender di `?month=YYYY-MM` tervalidasi (batas: bulan berjalan dan `eligibleFrom`).
- **Komponen**: `ClockCard`, `RequirementTile`, `AttendanceCalendar` (grid roving-focus, tooltip hover/focus, popover tap/Enter, legend filter), `ArrivalChart`, `MonthlySummary`, `StatCard`, `AttendanceDialog` (lokasi, kamera/unggah, prediksi status, alasan tombol nonaktif), `AttendanceSuccess`, `AttendanceReceipt` (metadata saja), `AttendanceIdentity`. Overlay S1 diperluas (ukuran, layout sectioned, footer, `dismissOnBackdrop`).
- **Lab DEV** `/__dev/s2-lab` (seperti Foundation S0): fixture sintetis dari `rules.ts`, hanya DEV, tidak ada di bundle production.

File baru utama: `src/api/attendance-schema.ts`, `src/api/mock/attendance.ts`, `src/lib/files/evidence.ts`, `src/features/attendance/**`, `src/features/employee-dashboard/**`, `src/components/ui/StatCard.tsx`, `src/dev/S2Lab.tsx`, `src/dev/s2-lab/**`, `scripts/s2-browser-check.mjs`, `tests/{attendance-api,attendance-flow,evidence,calendar-model,chart-model,clock-card-model,capture-model}.test.ts`. File S0–S1 yang diubah: `api/demo-options.ts`, `api/mock/{index,schema,store,clock}.ts`, `components/ui/{Overlay,Button}.tsx`, `features/auth/session.ts`, `lib/attendance/metrics.ts`, `lib/date-time/format.ts`, `routes/{router,AppShell}.tsx`, `styles/global.css`, `scripts/{browser-session,s1-browser-check}.mjs`, `tests/{metrics,session}.test.ts` (tambahan test, ekspektasi lama tidak diubah).

## Keputusan draft (perlu konfirmasi)

1. Tidak ada method ApiClient baru. Identitas dialog memakai `employees.self`; ringkasan memakai `metrics.monthlyBreakdown` (helper baru, tipe wire tidak berubah) agar catatan "Dari N hari kerja" bisa diisi.
2. Schema persistence: `locationLabel` boleh string 1–80 karakter yang tidak menyerupai koordinat. Label: "Lokasi simulasi (Surabaya)" untuk lokasi simulasi DEV, "Lokasi perangkat · akurasi ±N m" untuk GPS perangkat. Mock memberi label simulasi berdasarkan kecocokan koordinat dengan `DEMO_LOCATION` (heuristik mock).
3. Lokasi simulasi hanya lewat tombol eksplisit "Gunakan lokasi simulasi" di DEV + mock, digerbang statis sehingga hilang dari bundle production/HTTP.
4. S1 diubah seperlunya: `changeDemo` kini menjalankan cleanup `onSessionEnd` (kamera, preview, dialog ikut tertutup saat ganti scenario/reset); AppShell menunggu heading halaman lazy sebelum memfokuskannya; Button mendapat `autoFocus`/`describedBy`; Overlay mendapat `size`, `layout="sectioned"`, `footer`, `dismissOnBackdrop` dan menolak penutupan paksa browser saat busy.
5. Jam preset tidak lagi mulai sebelum check-in terakhir yang tersimpan di scenario itu (setelah reload atau pindah scenario lalu kembali), supaya state, kalender dan submit konsisten. Seed baru tetap mulai di anchor; ekspektasi S0–S1 tidak berubah.
6. Heading h1 dashboard adalah sapaan 04D ("Selamat pagi, Nadia!"); judul route, topbar dan `document.title` tetap "Dashboard". Cek browser S1 disesuaikan hanya pada perbandingan teks heading dashboard.
7. Format waktu id-ID dengan titik (07.30.05, 06.00–08.00) di semua layar; 04D memakai titik dua.
8. Legend kalender: Hadir, Terlambat, Belum absen, Tidak ada catatan (tanpa chip Libur, tanpa warna merah). Label hari tanpa status: Libur, Belum berlangsung, Di luar periode data. CLOSED_TODAY "Absensi ditutup".
9. ArrivalChart memakai tujuh **hari kerja** (04D: tujuh hari kalender), pill jam hanya saat hover/focus/tap, sumbu dapat turun ke 06.30 untuk jam 07.00 seed.
10. Ketepatan waktu selalu satu desimal ("71,4%"); StatCard mendapat prop `unit`.
11. Pose Deka mengikuti components.md §10.1; success TERLAMBAT memakai `deka-working`.
12. Receipt karyawan hanya metadata: tanpa foto, peta, koordinat atau link OpenStreetMap (04D menampilkannya).
13. Tidak dibangun (sesuai prompt S2): "Riwayat absensi terbaru", "Panduan Deka", tombol "Foto demo", prefill lokasi demo.
14. Kode error mock: 409 `ALREADY_CHECKED_IN` / `IDEMPOTENCY_KEY_REUSED` / `ATTENDANCE_CONTEXT_CHANGED`; 422 `ATTENDANCE_WINDOW_CLOSED`, `NOT_ELIGIBLE`, `VALIDATION_ERROR`, `INVALID_PHOTO`, `INVALID_MONTH`; 413 `PHOTO_TOO_LARGE`.
15. Props beberapa komponen berbeda dari components.md (mis. `MonthlySummaryProps = { month, breakdown }`, dialog memegang state lokasi/kamera sendiri); kontrak resmi perlu diselaraskan.

## Hasil pemeriksaan

Node v24.24.0 / npm 11.21.3 (portable `.s0-tools`).

| Pemeriksaan | Sebelum (baseline) | Sesudah |
|---|---|---|
| `npm run typecheck` | PASS | PASS |
| `npm run lint` | PASS | PASS, 0 warning |
| `npm test` | PASS, 74 test | PASS, **237 test** (74 S0–S1 + 163 S2), 0 gagal |
| `npm run build` | PASS, 2 warning Zod | PASS, 2 warning `@__PURE__` Zod yang sama. Chunk utama 485 kB; dashboard (54 kB), dialog (26 kB), receipt, success terpisah |
| Build HTTP (`VITE_API_MODE=http`, base URL uji `https://api.dexa.test`) | — | PASS |
| `node scripts/s2-browser-check.mjs` (dev) | — | PASS, **36/36** |
| `... http://127.0.0.1:4173 --production` | — | PASS, 7/7 (tanpa demo, tanpa lokasi simulasi, lab 404, tanpa chunk dev) |
| `... http://127.0.0.1:4174 --http` | — | PASS, 4/4 |
| `node scripts/s1-browser-check.mjs` (dev, regresi) | 29/29 (S1) | **29/29** setelah perbaikan predikat test (sebelumnya 28/29 intermiten, lihat di bawah) |
| S1 production / HTTP (regresi) | 5/5, 4/4 | PASS 5/5, 4/4 |
| `npm run test:browser` (S0, dev) | PASS | PASS |
| `git diff --check` | — | bersih |

Cek dev S2 mencakup keenam preset (badge, countdown, tombol), dialog (lokasi, kamera palsu Edge, kamera ditolak lalu unggah JPEG valid, file > 5 MiB dan bukan gambar ditolak, tombol konfirmasi nonaktif dengan alasan), submit 07.30 (Hadir) dan 08.12 (Terlambat N menit) setelah reset, klik ganda = satu record, tidak ada foto/koordinat di DOM setelah sukses, receipt metadata saja, probe `monitoring.photo` sebagai karyawan = 403, kalender (hover, keyboard, sentuh, filter, batas bulan), pill chart, pindah HRD lalu kembali, logout saat kamera hidup, gangguan + retry tanpa record ganda, reduced motion, overflow 1440/390/320, viewport pendek, mobile 390 dan console bersih.

**Regresi S1 `failure-and-retry` (selesai, bug test).** Cek ini gagal intermiten dengan "Timeout 3000 ms: retry started". Predikat menunggu `$('.login-card form[aria-busy="true"]') || …` mengembalikan elemen `<form>`. CDP `returnByValue` tidak bisa menserialisasinya ("Object reference chain is too long", akibat properti expando React yang siklik), dan `until()` menganggap error itu sebagai "belum". Jendela busy retry tidak pernah terlihat. Bila retry pertama kembali terkena simulasi gangguan 20%, cek habis waktu. Aplikasi berperilaku benar: klik mencapai "Coba lagi", retry dimulai dan field kata sandi tetap terisi. Kesan "kata sandi kosong" berasal dari screenshot kegagalan: `shot()` sengaja mengosongkan kata sandi sebelum memotret, lalu react-hook-form memvalidasi ulang. Dashboard S2 tidak berperan. Dengan `Math.random` halaman dikendalikan agar retry pertama pasti gagal lagi, predikat lama gagal 6/6 (setup HRD tanpa dashboard maupun karyawan), sedangkan predikat yang dibungkus `!!(…)` lulus 6/6.

**Review kode.** Review adversarial dimensi privasi dan kebenaran logika selesai; temuan yang dikonfirmasi sudah diperbaiki: dialog bisa tertutup paksa saat submit (Escape berulang) sambil menyimpan foto/koordinat, refresh batas waktu tidak pernah terpicu, jam berjangkar ke `serverNow` lama dari cache, batas bawah `?month`, retry chart pada query nonaktif, tombol "Coba lagi" setelah tanggal berganti, dan state belum SUDAH_ABSEN bila refetch setelah sukses gagal. Dimensi lifecycle/aksesibilitas dan visual dihentikan sebelum selesai untuk menghemat kuota.

## Perbandingan visual dengan 04D

Komposisi, proporsi, kartu ink ClockCard, tile, rail, kalender, chart, StatCard (satu kartu crimson), dialog, success dan receipt mengikuti 04D pada 1440 dan 390 px. Perbedaan yang disengaja: format jam bertitik, sapaan sebagai h1, label legend resmi (grid 2 × 2 karena label lebih panjang), tujuh hari kerja di chart, pill hanya saat interaksi, receipt tanpa foto/peta/koordinat, inisial avatar dan nama divisi dari API ("IT"), ukuran tipografi dan tombol mengikuti token (mis. tombol 44 px vs 48 px di 04D), serta bagian 04D yang tidak dibangun (daftar keputusan 13). Screenshot referensi 04D ada di `.browser-artifacts/s2-reference-04d/`.

## Batas dan hal tertunda

- Mock bukan keamanan production. Konkurensi hanya atomik di satu tab: dua tab memiliki store memory masing-masing dan penulisan localStorage terakhir menang; idempotency key hanya in-memory. Unique constraint backend tetap diperlukan.
- `attendance.state` belum mempertimbangkan eligibility (karyawan yang belum eligible hari ini melihat state normal, submit ditolak 422). Relevan saat S4 menambah karyawan.
- Seed hanya mencakup 14 tanggal (mulai 5 Desember), sehingga navigasi bulan sebelum Desember dinonaktifkan dan tidak bisa diuji pada data seed.
- Kamera dan GPS diuji dengan perangkat palsu Edge headless dan override CDP; belum diuji di perangkat fisik, Safari/Firefox, atau pembaca layar.
- Hal tertunda S1 tetap berlaku.

## Reproduksi (CMD)

```cmd
cd /d C:\Projects\Dexa-WFH\apps\web
set PATH=C:\Projects\Dexa-WFH\.s0-tools\node-v24.24.0-win-x64;%PATH%
npm run typecheck && npm run lint && npm test && npm run build
npm run dev -- --port 5173 --strictPort
:: terminal kedua (dev server aktif)
node scripts\s2-browser-check.mjs
node scripts\s1-browser-check.mjs
npm run test:browser
:: preview production
npm run preview -- --port 4173 --strictPort
node scripts\s2-browser-check.mjs http://127.0.0.1:4173 --production
:: build dan preview HTTP; variabel hanya untuk proses cmd ini
cmd /c "set VITE_API_MODE=http&& set VITE_API_BASE_URL=https://api.dexa.test&& npx vite build --outDir .browser-artifacts/http-dist --emptyOutDir"
npx vite preview --outDir .browser-artifacts/http-dist --port 4174 --strictPort
node scripts\s2-browser-check.mjs http://127.0.0.1:4174 --http
```

URL lokal: dev http://127.0.0.1:5173/ (masuk lewat "Akun Karyawan"; Mode demo di footer sidebar), lab komponen http://127.0.0.1:5173/__dev/s2-lab. Restart dev server: hentikan dengan Ctrl+C lalu jalankan lagi `npm run dev -- --port 5173 --strictPort`.

Screenshot (diabaikan Git): `apps/web/.browser-artifacts/s2/01-dashboard-before-open.png` … `20-attendance-receipt-mobile.png`, beserta `dev-`, `production-` dan `http-report.json`. ZIP: `apps/web/.browser-artifacts/s2-screenshots.zip` (20 file).

## Kesiapan review

Seluruh acceptance criteria S2 di slices.md terbukti lewat cek browser dan test unit. Regresi S1 `failure-and-retry` sudah diselesaikan lewat perbaikan test (commit terpisah). Namun review visual, lifecycle serta aksesibilitas belum selesai, sehingga S2 belum memenuhi syarat "semua pemeriksaan wajib lulus". Atas keputusan pengguna, satu commit lokal dibuat sebagai **checkpoint implementasi** dengan pesan "feat(web): implement employee dashboard and attendance submission" (hash: `git log -1 --oneline` pada branch ini). S2 belum siap direview sebagai final sampai review yang tertunda diselesaikan.
