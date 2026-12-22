# ERD Dexa WFH · Backend Slice B0

Skema referensi untuk NestJS + MySQL 8.0.16+ (InnoDB, utf8mb4). DDL: [schema.sql](schema.sql). Kontrak HTTP: [contract.md](../api/contract.md).

```mermaid
erDiagram
  divisions ||--o{ employees : "mengelompokkan"
  users ||--o| employees : "akun 1:1, HRD tanpa employee"
  users ||--o{ sessions : "login"
  employees ||--o{ employee_active_periods : "interval aktif"
  employees ||--o{ attendances : "check-in"

  divisions {
    smallint id PK
    enum code UK "IT HR FINANCE OPERATIONS QA RND OTHER"
    varchar name UK
  }
  users {
    bigint id PK
    enum role "EMPLOYEE atau ADMIN_HRD"
    varchar email UK "trim dan lowercase"
    varchar name
    varchar password_hash "hash scrypt, NULL belum diterbitkan"
    boolean is_active
    datetime created_at
    datetime updated_at
  }
  sessions {
    char token_hash PK "SHA-256 token cookie"
    bigint user_id FK
    datetime created_at
    datetime expires_at
    datetime revoked_at "nullable"
  }
  employees {
    bigint id PK "employeeId"
    bigint user_id FK, UK
    varchar nik UK "trim dan uppercase"
    smallint division_id FK
    varchar city "nullable"
    date eligible_from "tanggal WIB"
    varchar avatar_storage_key UK "nullable, privat"
    enum avatar_mime "nullable"
    int avatar_size_bytes "nullable"
    datetime deleted_at "soft delete"
    datetime created_at
    datetime updated_at
  }
  employee_active_periods {
    bigint id PK
    bigint employee_id FK
    date active_from "inklusif"
    date active_to "eksklusif, NULL terbuka"
    tinyint open_marker UK "generated, satu interval terbuka"
  }
  attendances {
    bigint id PK "attendanceId"
    bigint employee_id FK "UK bersama attendance_date"
    date attendance_date "tanggal WIB dari server"
    datetime checked_in_at "instant UTC resmi"
    enum status "HADIR atau TERLAMBAT"
    smallint late_minutes
    decimal latitude
    decimal longitude
    double accuracy_meters
    datetime location_captured_at "waktu fix GPS"
    varchar location_label "label kasar"
    varchar photo_storage_key UK "privat"
    enum photo_mime
    int photo_size_bytes
    varchar idempotency_key "UK bersama employee_id"
    char payload_sha256
  }
```

| Tabel | Alasan | Pemilik data |
|---|---|---|
| divisions | Referensi tetap untuk filter dan badge divisi. Diisi seed, tanpa CRUD. | api · Employees. Monitoring membaca. |
| users | Satu sumber email, nama, role, hash password dan status akun untuk kedua role. | api · Auth dan Employees. Monitoring hanya membaca `id` dan `name`. |
| sessions | Session server-side agar logout, deaktivasi dan soft delete langsung berlaku. | api · Auth saja. |
| employees | Master karyawan: NIK, divisi, `eligibleFrom`, metadata avatar dan soft delete. | api · Employees (HRD dan foto milik sendiri). Monitoring membaca. |
| employee_active_periods | Eligibility historis per tanggal. Status aktif saat ini saja tidak cukup untuk menilai tanggal lampau. | api · Employees, dalam transaksi yang sama dengan `is_active`. Monitoring membaca. |
| attendances | Fakta check-in, metadata foto, GPS dan idempotency. Hari tanpa check-in tidak disimpan. | api · Attendance, satu-satunya penulis. Monitoring membaca. |

## Aturan integritas

**Identitas**
- `User.id` berasal dari `users.id`, sedangkan `employeeId` berasal dari `employees.id`. Keduanya dikirim sebagai string desimal.
- Nama, email dan status akun karyawan hanya ada di `users`. Data master lainnya ada di `employees`.
- Email disimpan setelah trim dan lowercase, lalu UNIQUE di `users`. Keunikan ini mencakup akun HRD.
- NIK disimpan setelah trim dan uppercase, lalu UNIQUE di `employees`.
- Baris yang sudah di-soft delete tetap ikut dalam pemeriksaan keunikan. Akibatnya NIK dan email lama tidak dapat dipakai ulang.

**Waktu**
- Instant disimpan dalam UTC `DATETIME(3)`. `attendance_date` adalah tanggal WIB dari `checked_in_at`, dan CHECK menjaganya.
- `location_captured_at` hanyalah waktu GPS dari perangkat. Nilai ini tidak dipakai untuk menentukan status.

**Riwayat**
- Tidak ada hard delete maupun cascade. Data absensi tidak pernah dihapus saat akun dinonaktifkan atau di-soft delete.

**Transaksi Employees**

| Operasi | Langkah dalam satu transaksi |
|---|---|
| Create | INSERT ke `users` dengan role EMPLOYEE dan `password_hash` = hash scrypt password awal konfigurasi (`SEED_EMPLOYEE_PASSWORD` di luar production) atau NULL.<br>INSERT ke `employees` dengan `eligible_from` = tanggal WIB hari ini.<br>Jika akun aktif, INSERT interval `[hari ini, NULL)`.<br>Duplicate key → rollback → 409. |
| Update | `SELECT … FOR UPDATE` pada `employees` dan `users`.<br>Ubah kolom yang dikirim.<br>Naikkan `employees.updated_at`. |
| Deaktivasi | `users.is_active` = 0.<br>Tutup interval terbuka dengan `active_to` = hari ini, atau besok bila hari ini sudah ada attendance agar record tetap eligible.<br>Isi `revoked_at` pada semua session milik user tersebut. |
| Reaktivasi | Bila interval terakhir `active_to >= hari ini`, buka kembali interval itu.<br>Jika tidak, INSERT interval baru mulai hari ini.<br>Session lama tidak dihidupkan kembali. |
| Soft delete | Langkah deaktivasi, ditambah `employees.deleted_at` = now. |

**Eligibility pada tanggal D**
- Syarat 1: `D >= eligible_from`.
- Syarat 2: ada interval dengan `active_from <= D < active_to`. `active_to` NULL dianggap tak terbatas.
- Karyawan yang kini sudah di-soft delete tetap masuk roster pada tanggal lampau ketika ia masih aktif.

**Indeks**

| Indeks | Fungsi |
|---|---|
| `uq_attendances_employee_date` | Menjaga satu check-in per hari. Juga melayani riwayat dan kalender per karyawan dengan `employee_id = ? AND attendance_date BETWEEN awal AND akhir bulan`. |
| `ix_attendances_date` | Melayani monitoring per tanggal dan tren tujuh hari kerja. |
| `uq_attendances_employee_idempotency` | Lookup replay. |
| `uq_periods_one_open` | Membatasi satu interval terbuka per karyawan. |
| `ix_sessions_user` | Mencabut semua session milik user. |

**File**
- Foto bukti dan avatar disimpan sebagai file privat di luar web root.
- DB hanya menyimpan storage key acak, MIME hasil deteksi isi dan ukuran. Path internal tidak pernah dikirim ke client.
- Foto bukti hanya dapat diakses HRD. Avatar dapat diakses HRD dan pemiliknya.

## Keputusan arsitektur

Usulan ini terdiri atas dua proses NestJS dalam satu repo:
- **api** adalah HTTP publik untuk auth, session, master karyawan, profil, submit absensi, avatar dan foto bukti. Proses ini satu-satunya penulis DB dan pemilik skema.
- **monitoring** adalah microservice internal berbasis Nest TCP yang tidak diekspos ke luar. Tugasnya hanya menjawab query HRD read-only: summary, list, detail, riwayat dan ringkasan per karyawan.

Browser hanya berbicara dengan api. Api memeriksa session, role dan input, lalu meneruskan query ke monitoring bersama `asOf` (serverNow), sehingga satu request memakai satu instant.

Untuk lingkup test, keduanya memakai satu MySQL. Monitoring memakai user DB SELECT-only tanpa akses ke `sessions` maupun kredensial.
- **Keuntungan:** deployment dan konsistensi baca sederhana, tanpa broker, Redis, gateway tambahan atau replikasi.
- **Biaya:** skema menjadi terkopel. Perubahan kolom yang dibaca monitoring harus dirilis bersama, dan storage tidak dapat diskalakan per service.

Ini usulan praktis, bukan jumlah service yang ditetapkan Dexa. Pemisahan folder saja tidak dihitung sebagai microservices.
