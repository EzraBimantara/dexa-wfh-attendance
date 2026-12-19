# Verifikasi Slice 1

Tanggal: 19 Desember 2026 (Asia/Jakarta). Folder kerja `C:\Projects\Dexa-WFH\apps\web`, branch `feat/s1-auth-shell` dari `main` (`9970f75`, commit S0 `b44666f` adalah ancestor). Cakupan hanya S1. Tidak ada push, merge atau pekerjaan S2.

## Implementasi

- **Auth mock** (`src/api/mock/index.ts`, `mock/auth.ts`): `auth.login`, `me`, `logout` dan `demo.login(role)` memakai seed, store, error, clock, latency dan AbortSignal S0. Session hanya ada di memory store dan identitasnya diturunkan ulang dari dataset pada setiap request. Akibatnya akun nonaktif atau soft delete ditolak saat login, termasuk login cepat, dan session yang sudah berjalan langsung berakhir dengan 401. Setiap transisi menaikkan *revision*, sehingga login yang sudah usang dibuang setelah latency dan tidak menimpa logout atau login yang lebih baru. Logout dan kontrol demo dikecualikan dari simulasi gagal.
- **Session** (`features/auth/session.ts`, `AuthProvider.tsx`): bootstrap `auth.me` memakai TanStack Query (`['auth', mode, 'me']`, staleTime 5 menit). Klasifikasinya: 401 berarti guest; 403, 501, network/5xx dan error lain tampil sebagai layar error dengan tombol Coba lagi. Controller tanpa React mengunci transisi sehingga double submit dan double click hanya menjalankan satu request. Login tidak pernah di-retry otomatis. Logout memanggil `auth.logout` tepat satu kali, membatalkan query, menjalankan cleanup preview yang terdaftar (`onSessionEnd`), membersihkan cache domain dan mutation, lalu melakukan replace ke `/login`. Role selalu diambil dari response session.
- **Login** (`features/auth/LoginPage.tsx`): port 04D dengan react-hook-form dan Zod (email di-trim, password tidak). Halaman ini memuat toggle password, autocomplete, error per field, pesan generik, retry untuk gangguan jaringan yang mengulang aksi terakhir, dan spinner pada tombol yang diklik. Tombol Akun Karyawan dan Akun HRD bertipe `type=button`, memanggil `demo.login` langsung, dan dirender hanya saat `DEV && mock`, sehingga markup-nya terhapus dari build production.
- **Routing** (`routes/`): satu matriks izin (`permissions.ts`) dipakai untuk menu, guard, judul halaman dan returnTo. `RequireSession`, `RequireRole` (role per route, mengikuti pencocokan React Router yang tidak case-sensitive dan menoleransi trailing slash) dan `GuestOnly` selalu redirect dengan `replace`. returnTo hanya disimpan di state router, bukan URL, dan hanya berupa path kanonik dari matriks yang diizinkan untuk role tersebut. Lima halaman privat berisi placeholder. Tersedia juga halaman 403, 404 (versi guest dan versi user), skeleton bootstrap dan layar error sesi. Halaman Foundation S0 kini hanya ada di `/__dev/foundation` (DEV).
- **Shell**: `routes/AppShell.tsx` merangkai `components/layout/{Sidebar,Topbar,PageHeader}`, sehingga komponen layout tidak mengimpor feature. Sidebar mengikuti 04D: lebar 218 px, versi ciut 74 px, label "MENU UTAMA", bar aktif crimson 3 px, footer Mode demo dan Keluar. Di bawah 1024 px tersedia drawer modal. Shell juga punya skip link, focus otomatis ke h1 setelah navigasi, `document.title` per halaman, serta nama dan avatar inisial dari session.
- **Overlay** (`components/ui/Overlay.tsx`): memakai native `<dialog>`, tanpa Radix. Modal dan drawer memakai `showModal`. Mode demo tampil sebagai popover non-modal di samping sidebar pada lebar ≥1024 px dan sebagai bottom sheet modal di bawahnya. Escape, klik backdrop dan klik di luar popover menutup overlay. Focus kembali ke pemicu hanya bila focus masih berada di overlay. Body tidak bisa di-scroll selama overlay terbuka.
- **Mode demo** (`features/demo/DemoControls.tsx`, lazy, DEV+mock): radio enam preset, label skenario aktif, jam WIB berjalan dari `serverNow` ditambah delta monotonic, toggle gangguan 20%, dan reset skenario aktif dengan konfirmasi. Setiap perubahan membersihkan cache domain dan memvalidasi ulang `auth.me`.

## Keputusan draft (perlu konfirmasi)

1. Interface dev-only `demo` di `client.ts` ditambah `state()`, dan `types/auth.ts` ditambah tipe `DemoState` agar label skenario dan jam server bisa ditampilkan. Perubahan ini tidak menyentuh kontrak HTTP.
2. Kredensial sintetis yang hanya berlaku di adapter mock: `nadia.putri@dexa.example` / `DemoKaryawan!2026` dan `ratna.wulandari@dexa.example` / `DemoHRD!2026`. Semua karyawan seed bisa masuk dengan password karyawan yang sama, sehingga uji soft delete di S4 bisa memakai akun mana pun.
3. Pindah skenario mempertahankan session selama akunnya aktif di dataset skenario tersebut. Pada S0 session justru dihapus saat skenario berganti.
4. Di mode HTTP, `auth.me` masih mengembalikan 501 sampai S4. Aplikasi menampilkan layar eksplisit "Layanan belum tersedia" dengan tombol Coba lagi, tanpa form login dan tanpa fallback ke mock.
5. `<BrowserRouter useTransitions={false}>`: tanpa ini, update router React Router 7 berjalan sebagai transition dan dirender setelah pengosongan session. Guard sempat melihat "user kosong di URL privat", lalu menimpa state logout dan menyimpan returnTo basi. Masalah ini ditemukan uji browser dan dikonfirmasi review.
6. Topbar menampilkan judul halaman (`TopbarProps.title`), sedangkan PageHeader memegang satu-satunya h1, sehingga judul tampil dua kali pada placeholder. Akun Karyawan di topbar menjadi tautan ke Profil, sedangkan identitas HRD statis. Logo memakai perisai-centang ditambah wordmark, dan urutan tombol demo Karyawan lalu HRD mengikuti prompt.
7. Satu ekspektasi test S0 diubah (`tests/api.test.ts`). Sebelumnya `demo.login` diharapkan 501 karena masih deferred; S1 mengimplementasikannya. Test sekarang memastikan login demo membuat session nyata (dikonfirmasi `auth.me`) dan endpoint domain tetap 501. Ekspektasi S0 lain tidak berubah.
8. Primitive S0 diperluas tanpa mengubah perilaku lama: Input mendapat `icon`, `inputRef`, `spellCheck`/`autoCapitalize`, dan password tidak pernah di-spellcheck. Button mendapat `fullWidth` dan `iconPosition`. Komponen baru: Avatar, EmptyState, Overlay. `field.ts` kini menampilkan border error saat `aria-invalid` dan memberi placeholder warna `--muted` (sebelumnya #9CA3AF, kontras 2,5:1).

## Hasil pemeriksaan

Node v24.24.0 / npm 11.21.3 (portable `.s0-tools`), dijalankan lewat CMD.

| Pemeriksaan | Hasil |
|---|---|
| `npm run typecheck` | PASS |
| `npm run lint` | PASS, 0 warning |
| `npm test` | PASS, **74 test** (43 S0 + 31 S1), 0 gagal/skip |
| `npm run build` (production mock) | PASS. Ada dua warning upstream `@__PURE__` Zod yang sama dengan S0. Chunk DemoControls dan Foundation tidak ada. Blok login demo terhapus dari bundle. |
| Build HTTP (`VITE_API_MODE=http`, base URL uji `https://api.dexa.test`, output `.browser-artifacts/http-dist`) | PASS |
| `node scripts/s1-browser-check.mjs` (dev, Edge headless) | PASS, **29/29** |
| `node scripts/s1-browser-check.mjs http://127.0.0.1:4173 --production` | PASS, 5/5: login tanpa tombol demo, login manual berhasil, shell tanpa Mode demo, tidak ada chunk dev, tanpa overflow |
| `node scripts/s1-browser-check.mjs http://127.0.0.1:4174 --http` | PASS, 4/4: layar 501 eksplisit, localStorage mock tidak dibuat, tidak ada request chunk mock/seed |
| `npm run test:browser` (S0: dev `/__dev/foundation`, production, HTTP) | PASS untuk ketiganya |
| `git diff --check` | bersih |

Cakupan 29 cek dev (detail di `dev-report.json`): redirect root, geometri login 390/1440, validasi form kosong, kredensial salah, toggle password tanpa trim, Enter, urutan Tab, kedua tombol demo dari form kosong maupun invalid, double click, deep link guest lalu returnTo (termasuk lintas role yang diabaikan), URL lintas role → 403 tanpa kilatan, 404 versi guest dan user, menu aktif dan focus h1, skip link, drawer 390 (Escape dan focus restore), collapse sidebar, logout batal dan Escape, logout konfirmasi lalu Back (pesan keluar tampil, tanpa konten privat dan tanpa returnTo basi), reload (session memory hilang, dataset identik byte demi byte), ganti role dengan skenario tetap, popover 1440 dan bottom sheet 390, enam preset dengan jam anchor, gangguan dan retry (logout dan Mode demo tetap berfungsi), reset skenario, reduced motion, viewport pendek, overflow, serta console bersih.

Review kode adversarial (4 dimensi, masing-masing diverifikasi ulang) menghasilkan 29 temuan: 21 dikonfirmasi, 1 *plausible* dan 7 dibantah. Yang sudah diperbaiki: urutan logout, border error, placeholder, collapse yang bocor ke mobile, footer drawer, focus restore overlay, focus dan pengumuman setelah logout, spinner pada tombol demo, radio Mode demo saat perubahan berjalan, spasi login 04D, judul topbar pada URL lintas role, target sentuh link 404 guest, spellcheck password, dan pemindahan AppShell ke `routes/`. Daftar yang ditunda ada di bawah.

## Reproduksi (CMD)

```cmd
cd /d C:\Projects\Dexa-WFH\apps\web
set PATH=C:\Projects\Dexa-WFH\.s0-tools\node-v24.24.0-win-x64;%PATH%
npm run typecheck && npm run lint && npm test && npm run build
npm run dev -- --port 5173 --strictPort
:: terminal kedua
node scripts\s1-browser-check.mjs
npm run preview -- --port 4173 --strictPort
:: terminal ketiga
node scripts\s1-browser-check.mjs http://127.0.0.1:4173 --production
:: build HTTP; variabel hanya berlaku di proses cmd ini, .env.local tidak diubah
cmd /c "set VITE_API_MODE=http&& set VITE_API_BASE_URL=https://api.dexa.test&& npx vite build --outDir .browser-artifacts/http-dist --emptyOutDir"
npx vite preview --outDir .browser-artifacts/http-dist --port 4174 --strictPort
node scripts\s1-browser-check.mjs http://127.0.0.1:4174 --http
```

URL lokal: dev http://127.0.0.1:5173/ (login di `/login`), preview mock http://127.0.0.1:4173/, preview HTTP http://127.0.0.1:4174/. Untuk uji manual, gunakan kredensial pada keputusan 2 atau tombol Akun Karyawan/Akun HRD (dev saja). Mode demo ada di footer sidebar, atau di dalam drawer menu pada layar sempit.

Screenshot (diabaikan Git) ada di `apps/web/.browser-artifacts/s1/`: `login-{390,1440}`, `employee-{390,1440}`, `hrd-{390,1440}`, `drawer-390`, `demo-popover-1440`, `demo-sheet-390`, `logout-1440`, `forbidden-1440`, `notfound-1440`, `notfound-guest-1440`, `production-login-{390,1440}`, `production-employee-1440`, `http-{390,1440}`, beserta `dev-`, `production-` dan `http-report.json`. Referensi 04D ada di `.browser-artifacts/s1-reference-04d/`.

## Batas dan hal tertunda

- Mock bukan keamanan production. Kredensial sintetis memang ikut di chunk mock pada build mock. Session hanya ada di memory, jadi reload kembali ke halaman login.
- HTTP sengaja belum memiliki transport, DTO maupun auth nyata (S4). Semua operasi mengembalikan 501 tanpa fallback.
- Uji browser memakai Edge headless di Windows. Ini bukan audit screen reader atau perangkat fisik.
- Ditunda (minor):
  - Popover Mode demo menebak pemicu dari `document.activeElement`. Di Safari dan Firefox macOS, tombol tidak mendapat focus saat diklik, sehingga toggle dan focus restore bisa meleset.
  - Props AppShell, Topbar dan DemoControls belum persis sama dengan kontrak `components.md`.
  - Label login menampilkan tanda `*` dari primitive Input, sedangkan 04D tidak.
  - Radio preset menerapkan skenario pada setiap perpindahan panah, mengikuti perilaku radio native dan dikunci selama perubahan berjalan.
  - Pesan "Anda telah keluar" tersimpan di history state, sehingga muncul lagi bila `/login` di-reload.
- Proses Edge headless sisa sesi S0 (port 9327) tidak dimatikan karena bukan proses sesi ini.
