# Dexa WFH · Backend (B1–B2)

Dua proses NestJS 11 dengan satu MySQL 8.4, sesuai [ERD](../../docs/backend/erd.md) dan [kontrak](../../docs/api/contract.md):
- `api` adalah HTTP `127.0.0.1:3000`: `GET /health` dan route `/api/auth/*`.
- `monitoring` adalah Nest TCP internal `127.0.0.1:4001`.

## Dari checkout bersih (PowerShell)

**Prasyarat**
- Node 24. Runtime portable ada di `.s0-tools`, tidak perlu instalasi global.
- MySQL 8.4 di `127.0.0.1:3307` dengan database kosong `dexawfhdev`.
- Akun `dexa_migrate`, `dexa_api` dan `dexa_monitor` sudah dibuat DBA. MariaDB XAMPP di 3306 tidak dipakai.

```powershell
cd C:\Projects\Dexa-WFH
$env:Path = "C:\Projects\Dexa-WFH\.s0-tools\node-v24.24.0-win-x64;$env:Path"   # opsional, hanya sesi ini
npm.cmd --prefix apps/backend ci
if (-not (Test-Path apps/backend/.env)) { Copy-Item apps/backend/.env.example apps/backend/.env }   # lalu isi password
npm.cmd --prefix apps/backend run build
npm.cmd --prefix apps/backend run migration:show
npm.cmd --prefix apps/backend run migration:run
# DBA menjalankan "Hak akses runtime" di bawah, sekali saja.
npm.cmd --prefix apps/backend run seed:dev
npm.cmd --prefix apps/backend run start:monitoring   # terminal 1
npm.cmd --prefix apps/backend run start:api          # terminal 2
Invoke-RestMethod http://127.0.0.1:3000/health
```

Pemeriksaan repo: `typecheck`, `lint` dan `test` (build lalu `node:test`). Jalankan ulang `build` setelah mengubah source, karena semua perintah memakai JS di `dist`.

## Konfigurasi

- Semua perintah membaca `apps/backend/.env`. File ini diabaikan Git dan tidak pernah ditimpa. Variabelnya dijelaskan di [.env.example](.env.example).
- Nilai dibaca tanpa ekspansi variabel, dan `process.env` tidak dipakai.
- Setiap proses hanya memuat akunnya sendiri, tanpa fallback ke root atau ke akun lain.

`migration:run` dan `seed:dev` hanya mau menulis ke satu target. Sebelum menulis, keduanya memeriksa:
- host dan port `127.0.0.1:3307`, serta `VERSION()` 8.4.x yang bukan MariaDB;
- `@@datadir` di luar XAMPP;
- `DATABASE()` bernilai `dexawfhdev` dan `CURRENT_USER()` sesuai akun yang dikonfigurasi;
- daftar tabel dan histori migration.

Schema yang berisi tabel asing, atau tabel domain tanpa histori, ditolak tanpa perubahan.

Koneksi memakai `time_zone` sesi `+00:00`. `DATETIME(3)` berarti instant UTC, sedangkan `DATE` dikembalikan sebagai string tanggal WIB.

MySQL 8.4 (`caching_sha2_password`) tanpa TLS membutuhkan RSA key server. Pengambilan key itu hanya diizinkan untuk development lokal (`NODE_ENV=development` dan host loopback). Production dan host lain memerlukan TLS, yang belum dikonfigurasi di B1.

## Hak akses SQL minimum

Migration memakai akun DDL:

```sql
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, REFERENCES, INDEX, ALTER ON dexawfhdev.* TO 'dexa_migrate'@'127.0.0.1';
```

**Hak akses runtime** diberikan setelah `migration:run`. Akun api tidak punya DDL maupun DELETE. Akun monitoring hanya SELECT, tanpa akses ke `sessions` maupun `users`.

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

Beberapa grant di atas memiliki alasan khusus:
- `INSERT` pada `divisions` dan `SELECT` pada `migrations` hanya dipakai `seed:dev`. Guard seed membaca histori migration sebelum menulis.
- `monitoring.ping` hanya membaca `divisions`. Model B0 menambahkan `SELECT (id, name)` pada `users` saat monitoring menampilkan nama karyawan.
- `UPDATE` pada `users` dan `employees` juga menjadi syarat `SELECT … FOR UPDATE` di transaksi B0.

## Data dan akun demo

`seed:dev` hanya berjalan di development dan memakai akun api dalam satu transaksi. Isinya:
- enam divisi, 17 karyawan (EMP-001…EMP-017) dan satu Admin HRD;
- riwayat 14 tanggal WIB hingga tanggal seed pertama. Hanya hari kerja, dengan jam 07.00 atau 08.10 WIB;
- foto bukti PNG sintetis yang disimpan privat di `apps/backend/storage` (diabaikan Git).

Pada tanggal seed pertama Nadia sengaja belum absen.

Seed ulang hanya menambah baris yang belum ada. Tanggal acuan diambil dari seed pertama, sehingga dataset tetap sama. Session tidak dibuat, dan data manual tidak diubah.

| Akun | Role | Password awal |
|---|---|---|
| `nadia.putri@dexa.example` (EMP-001) | EMPLOYEE | nilai `SEED_EMPLOYEE_PASSWORD` |
| `ratna.wulandari@dexa.example` | ADMIN_HRD | nilai `SEED_HRD_PASSWORD` |

Hash disimpan dengan format scrypt `node:crypto` (PHC). Enam belas karyawan lain belum memiliki akses awal (`password_hash` NULL), sesuai B0.

## Auth, sesi dan CSRF (B2)

Route API memakai prefix `/api`, misalnya base URL `http://127.0.0.1:3000/api`. `GET /health` tetap publik di luar prefix.

| Route | Syarat | Respons |
|---|---|---|
| `POST /api/auth/login` | Publik. Body JSON `{email, password}` dan `Origin` sama dengan `WEB_ORIGIN` | 200 `User`, cookie `dexa_session`, header `X-CSRF-Token` |
| `GET /api/auth/me` | Sesi valid | 200 `User` dan `X-CSRF-Token` yang sama untuk sesi tersebut |
| `POST /api/auth/logout` | Sesi opsional; bila sesi valid wajib `X-CSRF-Token` | 204 dan cookie dihapus, juga bila sesi sudah tidak ada |

- Cookie berisi token opaque 32 byte: `HttpOnly; SameSite=Lax; Path=/; Max-Age=43200`, dan `Secure` hanya di production. Tabel `sessions` hanya menyimpan SHA-256 token. Masa berlaku absolut 12 jam, dan request GET tidak menulis ke DB.
- Setiap request bersesi memeriksa sesi, `expires_at`, `revoked_at`, `users.is_active` dan, untuk EMPLOYEE, `employees.deleted_at`. Bila gagal: 401 `UNAUTHENTICATED` dan cookie dihapus.
- Login gagal karena alasan apa pun menghasilkan 401 `INVALID_CREDENTIALS` generik. Kegagalan DB menjadi 500 `INTERNAL_ERROR`.
- Setiap mutasi wajib `Origin` yang sama persis dengan `WEB_ORIGIN`. Mutasi bersesi juga wajib `X-CSRF-Token` = base64url(HMAC-SHA256(`CSRF_SECRET`, token sesi)). Bila gagal: 403 `CSRF_TOKEN_INVALID`, dan sesi tidak berubah.
- Guard global mewajibkan sesi untuk semua route kecuali yang ditandai `@Public()`. `@Roles(...)` membatasi role dengan 403 `FORBIDDEN`; role selalu dibaca dari DB.
- CORS hanya untuk `WEB_ORIGIN` dengan credentials dan mengekspos `X-CSRF-Token`. Respons `/api` memakai `Cache-Control: no-store` dan ErrorBody B0.
- `revokeUserSessions` di `src/auth/auth.service.ts` disiapkan untuk transaksi deaktivasi dan soft delete B3, tanpa endpoint.

**Pemetaan adapter HTTP frontend (B6)**
- `VITE_API_BASE_URL=http://127.0.0.1:3000/api`, dan web dibuka di `http://127.0.0.1:5173`, bukan `localhost`.
- Semua request memakai `credentials: 'include'`.
- Simpan `X-CSRF-Token` dari login atau `me` hanya di memori, lalu kirim pada setiap mutasi. Setelah reload atau api restart, ambil ulang lewat `GET /auth/me`.
- 401 dari `me` berarti tamu. 403 `CSRF_TOKEN_INVALID` berarti token perlu diambil ulang.

## Batas B2

- Endpoint hanya `GET /health` dan tiga route auth di atas. Respons health 200 berisi status api, DB dan monitoring. Bila salah satunya belum siap, respons 503 `{"status":"degraded",…}` tanpa detail error.
- Monitoring hanya menangani `monitoring.ping` dan tidak dipakai oleh auth.
- `avatarUrl` selalu `null` sampai route avatar dan upload tersedia.
- Belum ada CRUD, profil, upload, endpoint absensi, query monitoring bisnis, rate limiting login, pembersihan sesi kedaluwarsa, maupun integrasi HTTP React.
- `down()` pada migration hanya untuk rollback eksplisit dan sengaja tidak punya script npm.
