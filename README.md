# Dexa WFH · Absensi Work From Home

Aplikasi absensi WFH untuk **Karyawan** dan **Admin HRD**. Karyawan login, absen sekali per hari kerja dengan foto dan lokasi, lalu melihat riwayat dan profil. HRD memantau kehadiran (read-only), membuka detail dan foto bukti, serta mengelola master karyawan dengan soft delete.

| Bagian | Teknologi | Lokasi |
|---|---|---|
| Frontend | React 19, Vite, TypeScript strict, Tailwind 3.4, React Router, TanStack Query | [apps/web](apps/web) |
| Backend | NestJS 11 dengan dua proses: `api` (HTTP) dan `monitoring` (Nest TCP), TypeORM migration, MySQL 8.4 | [apps/backend](apps/backend) |
| Dokumen | Kontrak API, ERD, arsitektur, komponen, laporan verifikasi | [docs](docs) |

Frontend bisa dijalankan sendiri dengan **mode mock** (tanpa backend dan database) atau terhubung ke backend dengan **mode http**. Keduanya memakai ApiClient yang sama.

## Preview dan demo

Preview mode mock berjalan di GitHub Pages tanpa backend: **https://ezrabimantara.github.io/dexa-wfh-attendance/**. Datanya sintetis dari adapter mock, sesi hanya hidup di memori tab, dan jamnya mengikuti WIB nyata sehingga tombol absen aktif pada Senin sampai Jumat pukul 06.00–17.00 WIB. Build diterbitkan otomatis oleh [pages.yml](.github/workflows/pages.yml) pada setiap push ke `main` yang menyentuh `apps/web`; aktifkan sekali lewat Settings → Pages → Source: GitHub Actions.

| Akun preview | Role | Kata sandi |
|---|---|---|
| `nadia.putri@dexa.example` | Karyawan | `DemoKaryawan!2026` |
| `ratna.wulandari@dexa.example` | Admin HRD | `DemoHRD!2026` |

Kredensial di atas hanya dikenal adapter mock dan selalu ditolak backend HTTP.

**Karyawan**: login, dashboard dengan hitung mundur, absen dengan lokasi dan foto, bukti absensi, riwayat, lalu profil.

![Demo Karyawan](docs/media/demo-karyawan.gif)

**Admin HRD**: monitoring harian dengan KPI dan sparkline, pencarian, detail bukti berfoto, master karyawan, tambah karyawan, lalu detail karyawan.

![Demo Admin HRD](docs/media/demo-hrd.gif)

## Prasyarat

- Node.js 24 LTS dan npm 10 atau lebih baru. Node 22.13+ juga didukung (lihat `engines` di kedua `package.json`).
- Git.
- Untuk backend: MySQL 8.4 yang listen di `127.0.0.1:3307`. MariaDB atau XAMPP tidak didukung, karena migrasi dan seed memeriksa versi server, port dan nama database sebelum menulis.

Perintah di bawah memakai Windows CMD dari root repo. Di macOS atau Linux ganti `copy` dengan `cp` dan `cd /d` dengan `cd`; script npm-nya sama.

## 1. Jalan cepat: frontend mode mock, tanpa backend

```cmd
cd /d apps\web
npm ci
copy .env.example .env.local
npm run dev -- --port 5173 --strictPort
```

Buka http://127.0.0.1:5173/. Pada dev server mode mock, halaman login menyediakan tombol **Akun Karyawan** dan **Akun HRD** untuk masuk tanpa mengetik kredensial, dan **Mode demo** (sidebar atau bottom sheet) untuk mengubah skenario jam. Data mock tersimpan di localStorage dengan key `dexa.wfh.mock.v1`; hapus key itu untuk mengulang dari awal. Session, foto dan GPS presisi hanya di memori.

## 2. Setup lengkap: backend dan MySQL

### 2.1 Database dan akun MySQL

Jalankan sebagai root pada MySQL 8.4 di port 3307. Ganti ketiga password.

```sql
CREATE DATABASE IF NOT EXISTS dexawfhdev CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER 'dexa_migrate'@'127.0.0.1' IDENTIFIED BY 'ganti-password-migrate';
CREATE USER 'dexa_api'@'127.0.0.1'     IDENTIFIED BY 'ganti-password-api';
CREATE USER 'dexa_monitor'@'127.0.0.1' IDENTIFIED BY 'ganti-password-monitor';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, REFERENCES, INDEX, ALTER ON dexawfhdev.* TO 'dexa_migrate'@'127.0.0.1';
```

Hak akses runtime untuk `dexa_api` dan `dexa_monitor` diberikan **setelah** migrasi (langkah 2.3), karena tabelnya baru ada saat itu.

Tidak punya MySQL 8.4 lokal? Pakai Docker: `docker run -d --name dexa-mysql -p 127.0.0.1:3307:3307 -e MYSQL_ROOT_PASSWORD=ganti -v dexa-mysql:/var/lib/mysql mysql:8.4 --port=3307`. Port harus diatur pada server (`--port=3307`), bukan hanya pada mapping, karena guard memeriksa `@@port`. Koneksi dari host tiba lewat bridge Docker, jadi ganti `'127.0.0.1'` pada semua `CREATE USER` dan `GRANT` menjadi `'%'`.

### 2.2 Konfigurasi backend

```cmd
cd /d apps\backend
npm ci
copy .env.example .env
```

Isi `apps/backend/.env` (diabaikan Git): tiga `DB_*_PASSWORD` sesuai akun di atas, serta `SEED_EMPLOYEE_PASSWORD` dan `SEED_HRD_PASSWORD` yang berbeda, maksimal 128 karakter. Variabel lain boleh dibiarkan kosong: di development `WEB_ORIGIN`, `CSRF_SECRET`, `API_BASE_URL` dan `OFFICE_EMAIL_DOMAIN` punya nilai bawaan yang cocok dengan Vite di `http://127.0.0.1:5173`. Penjelasan tiap variabel ada di [.env.example](apps/backend/.env.example). Nilai dibaca apa adanya, tanpa `process.env` dan tanpa ekspansi variabel.

### 2.3 Migrasi, hak akses runtime dan seed

Semua perintah backend memakai JS hasil build di `dist`, jadi build dulu.

```cmd
npm run build
npm run migration:show
npm run migration:run
```

Lalu, sebagai root MySQL, berikan hak akses runtime. Akun api tidak punya DDL maupun DELETE; akun monitoring hanya SELECT tanpa `users` dan `sessions`.

```sql
GRANT SELECT, INSERT ON dexawfhdev.divisions TO 'dexa_api'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON dexawfhdev.users TO 'dexa_api'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON dexawfhdev.sessions TO 'dexa_api'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON dexawfhdev.employees TO 'dexa_api'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON dexawfhdev.employee_active_periods TO 'dexa_api'@'127.0.0.1';
GRANT SELECT, INSERT ON dexawfhdev.attendances TO 'dexa_api'@'127.0.0.1';
GRANT SELECT ON dexawfhdev.migrations TO 'dexa_api'@'127.0.0.1';
GRANT SELECT ON dexawfhdev.divisions TO 'dexa_monitor'@'127.0.0.1';
GRANT SELECT ON dexawfhdev.employees TO 'dexa_monitor'@'127.0.0.1';
GRANT SELECT ON dexawfhdev.employee_active_periods TO 'dexa_monitor'@'127.0.0.1';
GRANT SELECT ON dexawfhdev.attendances TO 'dexa_monitor'@'127.0.0.1';
```

Kemudian isi data demo:

```cmd
npm run seed:dev
```

Seed membuat enam divisi, 17 karyawan, satu Admin HRD, riwayat absensi 14 tanggal kerja, dan foto bukti sintetis di `apps/backend/storage` (diabaikan Git). Seed aman diulang karena hanya menambah baris yang belum ada. `migration:run` dan `seed:dev` hanya berjalan dengan `NODE_ENV=development` dan hanya ke `127.0.0.1:3307/dexawfhdev`.

### 2.4 Menjalankan backend

Dua terminal, keduanya di `apps/backend`:

```cmd
npm run start:monitoring
```

```cmd
npm run start:api
```

API listen di `http://127.0.0.1:3000`. `GET /health` menjawab 200 bila api, database dan monitoring siap, atau 503 `degraded` bila salah satunya belum. Halaman monitoring HRD memerlukan proses `monitoring`; bila mati, API menjawab 503 `MONITORING_UNAVAILABLE` tanpa fallback, sedangkan login, master karyawan dan absensi tetap berjalan. Setelah mengubah source backend, jalankan `npm run build` lagi lalu restart prosesnya.

### 2.5 Frontend mode http

Ubah `apps/web/.env.local`:

```
VITE_API_MODE=http
VITE_API_BASE_URL=http://127.0.0.1:3000/api
```

Restart `npm run dev` karena konfigurasi Vite dibaca saat start, lalu buka **http://127.0.0.1:5173/**, bukan `localhost`: cookie sesi SameSite=Lax dan `WEB_ORIGIN` bawaan memakai `127.0.0.1`. Mode http tidak pernah fallback ke mock dan tidak punya tombol login cepat; gunakan akun uji di bawah. Build production: `npm run build` lalu `npm run preview -- --port 4173 --strictPort`.

## Akun uji

| Akun | Role | Password |
|---|---|---|
| `nadia.putri@dexa.example` (EMP-001) | EMPLOYEE | nilai `SEED_EMPLOYEE_PASSWORD` di `.env` backend |
| `ratna.wulandari@dexa.example` | ADMIN_HRD | nilai `SEED_HRD_PASSWORD` di `.env` backend |

Enam belas karyawan seed lainnya tidak punya password (`password_hash` NULL) dan tidak bisa login. Karyawan baru yang dibuat HRD lewat aplikasi otomatis mendapat password awal `SEED_EMPLOYEE_PASSWORD` di luar production, sehingga akun itu langsung bisa dicoba. Di production `password_hash` tetap NULL: tidak ada password universal.

Untuk mode mock, pakai akun preview pada bagian [Preview dan demo](#preview-dan-demo); pada dev server cukup pakai tombol login cepat.

## Pemeriksaan

Jalankan dari folder masing-masing.

| Perintah | Backend `apps/backend` | Frontend `apps/web` |
|---|---|---|
| `npm run typecheck` | `tsc --noEmit` | `tsc` untuk app dan test |
| `npm run lint` | ESLint, 0 warning | ESLint, 0 warning |
| `npm test` | build lalu `node:test` atas `dist/test` | `node:test` atas `tests/**` |
| `npm run build` | `tsc` ke `dist` | typecheck lalu `vite build` ke `dist` |

Browser check frontend memakai Edge headless tanpa dependency tambahan. Dengan dev server aktif, dari `apps/web` jalankan `npm run test:browser`, `node scripts\s1-browser-check.mjs` dan `node scripts\s2-browser-check.mjs`. Screenshot dan report tersimpan di `apps/web/.browser-artifacts` (diabaikan Git). Hasil aktual per slice ada di `docs/frontend/*-verification.md`, dan uji ujung ke ujung backend dan frontend ada di [docs/qa/b7-verification.md](docs/qa/b7-verification.md).

## Aturan domain singkat

- Jam acuan adalah jam server WIB (`serverNow`), bukan jam perangkat. Hari kerja Senin sampai Jumat.
- Absen 06.00–08.00 WIB berstatus HADIR; 08.00.01–16.59.59 TERLAMBAT dengan menit telat; di luar itu jendela tertutup. Satu check-in per hari kerja, foto dan lokasi wajib, tidak ada check-out.
- Karyawan hanya menerima metadata bukti. Foto dan koordinat presisi hanya bisa dibaca HRD.
- Monitoring HRD read-only. Penghapusan karyawan adalah soft delete; NIK dan email yang sudah dihapus tidak dipakai ulang.

Detail ada di [kontrak API](docs/api/contract.md), [ERD](docs/backend/erd.md) dan [rules.ts](apps/web/src/lib/attendance/rules.ts).

## Peta berkas

| Kebutuhan | Lokasi |
|---|---|
| Panduan AI coding dan batas implementasi | [AGENTS.md](AGENTS.md) |
| Kontrak REST (DRAFT v0), status, ErrorBody | [docs/api/contract.md](docs/api/contract.md) |
| ERD dan skema referensi | [docs/backend/erd.md](docs/backend/erd.md) · [schema.sql](docs/backend/schema.sql); migrasi yang berlaku ada di [apps/backend/src/database/migrations](apps/backend/src/database/migrations) |
| Detail backend per slice, grant SQL, batas | [apps/backend/README.md](apps/backend/README.md) |
| Arsitektur frontend, route, guard, caching | [docs/frontend/architecture.md](docs/frontend/architecture.md) |
| Komponen, props, aksesibilitas, peta halaman | [docs/frontend/components.md](docs/frontend/components.md) |
| Mock API dan fixture | [docs/frontend/mock-api.md](docs/frontend/mock-api.md) |
| Spesifikasi desain dan token | [docs/design/design-spec-v2.md](docs/design/design-spec-v2.md) · [tokens.css](apps/web/src/styles/tokens.css) · [assets.md](docs/design/assets.md) |
| Prototype HTML referensi | [Dexa-Absensi-WFH-04D.html](docs/design/reference/Dexa-Absensi-WFH-04D.html), buka langsung di browser |
| Workflow preview GitHub Pages | [.github/workflows/pages.yml](.github/workflows/pages.yml) |
| Rencana slice dan laporan verifikasi | [docs/frontend/slices.md](docs/frontend/slices.md) · `docs/frontend/*-verification.md` · [docs/qa/b7-verification.md](docs/qa/b7-verification.md) |

## Batas saat ini

- Belum ada ganti atau reset password, CRUD divisi, rate limiting login, dan pembersihan sesi kedaluwarsa.
- Backend hanya listen di loopback dan koneksi MySQL belum memakai TLS. Untuk production, `WEB_ORIGIN`, `CSRF_SECRET`, `API_BASE_URL` dan `OFFICE_EMAIL_DOMAIN` wajib diisi; deployment ke hosting belum diuji.
- Kontrak HTTP masih DRAFT v0. Daftar lengkap ada di bagian "Batas saat ini" pada [apps/backend/README.md](apps/backend/README.md#batas-saat-ini-b5) dan di laporan B7.
