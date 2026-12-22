# Dexa WFH · Backend (B1–B5)

Dua proses NestJS 11 dengan satu MySQL 8.4, sesuai [ERD](../../docs/backend/erd.md) dan [kontrak](../../docs/api/contract.md):
- `api` adalah HTTP `127.0.0.1:3000`: `GET /health`, route `/api/auth/*`, `/api/divisions`, `/api/employees*`, `/api/attendance*` dan `/api/monitoring*`.
- `monitoring` adalah Nest TCP internal `127.0.0.1:4001` (akun SELECT-only): `monitoring.ping` dan lima pola monitoring HRD B5.

## Dari checkout bersih (PowerShell)

**Prasyarat**
- Node 24. Runtime portable ada di `.s0-tools`, tidak perlu instalasi global.
- MySQL 8.4 di `127.0.0.1:3307` dengan database kosong `dexawfhdev`.
- Database `dexawfhdev` dan akun `dexa_migrate`, `dexa_api` dan `dexa_monitor` dibuat lebih dulu; SQL-nya ada di [README root](../../README.md#21-database-dan-akun-mysql). MariaDB XAMPP di 3306 tidak dipakai.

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
- Monitoring B5 tetap tanpa akses `users`: nama dan avatar karyawan diproyeksikan api (lihat B5), sehingga grant di atas tidak berubah.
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

Hash disimpan dengan format scrypt `node:crypto` (PHC). Enam belas karyawan lain dari seed belum memiliki akses awal (`password_hash` NULL), sesuai B0. Karyawan yang dibuat HRD lewat API di luar production mendapat password awal `SEED_EMPLOYEE_PASSWORD` (lihat Master karyawan).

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
- `revokeUserSessions` di `src/auth/auth.service.ts` dipakai transaksi deaktivasi dan soft delete B3.

**Pemetaan adapter HTTP frontend (B6)**
- `VITE_API_BASE_URL=http://127.0.0.1:3000/api`, dan web dibuka di `http://127.0.0.1:5173`, bukan `localhost`.
- Semua request memakai `credentials: 'include'`.
- Simpan `X-CSRF-Token` dari login atau `me` hanya di memori, lalu kirim pada setiap mutasi. Setelah reload atau api restart, ambil ulang lewat `GET /auth/me`.
- 401 dari `me` berarti tamu. 403 `CSRF_TOKEN_INVALID` berarti token perlu diambil ulang.

## Master karyawan dan profil (B3)

| Route | Akses | Respons |
|---|---|---|
| `GET /api/divisions` | HRD | 200 `Division[]` urut id |
| `GET /api/employees` | HRD | 200 `Page<Employee>` tanpa soft delete. Query `page`, `pageSize`, `search`, `sortBy` + `direction`, `divisionId`, `active` |
| `GET /api/employees/:id` | HRD | 200 `Employee`, termasuk yang soft delete |
| `POST /api/employees` | HRD | 201 `Employee`. Multipart `nik`, `name`, `email`, `divisionId`, `active` (`"true"`/`"false"`), `profilePhoto` opsional; atau JSON dengan `active` boolean tanpa foto |
| `PATCH /api/employees/:id` | HRD | 200 `Employee`. Hanya field yang dikirim, minimal satu field atau foto |
| `DELETE /api/employees/:id` | HRD | 204 soft delete |
| `GET /api/employees/me` | EMPLOYEE | 200 `Employee` milik sesi |
| `PUT /api/employees/me/photo` | EMPLOYEE | 200 `Employee`. Multipart `profilePhoto` |
| `GET /api/employees/:id/avatar` | HRD atau karyawan pemilik | Biner JPEG/PNG, `Cache-Control: private, no-cache`, ETag |

- Semua route memakai guard B2. Origin, sesi, `X-CSRF-Token` dan role diperiksa sebelum body multipart dibaca. Status dan ErrorBody mengikuti B0 §8 dan §10. Konflik NIK/email menjadi 409 `EMPLOYEE_CONFLICT`; error DB lain tetap 500.
- Create, update, deaktivasi, reaktivasi dan soft delete masing-masing satu transaksi atas `users`, `employees`, `employee_active_periods` dan pencabutan `sessions`, mengikuti aturan ERD. Soft delete memakai UPDATE; absensi, foto bukti dan avatar tetap.
- Akun baru selalu EMPLOYEE. Di luar production, bila `SEED_EMPLOYEE_PASSWORD` diisi, `password_hash`-nya adalah hash scrypt password itu (salt acak per akun, dihitung sebelum transaksi) sehingga karyawan langsung bisa login dengan password yang sama dengan Nadia. Bila kosong, atau di production, `password_hash` NULL sehingga belum bisa login sampai password disiapkan operator. Tidak ada endpoint password.
- Foto profil JPEG/PNG maksimal 2 MiB, dibatasi saat upload. Isi diperiksa dari byte dengan helper `inspectPhoto` di `src/employees/photo.ts`, yang juga dipakai foto bukti B4:
  - Magic byte dan dimensi.
  - Container: PNG utuh sampai IEND dengan CRC benar; JPEG dengan frame, scan dan EOI.
  - Decode seluruh piksel dengan `sharp` (`failOn: 'warning'`, maksimal 50 megapiksel), tanpa menyimpan hasil decode. Gagal decode → `UNREADABLE`.
  - Tidak ada kompresi, resize atau thumbnail; file disimpan apa adanya.
- File avatar disimpan privat di `storage/avatars/<uuid>.<ext>` tanpa menimpa. File baru dihapus bila transaksi gagal, dan avatar lama dihapus setelah commit. Folder storage tidak dilayani sebagai static.
- `avatarUrl` = `API_BASE_URL/employees/{id}/avatar?v={updatedAt ms}`, sama di DTO Employee dan `auth.me`. `OFFICE_EMAIL_DOMAIN` menentukan domain email karyawan. Keduanya punya default development di [.env.example](.env.example).

**Catatan adapter HTTP (B6)**
- `<img src={avatarUrl}>` tanpa `crossOrigin` mengirim cookie karena web dan API sama-sama di host `127.0.0.1` (same-site).
- `use-profile-photo` sudah menyalin `avatarUrl` ke cache `auth.me`. Setelah `employees.update` oleh HRD, invalidasi list dan detail. Pengguna yang dinonaktifkan atau dihapus menerima 401 pada request berikutnya.
- Error foto profil memakai `fields.profilePhoto` (B0). Mock masih memakai `fields.photo`, tetapi `EmployeeForm` sudah membaca `profilePhoto`.

## Absensi WFH (B4)

| Route | Akses | Respons |
|---|---|---|
| `GET /api/attendance/state` | EMPLOYEE | 200 `AttendanceState` hari ini (WIB) dengan `serverNow` |
| `GET /api/attendance/calendar?month=YYYY-MM` | EMPLOYEE | 200 `AttendanceDay[]` untuk seluruh tanggal bulan itu |
| `GET /api/attendance/history?month=YYYY-MM` | EMPLOYEE | 200 `Page<AttendanceDay>`. Query `page`, `pageSize` (1–100, default 10), `search`, `status`, `sortBy` (`date`/`lateMinutes`) + `direction` |
| `POST /api/attendance` | EMPLOYEE | 201 `AttendanceRecord`. Multipart `photo`, `latitude`, `longitude`, `accuracyMeters`, `capturedAt` (ISO dengan zona waktu), header `Idempotency-Key` |
| `GET /api/attendance/:id/receipt` | EMPLOYEE pemilik | 200 `AttendanceRecord`, metadata saja |

- Jam resmi adalah jam server WIB, Senin–Jumat:
  - 06.00.00–08.00.00 → `HADIR` dengan 0 menit.
  - 08.00.01–16.59.59 → `TERLAMBAT` floor(detik/60), minimal 1 menit.
  - Sebelum 06.00, mulai 17.00 atau akhir pekan → 422 `ATTENDANCE_WINDOW_CLOSED`.
  - Tanggal, status dan menit diambil dari satu `now` sesudah lock dan penyimpanan file. Request yang melewati 17.00 atau tengah malam ditolak, tidak dicatat ke tanggal baru.
- Tanggal sebelum `eligible_from` atau di luar periode aktif menghasilkan 422 `NOT_ELIGIBLE`, dan kalender menampilkannya sebagai `INELIGIBLE`.
- Kalender dan riwayat memakai tiga query per bulan, tanpa query per tanggal. Riwayat hanya berisi hari kerja eligible sampai hari ini. `CLOSED_TODAY` hanya muncul tanpa filter status.
- Submit (B0 §7) berjalan dalam satu transaksi dengan urutan:
  1. Lock baris `employees` + `users` (`FOR UPDATE`).
  2. Periksa ulang sesi, akun aktif dan kepemilikan.
  3. Cek replay `(employee, Idempotency-Key)`.
  4. Tulis file.
  5. Cek eligible.
  6. Cek sudah absen → 409 `ALREADY_CHECKED_IN`.
  7. Cek jendela waktu.
  8. INSERT.
- Idempotency:
  - Key dan fingerprint sama → 201 dengan body asli dan `Idempotency-Replayed: true`, juga sesudah 17.00.
  - Key sama dengan fingerprint berbeda → 409 `IDEMPOTENCY_KEY_REUSED`.
  - Fingerprint = SHA-256 byte foto + lokasi ternormalisasi (B0).
  - UNIQUE (employee, tanggal) dan (employee, key) menjadi pengaman akhir. Error DB lain tetap 500.
- Field multipart harus tunggal dan diparse ketat:
  - Desimal; latitude −90..90; longitude −180..180; akurasi ≥ 0; instant ISO dengan zona waktu. Nilai nol valid.
  - Tidak ada radius kantor, batas akurasi atau usia lokasi, geocoding, maupun pengenalan wajah.
  - `locationLabel` hanya label kasar `Lokasi perangkat · akurasi ±N m`.
- Foto bukti wajib JPEG/PNG, maksimal 5 MiB (5.242.880 byte). Satu byte lebih → 413 `PHOTO_TOO_LARGE`.
  - Isi diperiksa dengan helper foto B3 (container dan decode `sharp`). MIME dan nama file dari client diabaikan; file tidak valid → 422 `INVALID_PHOTO`.
  - File disimpan privat di `storage/attendance/YYYY/MM/<uuid>.<ext>` dengan nama buatan server, terpisah dari avatar.
  - File percobaan dihapus bila transaksi gagal. Bila kegagalan terjadi sesudah INSERT, DB diperiksa dulu, sehingga bukti yang sudah dirujuk tidak pernah dihapus.
- Respons dan log tidak memuat koordinat, foto, path, storage key, fingerprint atau token. Tidak ada route biner foto untuk karyawan. Koordinat, key, MIME dan ukuran foto tersimpan di DB untuk B5 (HRD).
- CORS mengizinkan header `Idempotency-Key` dan mengekspos `Idempotency-Replayed`. Jam dan root storage hanya bisa diganti test lewat `AppModule.register(…, attendance)`; `main.ts` selalu memakai jam server.

**Pemetaan adapter HTTP (B6)**
- `attendance.submit` mengirim multipart: `photo` sebagai Blob dan nilai lokasi sebagai string. `idempotencyKey` dikirim sebagai header `Idempotency-Key`.
- Error `fields.latitude` … `fields.capturedAt` dipetakan ke `location.<nama>`, dan `fields['Idempotency-Key']` ke `idempotencyKey`.
- `sort.field` dan `sort.direction` pada `ListQuery` riwayat menjadi query `sortBy` dan `direction`, sama seperti daftar karyawan B3. Ekspor memakai `pageSize=100`.
- Instant dikirim sebagai ISO UTC (`…Z`). Mock memakai `+07:00` untuk `opensAt` dan `cutoffAt`; instannya sama.
- 403 `FORBIDDEN` memakai pesan B2, bukan pesan mock.

## Monitoring HRD (B5)

| Route (hanya `ADMIN_HRD`) | Pola TCP | Respons |
|---|---|---|
| `GET /api/monitoring?date=YYYY-MM-DD` | `monitoring.list` | 200 `Page<MonitoringRow>`. Query `divisionId`, `status`, `search` (nama, NIK), `page`, `pageSize` (1–100, default 10), `sortBy` (`name`/`nik`/`checkedInAt`) + `direction`; default `checkedInAt desc` |
| `GET /api/monitoring/summary` | `monitoring.summary` | 200 `DashboardSummary`. `date` opsional (default hari ini WIB, di-echo), `divisionId` opsional |
| `GET /api/monitoring/:attendanceId` | `monitoring.detail` | 200 `MonitoringDetailData`: record B4, lokasi presisi, `photoAvailable` |
| `GET /api/monitoring/:attendanceId/photo` | `monitoring.detail` (metadata) | 200 byte JPEG/PNG asli, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` |
| `GET /api/monitoring/employees/:employeeId/history?month=YYYY-MM` | `monitoring.employeeHistory` | 200 `Page<AttendanceDay>`, query sama dengan riwayat B4 |
| `GET /api/monitoring/employees/:employeeId/summary?month=YYYY-MM` | `monitoring.employeeSummary` | 200 `EmployeeAttendanceSummary` sebulan penuh |

- Read-only, tanpa endpoint mutasi. AuthGuard memeriksa sesi (401) dan role (403) dari DB sebelum validasi dan lookup, termasuk untuk ID yang tidak ada dan foto.
- Alur: api memvalidasi input (422), lalu `ClientProxy.send` berisi query tervalidasi + `asOf` (satu snapshot jam server per request) dengan timeout 3 detik. Monitoring memvalidasi ulang payload dan menghitung dengan akun `dexa_monitor`. Cookie, token, password dan role tidak pernah lewat TCP.
- Monitoring mati, koneksi putus atau tidak menjawab dalam 3 detik → 503 `MONITORING_UNAVAILABLE`, tanpa fallback, query pengganti atau angka nol. Auth, master karyawan dan absensi karyawan tetap berjalan, dan koneksi dibuka ulang pada request berikutnya setelah monitoring hidup kembali. Error 4xx dari monitoring diteruskan apa adanya; kegagalan lain → 500 `INTERNAL_ERROR`, dengan log yang hanya berisi pola dan kode.
- Roster tanggal D adalah karyawan yang eligible pada D menurut `eligible_from` dan interval aktif B3, termasuk soft delete dan karyawan tanpa record. Klasifikasinya memakai `classifyDay` B4 yang sama dengan riwayat karyawan. Hari libur, tanggal depan dan hari tidak eligible tidak masuk penyebut.
- KPI:
  - `checkedIn` = `onTime` (`HADIR`) + `late` (`TERLAMBAT`).
  - `pending` hanya `BELUM_ABSEN`, yaitu hari ini sebelum 17.00 WIB.
  - `noRecord` = hari lampau tanpa record. `closedWithoutRecord` = hari ini mulai 17.00 tanpa record (tampil di "Semua").
  - `punctualityPct` = 100·onTime/checkedIn, atau null bila checkedIn 0. `eligible` = jumlah keempat kelompok.
- Tanggal dan divisi adalah filter global: KPI dan tren dihitung dari roster penuh sebelum status, search, sort dan halaman tabel. Rentang sah adalah `availableFrom` (MIN `eligible_from`) sampai hari ini WIB; di luar itu 422 `DATE_OUT_OF_RANGE`.
- Tren berisi maksimal 7 hari kerja Senin–Jumat sampai `date`, terlama dahulu, termasuk hari bernilai nol, dan tidak sebelum `availableFrom`. Query dibatasi rentang tanggal, tanpa query per karyawan atau per tanggal.
- Nama dan avatar diproyeksikan api lewat helper B3 `EmployeesService.identities` (`dexa_api`), satu query untuk ID dari monitoring. Status, search nama/NIK, sort (collator numerik B0, baris tanpa jam selalu terakhir, tie NIK lalu id) dan halaman dihitung api atas seluruh roster scope.
- Detail dan foto memakai `attendanceId`; riwayat dan ringkasan memakai `employeeId`, yang tetap sama walau NIK atau divisi berubah. Record yang tidak lolos `classifyDay` (misalnya sesudah `asOf`) → 404 `ATTENDANCE_NOT_FOUND`.
- Foto:
  - Monitoring hanya mengirim metadata B4 (key dan MIME) lewat TCP.
  - Api memeriksa pola key bukti, membuka file di storage bukti privat dan men-stream byte asli.
  - Tidak ada byte foto di TCP atau JSON, path dari client, folder statis, maupun pengganti avatar.
  - File hilang → detail 200 `photoAvailable: false` dan foto 404 `PHOTO_NOT_FOUND`. Error I/O lain → 500.
- Koordinat presisi hanya ada di detail HRD. List, summary, riwayat dan log tidak memuat koordinat, key, path atau foto. Receipt karyawan B4 tidak berubah.

**Pemetaan adapter HTTP (B6)**
- `monitoring.list(filter)`: `sort {field, direction}` → `sortBy`, `direction`. `divisionId`, `status`, `search`, `page` dan `pageSize` dikirim apa adanya. Ekspor CSV yang ada meminta `pageSize=100` per halaman.
- `monitoring.summary(scope)`: `date` opsional. UI memakai `date` dan `availableFrom` dari respons.
- `monitoring.detail(id)` → JSON. `monitoring.photo(id)` → `response.blob()`.
- `monitoring.employeeHistory(employeeId, filter)` memakai pemetaan riwayat B4. `monitoring.employeeSummary(employeeId, month)` → `?month=`.
- Perbedaan dengan mock:
  - Sort nama/NIK memakai collator numerik B0; mock memakai `localeCompare` tanpa numeric.
  - Input divalidasi sebelum lookup, sehingga ID karyawan tak dikenal dengan `month` invalid → 422 (mock 404).
  - Pesan 503 berasal dari server.

## Batas saat ini (B5)

- Respons health 200 berisi status api, DB dan monitoring. Bila salah satunya belum siap, respons 503 `{"status":"degraded",…}` tanpa detail error.
- Divisi pada roster dan tren adalah divisi karyawan saat ini, karena schema tidak menyimpan riwayat divisi.
- Status, search, sort dan halaman monitoring dihitung di memori api atas roster satu tanggal (maksimal sebanyak karyawan). Tidak ada cache, Redis atau broker.
- Saat koneksi ke monitoring terputus, ClientTCP Nest mencatat error transport (misalnya `ECONNRESET`) beserta stack di log api. Respons tetap 503 tanpa detail.
- Search, sort dan pagination karyawan dihitung di memori atas seluruh hasil filter SQL. Cara ini menjaga collator numerik B0 (EMP-2 sebelum EMP-10) dan cukup untuk ukuran master karyawan.
- Validasi foto memakai level `failOn: 'warning'` yang dianjurkan `sharp` untuk input tidak tepercaya:
  - Sebagian JPEG kamera dengan warning libjpeg yang tidak berbahaya juga ditolak; pengguna dapat mengambil ulang atau memilih file lain.
  - Gambar di atas 50 megapiksel ditolak, sedangkan frontend belum memeriksa batas ini.
- File bukti tanpa rujukan DB bisa tertinggal bila proses mati antara penulisan file dan commit, atau bila pemeriksaan DB sesudah INSERT gagal. File tersebut aman dihapus manual; belum ada job pembersihan.
- Tidak ada check-out; hanya satu check-in per hari kerja.
- Belum ada DB test terisolasi, jadi dua hal dicatat untuk final integration testing:
  - Race dua submit dengan pemenang yang benar-benar commit (pihak kalah → 409 atau replay).
  - Persistensi record dan file bukti setelah restart.
  - Yang sudah teruji: serialisasi lock dengan dua koneksi nyata yang di-rollback, dan alur duplicate key lewat injeksi error.
- Belum ada CRUD divisi, provisioning password, rate limiting login, pembersihan sesi kedaluwarsa, maupun integrasi HTTP React (B6).
- `down()` pada migration hanya untuk rollback eksplisit dan sengaja tidak punya script npm.
