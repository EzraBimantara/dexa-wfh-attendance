# Kontrak REST API Dexa WFH

**v1 usulan untuk implementasi (B0).** Dokumen ini satu-satunya kontrak untuk B1–B6.
- Backend B2–B5 tersedia: sesi dan CSRF (B2), master karyawan dan divisi (B3), absensi WFH dengan bukti privat (B4), serta monitoring HRD read-only lewat Nest TCP (B5).
- Adapter HTTP frontend (`apps/web/src/api/http`) memetakan 22 operasi non-demo ApiClient ke route v1: Karyawan (B6A) dan HRD (B6B), tanpa placeholder 501 atau fallback ke mock. `demo` hanya ada di mode mock.

Model data ada di [erd.md](../backend/erd.md) dan [schema.sql](../backend/schema.sql).

**Rujukan yang tetap berlaku**
- [ApiClient](../../apps/web/src/api/client.ts) adalah port frontend.
- [Tipe domain](../../apps/web/src/types/index.ts) adalah model internal. Perbedaan wire dipetakan di adapter HTTP (§11), bukan di komponen.
- [Mock API](../frontend/mock-api.md) dan tesnya adalah perilaku acuan. Source dan tes aktual mengalahkan DRAFT lama.

**Aturan perubahan**
- Saat kontrak berubah, perbarui dokumen, tipe, mock dan tes dalam slice yang sama.
- Laporkan beda aturan bisnis kepada pemilik produk.

## 1. Lingkup

**Kebutuhan eksplisit PDF Dexa "Fullstack Developer Skill Test"**

PDF tidak ada di repo. Daftar di bawah berasal dari ringkasan prompt B0; PDF-nya sendiri belum dibuka.
- NestJS (JS/TS).
- Database terstruktur dan saling terhubung.
- API dengan konsep microservices dan CRUD lewat API.
- React memanggil API dengan komponen custom.
- Karyawan login lalu absen dengan tanggal dan waktu otomatis serta upload foto bukti WFH.
- HRD menambah dan memperbarui karyawan, serta melihat absensi secara read-only.

**Keputusan aplikasi (bukan dari PDF)**
- Lokasi wajib.
- Jendela waktu WIB dan dua role.
- Profil dan foto profil.
- Riwayat dan kalender.
- Soft delete dan eligibility historis.
- Lima KPI dan tren.
- Idempotency submit.

Tidak ada konflik yang memblokir. Asumsi terbuka dicatat di §13.

**Di luar kontrak**
- Endpoint demo, reset dan skenario waktu.
- CRUD divisi, cuti/izin dan checkout.
- Ekspor CSV di server. CSV tetap dibuat di client.

## 2. Layanan dan alur request

| Proses | Tanggung jawab | Akses DB |
|---|---|---|
| `api` (HTTP publik) | Session, RBAC, validasi, auth, karyawan, profil, submit, avatar dan foto bukti | Baca/tulis; pemilik skema |
| `monitoring` (Nest TCP internal, port privat) | Query HRD read-only: summary, list, detail, employeeHistory, employeeSummary | SELECT-only (akhir `schema.sql`) |

**Pesan TCP**
- Pola: `monitoring.summary`, `monitoring.list`, `monitoring.detail`, `monitoring.employeeHistory` dan `monitoring.employeeSummary`.
- Payload: query yang sudah divalidasi api, ditambah `asOf` = serverNow api.
- Balasan: DTO §6, atau error `{ status, code, message, fields? }` yang diteruskan api apa adanya.
- Timeout 3 detik atau koneksi gagal menghasilkan 503 `MONITORING_UNAVAILABLE`.

**Contoh alur `GET /monitoring/summary?divisionId=3`**
1. Api membaca cookie `dexa_session` dan mencari `sessions.token_hash`. Session harus masih berlaku, dan user harus `ADMIN_HRD` yang aktif. Jika tidak, hasilnya 401 atau 403.
2. Api memvalidasi query (422), lalu mengirim `monitoring.summary { asOf, divisionId: "3" }`.
3. Monitoring menentukan tanggal WIB dari `asOf` dan menyusun roster eligible divisi itu. Setiap karyawan diklasifikasi, lalu metrik dan tren dihitung.
4. Api membalas `200 DashboardSummary`. Field `date` berisi tanggal yang dipakai.

**Library bersama**
- `rules.ts`, `metrics.ts`, `history.ts` dan `labels.ts` diport ke library backend bersama, misalnya `libs/attendance-core`.
- Port ini diuji dengan tabel kasus yang sama dengan tes frontend.

## 3. Session, CSRF dan akses awal

**Session**
- Login sukses membuat token acak 32 byte dan menyimpannya di cookie `dexa_session`.
  - Atribut cookie: `HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age=43200`.
  - `Secure` ditambahkan di HTTPS.
- DB hanya menyimpan SHA-256 token tersebut. Session berakhir secara absolut setelah 12 jam, tanpa sliding.
- Setiap request memeriksa empat hal:
  - session ada;
  - `revoked_at` masih NULL dan `expires_at` belum lewat;
  - `users.is_active = 1`;
  - untuk EMPLOYEE, `employees.deleted_at IS NULL`.
- Jika salah satunya gagal, server membalas 401 `UNAUTHENTICATED` dan menghapus cookie. Reload memanggil `GET /auth/me` dengan cookie yang sama.

**Logout**
- Logout mengisi `revoked_at`, menghapus cookie dan membalas 204.
- Logout idempoten: request tanpa session tetap mendapat 204.

**Deaktivasi**
- Deaktivasi dan soft delete mencabut semua session user dalam transaksi yang sama.
- Reaktivasi tidak menghidupkan session lama.

**CSRF**
- Login dan `me` mengirim header respons `X-CSRF-Token`, berisi base64url dari HMAC-SHA256(secret server, token session).
- Header ini wajib pada POST, PUT, PATCH dan DELETE, kecuali login. Logout tanpa session valid tidak memerlukannya.
- Token yang salah atau tidak ada menghasilkan 403 `CSRF_TOKEN_INVALID`.
- CORS hanya mengizinkan origin web yang dikonfigurasi, dengan `credentials: true` dan expose `X-CSRF-Token`.

**Password**
- Server hanya menyimpan hash scrypt dari `node:crypto` dengan salt acak per user, tanpa dependency native.
- Login yang gagal karena alasan apa pun membalas 401 `INVALID_CREDENTIALS` dengan satu pesan generik. Alasannya mencakup:
  - email tidak dikenal atau password salah;
  - akun nonaktif atau sudah dihapus;
  - hash masih NULL;
  - body tidak valid.
- Untuk email tidak dikenal atau hash NULL, verifikasi dummy tetap dijalankan agar waktu respons setara.

**Akses awal karyawan baru**
- Di production, `POST /employees` membuat akun dengan `password_hash = NULL`, sehingga akun belum bisa login.
- Di luar production, bila `SEED_EMPLOYEE_PASSWORD` diisi di `.env` backend, `POST /employees` menyimpan hash scrypt
  password itu sebagai password awal akun baru (sama dengan akun uji seed), sehingga karyawan langsung bisa login.
  Bila kosong, perilakunya sama dengan production.
- Perintah operator backend menerbitkan password acak sekali tampil dan menyimpan hash-nya saja.
- Akun seed dev dibuat dengan cara yang sama.
- Tidak ada field password di form HRD. Password universal hanya ada di lingkungan development.

## 4. Konvensi transport

**Base URL dan route**
- `VITE_API_BASE_URL` harus absolut, misalnya `http://localhost:3000/api`. Path di §5 relatif terhadapnya.
- Format default JSON UTF-8. Upload memakai multipart, dan foto dikirim sebagai biner.

**ID**
- PK MySQL dikirim sebagai string desimal, misalnya `"12"`.
- `:id` dan `:employeeId` hanya menerima digit. Nilai lain menghasilkan 404 dengan code resource.
- Route statis seperti `/employees/me`, `/monitoring/summary` dan `/monitoring/employees/...` didaftarkan sebelum `/:id`.

**Waktu**

| Tipe | Format |
|---|---|
| `Instant` | ISO 8601 UTC dengan milidetik, misalnya `2026-12-18T01:12:05.120Z` |
| `LocalDate` | `YYYY-MM-DD` WIB |
| `Month` | `YYYY-MM` |

Keputusan waktu selalu memakai serverNow WIB, tidak pernah jam perangkat.

**List: pagination, sort dan search**
- `page` default 1 (rentang 1–1000). `pageSize` default 10 (rentang 1–100).
- Respons: `Page<T> { items, page, pageSize, totalItems }`.
- `page` yang melewati halaman terakhir dijepit ke halaman terakhir. Hasil kosong selalu `page` 1.
- `sortBy` dan `direction` (`asc|desc`) dikirim berpasangan. Tanpa keduanya, server memakai default resource. Hanya salah satu → 422.
- Sort selalu stabil dengan tie-breaker yang ditulis di §5.
- Perbandingan teks setara dengan `Intl.Collator('id-ID', { numeric: true, sensitivity: 'base' })`.
- Search di-trim, case-insensitive, maksimal 100 karakter. Search kosong berarti tanpa search.
- Urutan proses: scope → filter → search → sort → paginate. Metrik tidak terpengaruh search, status atau halaman.

**Input**
- Field yang tidak dikenal diabaikan dan tidak pernah dipakai.
- Identitas, waktu resmi, status dan `lateMinutes` selalu dihitung server.
- Body rusak atau tipe konten salah menghasilkan 422 `VALIDATION_ERROR`. Kontrak ini tidak memakai 400.

## 5. Endpoint

Akses dan status yang berlaku untuk semua route:
- **Session:** route bersession tanpa session valid → 401 `UNAUTHENTICATED`.
- **Role:** role salah → 403 `FORBIDDEN`. Pemeriksaan ini dilakukan sebelum validasi dan lookup.
- **CSRF:** mutasi tanpa token benar → 403 `CSRF_TOKEN_INVALID`.
- **Kepemilikan:** "Sendiri" berarti identitas diambil dari session.
- **Monitoring:** semua route monitoring read-only.

### Auth

| # | ApiClient | HTTP | Akses | Input | Sukses | Error spesifik |
|---|---|---|---|---|---|---|
| 1 | `auth.login` | `POST /auth/login` | Guest | JSON `{ email, password }` | 200 `User`, cookie, `X-CSRF-Token` | 401 `INVALID_CREDENTIALS` |
| 2 | `auth.me` | `GET /auth/me` | Session | – | 200 `User`, `X-CSRF-Token` | 401 `UNAUTHENTICATED` |
| 3 | `auth.logout` | `POST /auth/logout` | Session opsional | – | 204, cookie dihapus | 403 `CSRF_TOKEN_INVALID` (hanya bila session valid) |

### Employees

Default sort `employees.list` adalah `updatedAt desc`. Tie-breaker: NIK, lalu id.

| # | ApiClient | HTTP | Akses | Input | Sukses | Error spesifik |
|---|---|---|---|---|---|---|
| 4 | `employees.divisions` | `GET /divisions` | HRD | – | 200 `Division[]` urut id | – |
| 5 | `employees.list` | `GET /employees` | HRD | `page`, `pageSize`<br>`search` (nama, NIK, email)<br>`sortBy` (`name`, `nik`, `updatedAt`), `direction`<br>`divisionId`, `active=true\|false` | 200 `Page<Employee>` tanpa soft delete | 422 `VALIDATION_ERROR`, `INVALID_DIVISION` |
| 6 | `employees.detail` | `GET /employees/:id` | HRD | path `id` | 200 `Employee`, termasuk yang soft delete | 404 `EMPLOYEE_NOT_FOUND` |
| 7 | `employees.create` | `POST /employees` | HRD | multipart §8 | 201 `Employee` | 409 `EMPLOYEE_CONFLICT`<br>422 `VALIDATION_ERROR`, `INVALID_DIVISION`, `INVALID_PHOTO`<br>413 `PHOTO_TOO_LARGE` |
| 8 | `employees.update` | `PATCH /employees/:id` | HRD | multipart §8, minimal satu field atau foto | 200 `Employee` | Sama dengan #7<br>404 `EMPLOYEE_NOT_FOUND` (id tidak dikenal atau sudah soft delete) |
| 9 | `employees.softDelete` | `DELETE /employees/:id` | HRD | path `id` | 204 | 404 `EMPLOYEE_NOT_FOUND` (termasuk yang sudah dihapus) |
| 10 | `employees.self` | `GET /employees/me` | EMPLOYEE sendiri | – | 200 `Employee` | 401 `UNAUTHENTICATED` |
| 11 | `employees.updateOwnPhoto` | `PUT /employees/me/photo` | EMPLOYEE sendiri | multipart `profilePhoto` | 200 `Employee` | 413 `PHOTO_TOO_LARGE`<br>422 `INVALID_PHOTO`, `VALIDATION_ERROR` |

### Attendance

Default sort `attendance.history` adalah `date desc`. Untuk `lateMinutes`, hari tanpa record dihitung −1, dan tie diurutkan dari tanggal terbaru.

| # | ApiClient | HTTP | Akses | Input | Sukses | Error spesifik |
|---|---|---|---|---|---|---|
| 12 | `attendance.state` | `GET /attendance/state` | EMPLOYEE sendiri | – | 200 `AttendanceState` | – |
| 13 | `attendance.submit` | `POST /attendance` | EMPLOYEE sendiri | multipart §7<br>header `Idempotency-Key` | 201 `AttendanceRecord`<br>Replay: 201 dengan body asli dan `Idempotency-Replayed: true` | 409 `ALREADY_CHECKED_IN`, `IDEMPOTENCY_KEY_REUSED`<br>413 `PHOTO_TOO_LARGE`<br>422 `VALIDATION_ERROR`, `INVALID_PHOTO`, `NOT_ELIGIBLE`, `ATTENDANCE_WINDOW_CLOSED` |
| 14 | `attendance.history` | `GET /attendance/history` | EMPLOYEE sendiri | `month`, `page`, `pageSize`<br>`search`, `status`<br>`sortBy` (`date`, `lateMinutes`), `direction` | 200 `Page<AttendanceDay>` | 422 `INVALID_MONTH`, `VALIDATION_ERROR` |
| 15 | `attendance.calendar` | `GET /attendance/calendar?month=` | EMPLOYEE sendiri | `month` | 200 `AttendanceDay[]` untuk semua tanggal bulan itu | 422 `INVALID_MONTH` |
| 16 | `attendance.receipt` | `GET /attendance/:id/receipt` | EMPLOYEE pemilik | path `attendanceId` | 200 `AttendanceRecord` (metadata) | 403 `FORBIDDEN` (milik orang lain)<br>404 `RECEIPT_NOT_FOUND` |

### Monitoring

Default sort `monitoring.list` adalah `checkedInAt desc`. Baris tanpa jam selalu di urutan terakhir. Tie-breaker: NIK, lalu id.

| # | ApiClient | HTTP | Akses | Input | Sukses | Error spesifik |
|---|---|---|---|---|---|---|
| 17 | `monitoring.list` | `GET /monitoring` | HRD | `date` (wajib), `divisionId`, `status`<br>`search` (nama, NIK)<br>`page`, `pageSize`<br>`sortBy` (`name`, `nik`, `checkedInAt`), `direction` | 200 `Page<MonitoringRow>` | 422 `INVALID_DATE`, `DATE_OUT_OF_RANGE`, `INVALID_DIVISION`, `VALIDATION_ERROR` |
| 18 | `monitoring.summary` | `GET /monitoring/summary` | HRD | `date?`, `divisionId?` | 200 `DashboardSummary` | 422 `INVALID_DATE`, `DATE_OUT_OF_RANGE`, `INVALID_DIVISION` |
| 19 | `monitoring.detail` | `GET /monitoring/:id` | HRD | path `attendanceId` | 200 `MonitoringDetailData` | 404 `ATTENDANCE_NOT_FOUND` |
| 20 | `monitoring.photo` | `GET /monitoring/:id/photo` | HRD | path `attendanceId` | 200 biner JPEG/PNG, `Cache-Control: no-store` | 404 `ATTENDANCE_NOT_FOUND`, `PHOTO_NOT_FOUND` |
| 21 | `monitoring.employeeHistory` | `GET /monitoring/employees/:employeeId/history` | HRD | query sama dengan #14 | 200 `Page<AttendanceDay>` | 404 `EMPLOYEE_NOT_FOUND`<br>422 `INVALID_MONTH`, `VALIDATION_ERROR` |
| 22 | `monitoring.employeeSummary` | `GET /monitoring/employees/:employeeId/summary?month=` | HRD | `month` | 200 `EmployeeAttendanceSummary` | 404 `EMPLOYEE_NOT_FOUND`<br>422 `INVALID_MONTH` |

### Avatar

`avatarUrl` harus dapat dimuat oleh `<img>`, sehingga diperlukan satu route resource yang bukan method ApiClient:
- **Route:** `GET /employees/:id/avatar`.
- **Akses:** HRD, atau karyawan pemilik avatar.
- **Respons:** biner dengan `Cache-Control: private, no-cache` dan ETag.
- **Error:** 404 `AVATAR_NOT_FOUND`.

## 6. DTO

Wire DTO sama 1:1 dengan tipe di `apps/web/src/types`. Pengecualian hanya transport yang dipetakan adapter (§11).

```ts
type Id = string // PK MySQL sebagai string desimal
type User = { id: Id; name: string; email: string; avatarUrl: string | null }
  & ({ role: 'EMPLOYEE'; employeeId: Id } | { role: 'ADMIN_HRD'; employeeId: null })
type Division = { id: Id; code: 'IT' | 'HR' | 'FINANCE' | 'OPERATIONS' | 'QA' | 'RND' | 'OTHER'; name: string }
type Employee = { id: Id; nik: string; name: string; email: string; divisionId: Id; division: Division; active: boolean
  avatarUrl: string | null; city: string | null; eligibleFrom: LocalDate; createdAt: Instant; updatedAt: Instant; deletedAt: Instant | null }
type AttendanceRecord = { id: Id; employeeId: Id; date: LocalDate; checkedInAt: Instant; locationLabel: string | null }
  & ({ status: 'HADIR'; lateMinutes: 0 } | { status: 'TERLAMBAT'; lateMinutes: number }) // TERLAMBAT: lateMinutes >= 1
type AttendanceLocation = { latitude: number; longitude: number; accuracyMeters: number; capturedAt: Instant } // HRD saja
type AttendanceDay = { date: LocalDate } & ({ kind: 'RECORDED'; record: AttendanceRecord }
  | { kind: 'UNRECORDED'; status: 'BELUM_ABSEN' | 'TANPA_CATATAN' } | { kind: 'LIBUR' | 'FUTURE' | 'CLOSED_TODAY' | 'INELIGIBLE' })
type AttendanceState = { serverNow: Instant; date: LocalDate } & ({ state: 'LIBUR' | 'DITUTUP'; canSubmit: false }
  | { state: 'BELUM_DIBUKA'; canSubmit: false; opensAt: Instant } | { state: 'TEPAT_WAKTU'; canSubmit: true; cutoffAt: Instant }
  | { state: 'TERLAMBAT'; canSubmit: true; lateMinutes: number } | { state: 'SUDAH_ABSEN'; canSubmit: false; record: AttendanceRecord })
type MonitoringRow = { employee: { id: Id; nik: string; name: string; division: Division; avatarUrl: string | null }; day: AttendanceDay }
type MonitoringDetailData = { employee: MonitoringRow['employee']; record: AttendanceRecord; location: AttendanceLocation | null; photoAvailable: boolean }
type DashboardSummary = { date: LocalDate; divisionId?: Id; asOf: Instant; eligible: number; checkedIn: number; onTime: number
  late: number; pending: number; noRecord: number; closedWithoutRecord: number; punctualityPct: number | null
  trend: { date: LocalDate; onTime: number; late: number }[]; availableFrom: LocalDate }
type EmployeeAttendanceSummary = { employeeId: Id; month: Month; checkedIn: number; onTime: number; late: number; punctualityPct: number | null }
type Page<T> = { items: T[]; page: number; pageSize: number; totalItems: number }
type ErrorBody = { code: string; message: string; fields?: Record<string, string[]> }
```

**Sumber setiap field**

Identitas dan master:

| Field | Sumber |
|---|---|
| `User.id`, `name`, `email`, `role` | `users` |
| `User.employeeId` | `employees.id` lewat `user_id`. HRD: `null`. |
| `avatarUrl` | Turunan: `{base}/employees/{id}/avatar?v={updated_at ms}` bila `avatar_storage_key` ada, selain itu `null`. HRD: `null`. |
| `Employee.name`, `email`, `active` | `users.name`, `users.email`, `users.is_active` |
| `Employee.nik`, `divisionId`, `city`, `eligibleFrom`, `createdAt`, `updatedAt`, `deletedAt` | `employees`. `city` hanya diisi seed karena tidak ada endpoint yang menulisnya. |
| `Employee.division` | `divisions` |

Absensi:

| Field | Sumber |
|---|---|
| `AttendanceRecord` | `attendances`: `id`, `employee_id`, `attendance_date`, `checked_in_at`, `status`, `late_minutes`, `location_label` |
| `AttendanceLocation` | `latitude`, `longitude`, `accuracy_meters`, `location_captured_at` |
| `photoAvailable` | `photo_storage_key IS NOT NULL`. Nilainya selalu true karena foto wajib. |
| `AttendanceState`, `AttendanceDay` | Dihitung aturan `rules.ts` dari serverNow, `attendances` dan eligibility. Hari kosong tidak disimpan. |

Ringkasan:

| Field | Sumber |
|---|---|
| `DashboardSummary`, `EmployeeAttendanceSummary` | Dihitung aturan `metrics.ts`. `asOf` = serverNow. |
| `availableFrom` | `MIN(employees.eligible_from)`, atau hari ini bila belum ada karyawan. |
| `divisionId` | Hanya ada bila dikirim. |
| `punctualityPct` | `100 × onTime / checkedIn`, tanpa pembulatan. `null` bila `checkedIn` = 0. UI yang memformat. |

## 7. Submit absensi

**Field multipart**

| Field | Aturan | Gagal |
|---|---|---|
| `photo` | Ukuran maksimal 5 MiB | 413 `PHOTO_TOO_LARGE` |
| `photo` | Isi harus JPEG/PNG: magic byte dan header dimensi diperiksa (port `evidence.ts`). MIME dan nama file dari client diabaikan. | 422 `INVALID_PHOTO` |
| `latitude` | String desimal, −90..90 | 422 `VALIDATION_ERROR` |
| `longitude` | String desimal, −180..180 | 422 `VALIDATION_ERROR` |
| `accuracyMeters` | String desimal, finite dan ≥ 0 | 422 `VALIDATION_ERROR` |
| `capturedAt` | `Instant` valid | 422 `VALIDATION_ERROR` |
| Header `Idempotency-Key` | `^[A-Za-z0-9_-]{16,128}$` | 422 `VALIDATION_ERROR` |

Error disusun per nama field wire.

**Data yang disimpan**
- `capturedAt` adalah waktu fix GPS dari perangkat. Disimpan sebagai fakta dan tidak dipakai untuk status. Waktu resmi absensi adalah `checked_in_at`, diambil dari serverNow.
- `payload_sha256` = SHA-256(byte foto ‖ 0x00 ‖ JSON `[latitude, longitude, accuracyMeters, capturedAt]`), dihitung dari nilai yang sudah diparse. Rumusnya sama dengan mock.
- `location_label` dibuat server tanpa geocoding:
  - `Lokasi perangkat · akurasi ±N m`, dengan N dibulatkan dan bernilai ≤ 9999;
  - selain itu `Lokasi perangkat`.

**Urutan pemrosesan**
1. Periksa session, role EMPLOYEE dan CSRF (401/403) sebelum file dibaca.
2. Validasi semua field (413/422), lalu hitung fingerprint.
3. Cari record dengan `(employee_id, idempotency_key)`.
   - Fingerprint sama: kembalikan record asli, tanpa memeriksa jendela waktu.
   - Fingerprint beda: 409 `IDEMPOTENCY_KEY_REUSED`.
4. Tulis foto ke storage privat dengan key acak (`attendance/YYYY/MM/<uuid>.<ext>`).
5. Ambil `now` = serverNow, dan `date` = tanggal WIB dari `now`. Lalu periksa berurutan:
   - tidak eligible → 422 `NOT_ELIGIBLE`;
   - sudah ada record pada tanggal itu → 409 `ALREADY_CHECKED_IN`;
   - state bukan `TEPAT_WAKTU` atau `TERLAMBAT` → 422 `ATTENDANCE_WINDOW_CLOSED`, dengan pesan libur, belum dibuka atau ditutup.
6. Jalankan satu INSERT atomik. Status, `late_minutes`, `checked_in_at` dan `attendance_date` dihitung dari `now` yang sama. UNIQUE `(employee_id, attendance_date)` dan `(employee_id, idempotency_key)` menjadi penjaga race.
7. Tangani kegagalan:
   - **Duplicate key:** hapus file, lalu baca ulang berdasarkan key. Fingerprint sama → replay. Fingerprint beda → 409 `IDEMPOTENCY_KEY_REUSED`. Key tidak ditemukan → 409 `ALREADY_CHECKED_IN`.
   - **Error lain:** hapus file, lalu 500.
   - File yatim akibat proses mati tidak dirujuk DB dan aman dibersihkan.

Karyawan hanya menerima metadata `AttendanceRecord`. Respons tidak memuat foto, URL foto maupun koordinat.

## 8. Master karyawan

**Format**
- POST dan PATCH memakai multipart, dengan foto opsional. Field: `nik`, `name`, `email`, `divisionId`, `active`, `profilePhoto`.
- `active` harus persis `"true"` atau `"false"`.
- Pada PATCH:
  - field yang tidak dikirim berarti tidak berubah;
  - string kosong untuk field wajib → 422;
  - tanpa field dan tanpa foto → 422 `VALIDATION_ERROR`.

**Normalisasi** (sama dengan `employee-schema.ts`)
- `name`: trim dan spasi tunggal, maksimal 120 karakter.
- `nik`: trim dan uppercase, pola `^[A-Z0-9._/-]+$`, maksimal 32 karakter.
- `email`: trim dan lowercase, maksimal 254 karakter. Domain kantor diatur lewat konfigurasi (mock memakai `@dexa.example`). Pelanggaran → 422 `VALIDATION_ERROR` pada `fields.email`.

**Keunikan**
- NIK dan email unik terhadap semua akun, termasuk yang sudah di-soft delete. Keunikan email juga mencakup akun HRD.
- Server memeriksa keduanya terlebih dahulu, lalu tetap menangkap duplicate key untuk race. Hasilnya 409 `EMPLOYEE_CONFLICT` dengan `fields.nik` dan/atau `fields.email`.
- Menyimpan ulang NIK atau email milik sendiri bukan konflik.

**Error lain**
- Divisi tidak dikenal → 422 `INVALID_DIVISION` pada `fields.divisionId`.
- Error foto profil ada di `fields.profilePhoto`: 413 untuk ukuran lebih dari 2 MiB, 422 `INVALID_PHOTO` untuk isi.

**Transaksi**
- Create, update, deaktivasi, reaktivasi dan soft delete mengikuti [erd.md](../backend/erd.md).
- `eligibleFrom` akun baru adalah tanggal WIB hari ini.

**Soft delete**
- Absensi dan foto tidak dihapus.
- Detail dan riwayat karyawan tetap dapat dibaca HRD.
- List default menyembunyikan karyawan yang dihapus.

**Foto profil lama**
- File foto profil lama dihapus setelah commit.

## 9. Monitoring

**Roster tanggal D**
- Roster berisi karyawan yang eligible pada D, termasuk yang kini sudah di-soft delete.
- Hari libur, `FUTURE` dan `INELIGIBLE` tidak masuk penyebut dan tidak menjadi baris.
- KPI dihitung dari roster penuh scope (`date`, `divisionId`) sebelum search, status, sort dan pagination.

**Tanggal**
- Summary tanpa `date` memakai tanggal WIB dari serverNow dan menuliskannya kembali di `date`.
- List mewajibkan `date`.
- Rentang valid: `availableFrom ≤ date ≤ hari ini`. Di luar itu → 422 `DATE_OUT_OF_RANGE`.

**Tren**
- Tren berisi maksimal 7 hari kerja yang berakhir di `date`, diurutkan dari yang terlama, dan tidak sebelum `availableFrom`.

**Detail dan foto**
- Detail dan foto memakai `attendanceId`. `employeeHistory` dan `employeeSummary` memakai `employeeId`.
- Hasilnya 404 `ATTENDANCE_NOT_FOUND` bila:
  - id tidak dikenal; atau
  - record tidak lolos `validRecord`.
- Foto dikirim dengan header:
  - `Content-Type` dari `photo_mime`;
  - `Cache-Control: no-store`;
  - `X-Content-Type-Options: nosniff`.
- File yang hilang menghasilkan 404 `PHOTO_NOT_FOUND`. Tidak ada URL publik untuk foto.

## 10. Error

Body error berbentuk `ErrorBody`, dan status diambil dari status HTTP. Pesan berbahasa Indonesia dan aman ditampilkan. Body tidak pernah memuat stack trace, path, SQL atau hash.

| Status | Code | Kapan |
|---|---|---|
| 401 | `UNAUTHENTICATED` | Session tidak ada, kedaluwarsa atau dicabut. Juga untuk akun nonaktif atau dihapus. |
| 401 | `INVALID_CREDENTIALS` | Login gagal. Pesannya generik. |
| 403 | `FORBIDDEN` | Role salah, atau receipt milik orang lain. |
| 403 | `CSRF_TOKEN_INVALID` | Mutasi tanpa token yang benar. |
| 404 | `EMPLOYEE_NOT_FOUND`, `RECEIPT_NOT_FOUND`, `ATTENDANCE_NOT_FOUND`, `PHOTO_NOT_FOUND`, `AVATAR_NOT_FOUND`, `NOT_FOUND` | Resource atau route tidak ada. |
| 409 | `EMPLOYEE_CONFLICT`, `ALREADY_CHECKED_IN`, `IDEMPOTENCY_KEY_REUSED` | Konflik dengan data yang sudah ada. |
| 413 | `PHOTO_TOO_LARGE` | Foto bukti lebih dari 5 MiB, atau foto profil lebih dari 2 MiB. |
| 422 | `VALIDATION_ERROR`, `INVALID_PHOTO`, `INVALID_DIVISION`, `INVALID_MONTH`, `INVALID_DATE`, `DATE_OUT_OF_RANGE`, `NOT_ELIGIBLE`, `ATTENDANCE_WINDOW_CLOSED` | Input tidak valid, atau jendela absensi tertutup. |
| 500 | `INTERNAL_ERROR` | Kegagalan server. |
| 503 | `MONITORING_UNAVAILABLE` | Service monitoring tidak menjawab. |

**Status yang hanya ada di client**
- Status 0 `NETWORK_ERROR` hanya dibuat client lewat `normalizeError`.
- 501 `NOT_IMPLEMENTED` tidak lagi dibuat client sejak placeholder adapter dihapus (B6B). Route v1 tidak membalas 501; bila tetap diterima, status ini tidak pernah dianggap sukses.

**Kode yang hanya ada di mock**
- `ATTENDANCE_CONTEXT_CHANGED` tidak dipakai server, karena server menghitung tanggal satu kali saat commit.
- `STORE_WRITE_FAILED` di server menjadi 500 `INTERNAL_ERROR`.
- `SIMULATED_FAILURE`, `INVALID_ROLE`, `INVALID_SCENARIO` dan `INVALID_FAILURE_FLAG` milik mode demo.

**Konsumen di frontend**

| Code | Dipakai oleh |
|---|---|
| `EMPLOYEE_CONFLICT` | `EmployeeForm`, untuk menampilkan pesan NIK/email. |
| `INVALID_DIVISION` | `fields.divisionId`, yang dibaca oleh `EmployeeForm`. |
| `ATTENDANCE_WINDOW_CLOSED`, `NOT_ELIGIBLE` | `submit-flow`, yang menampilkan state tertutup. |
| `DATE_OUT_OF_RANGE` | `MonitoringPage`. |
| 409 apa pun pada submit | `submit-flow`, yang memicu resync state. |

## 11. Pemetaan adapter HTTP

Pemetaan ini dikerjakan di slice integrasi frontend, bukan di B0.

| Domain | Wire |
|---|---|
| `sort: { field, direction }` | `sortBy`, `direction` |
| Filter `active: boolean` | `active=true\|false` |
| `attendance.submit({ photo, location, idempotencyKey })` | Multipart: `photo`, ditambah `latitude`, `longitude`, `accuracyMeters`, `capturedAt` sebagai `String(nilai)`.<br>Header `Idempotency-Key`. |
| `fields` submit (`latitude`…`capturedAt`) | `location.<nama>`. `Idempotency-Key` → `idempotencyKey`. |
| `employees.create` / `employees.update` | Multipart, hanya field yang terdefinisi. `active` → `"true"` / `"false"`. |
| `employees.updateOwnPhoto(file)` | Multipart `profilePhoto` |
| `monitoring.photo` | `response.blob()` |
| Error | `new ApiError(response.status, body.code, body.message, body.fields)`.<br>Body bukan JSON → `ApiError(status, 'HTTP_ERROR', pesan generik)`. |
| Semua request | `credentials: 'include'`, dan teruskan `AbortSignal`.<br>`X-CSRF-Token` disimpan di memori saja (bukan storage) dan dikirim pada setiap mutasi. |
| `demo` | Tidak ada di mode HTTP. |

## 12. Contoh

Semua data di bawah sintetis.

**Login dan me**

```http
POST /auth/login
Content-Type: application/json

{"email":"nadia.putri@dexa.example","password":"<password>"}
```

Respons `200`:
- `Set-Cookie: dexa_session=<opaque>; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200`
- `X-CSRF-Token: <token>`

```json
{"id":"2","name":"Nadia Putri","email":"nadia.putri@dexa.example","avatarUrl":null,"role":"EMPLOYEE","employeeId":"1"}
```

`GET /auth/me` mengembalikan body yang sama. Tanpa session, hasilnya `401`:

```json
{"code":"UNAUTHENTICATED","message":"Silakan masuk terlebih dahulu."}
```

**Submit multipart dan receipt**

```http
POST /attendance
Idempotency-Key: 6f1c2a9e-4b7d-4e0a-9a51-3c2d8e7f1b20
X-CSRF-Token: <token>
Content-Type: multipart/form-data; boundary=x

--x
Content-Disposition: form-data; name="photo"; filename="bukti.jpg"
Content-Type: image/jpeg

<biner JPEG>
--x
Content-Disposition: form-data; name="latitude"

-6.2
--x
Content-Disposition: form-data; name="longitude"

106.8166
--x
Content-Disposition: form-data; name="accuracyMeters"

18
--x
Content-Disposition: form-data; name="capturedAt"

2026-12-18T01:11:40.000Z
--x--
```

Server menerima request pada 08.12.05 WIB, sehingga statusnya `TERLAMBAT` 12 menit. Respons `201`:

```json
{"id":"341","employeeId":"1","date":"2026-12-18","checkedInAt":"2026-12-18T01:12:05.120Z","locationLabel":"Lokasi perangkat · akurasi ±18 m","status":"TERLAMBAT","lateMinutes":12}
```

`GET /attendance/341/receipt` mengembalikan body yang sama, tanpa foto dan tanpa koordinat.

**Summary monitoring**

`GET /monitoring/summary?date=2026-12-18` dipanggil pada 09.00 WIB:

```json
{"date":"2026-12-18","asOf":"2026-12-18T02:00:00.000Z","eligible":17,"checkedIn":12,"onTime":10,"late":2,"pending":5,"noRecord":0,"closedWithoutRecord":0,"punctualityPct":83.33333333333333,"trend":[{"date":"2026-12-10","onTime":14,"late":3},{"date":"2026-12-11","onTime":15,"late":2},{"date":"2026-12-14","onTime":13,"late":4},{"date":"2026-12-15","onTime":16,"late":1},{"date":"2026-12-16","onTime":15,"late":2},{"date":"2026-12-17","onTime":14,"late":3},{"date":"2026-12-18","onTime":10,"late":2}],"availableFrom":"2026-12-05"}
```

**Konflik 409**

`POST /employees` dengan NIK yang sudah terdaftar:

```json
{"code":"EMPLOYEE_CONFLICT","message":"NIK sudah terdaftar.","fields":{"nik":["NIK sudah terdaftar. Gunakan NIK lain."]}}
```

## 13. Asumsi dan keputusan terbuka

- PDF Dexa tidak tersedia di repo. Ringkasan prompt B0 dipakai sebagai acuan.
- Hari kerja Senin–Jumat, tanpa kalender libur nasional, sama dengan `rules.ts`.
- Menit telat dibulatkan ke bawah, minimal 1 bila positif. Sebelumnya hal ini ditandai "konfirmasi" di `mock-api.md`; kini ditetapkan sesuai `rules.ts`.
- Akses awal di production diterbitkan lewat perintah operator; di development memakai `SEED_EMPLOYEE_PASSWORD`. UI ganti dan reset password di luar lingkup.
- NIK dan email karyawan yang sudah dihapus tidak dapat dipakai ulang, dan tidak ada fitur restore.
- Penggunaan shared DB dan coupling skema dibahas di [erd.md](../backend/erd.md).

## 14. Hasil pemeriksaan B0

Hasil di bawah adalah review statis. Tidak ada backend yang berjalan.

**Cakupan**
- 22 dari 22 method non-demo ApiClient memiliki route dan DTO di §5.
- Lima method `demo` sengaja tidak memiliki route.

**Aturan `rules.ts`**
- Hari kerja Senin–Jumat WIB.
- Jendela waktu:

  | Jam | Hasil |
  |---|---|
  | Sebelum 06.00 | `BELUM_DIBUKA` |
  | 06.00 – 08.00.00 | `HADIR` |
  | 08.00.01 – 16.59.59 | `TERLAMBAT` |
  | Mulai 17.00 | `DITUTUP` |
  | Akhir pekan | `LIBUR` |

- Menit telat dihitung dengan floor, minimal 1.
- Record yang valid tetap `SUDAH_ABSEN` setelah jam tutup.
- `classifyDay` membedakan `BELUM_ABSEN`, `CLOSED_TODAY`, `TANPA_CATATAN`, `LIBUR`, `FUTURE` dan `INELIGIBLE`.
- Kontrak tidak menambah aturan waktu baru.

**Paper test submit**

| Kasus | Hasil |
|---|---|
| Dua submit bersamaan dengan key berbeda | Satu INSERT menang. Yang lain mendapat 409 `ALREADY_CHECKED_IN`, lalu UI melakukan resync ke `SUDAH_ABSEN`. |
| Respons hilang pada 16.59.59, dikirim ulang pada 17.00 dengan key dan payload sama | Replay record asli. Langkah 3 berjalan sebelum cek jendela, jadi tidak ada duplikasi. |
| Key sama, payload berbeda | 409 `IDEMPOTENCY_KEY_REUSED` |
| Key baru pada hari yang sudah tercatat | 409 `ALREADY_CHECKED_IN` |
| Role HRD memanggil submit | 403 sebelum file dibaca |

**Monitoring**

Kasus: 17 eligible, 10 `HADIR`, 2 `TERLAMBAT` dan 5 belum absen sebelum jam tutup.

| Waktu | Hasil |
|---|---|
| Sebelum tutup | `checkedIn` 12, `pending` 5, ketepatan 83,3% |
| Mulai 17.00 | `pending` 0, `closedWithoutRecord` 5 |
| Hari berikutnya | `noRecord` 5 |
| Tidak ada yang check-in | `punctualityPct` null |

- Summary hanya dipengaruhi `date` dan `divisionId`, sehingga search dan status tabel tidak mengubah KPI.
- Lima KPI dan tren 7 hari kerja tetap.

**Konsistensi**
- Setiap field DTO tersimpan atau dapat diturunkan (§6).
- Setiap kolom DDL dipakai oleh DTO, aturan atau audit.
- Enum, nullability dan kunci sama antara ERD, DDL, kontrak dan `src/types`.

**Tes yang dijalankan**
- `git diff --check` dan pemeriksaan statis tautan dan nama kolom: lulus.
- Typecheck, lint, unit test dan suite browser tidak dijalankan karena tidak ada source yang berubah.
- SQL tidak dijalankan pada database mana pun.
