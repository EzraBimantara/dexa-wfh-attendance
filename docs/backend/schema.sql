-- Dexa WFH · skema referensi Backend Slice B0
-- MySQL 8.0.16+ (CHECK ditegakkan), InnoDB, utf8mb4. Jalankan pada schema kosong yang sudah dipilih.
-- Tanpa DROP, seed, trigger, stored procedure atau migrasi ORM. ERD: erd.md. Kontrak: ../api/contract.md.
--
-- Konvensi:
-- - DATETIME(3) berisi instant UTC. Koneksi memakai time_zone '+00:00' dan aplikasi mengisi nilainya dari serverNow.
-- - DATE berisi tanggal bisnis WIB (Asia/Jakarta, UTC+7 tanpa DST) yang dihitung server.
-- - PK numerik dikirim ke frontend sebagai string desimal. Tidak ada hard delete dan tidak ada ON DELETE CASCADE.
-- - Kolom teknis (hash, key file, idempotency key) memakai ascii_bin. Email dan NIK disimpan ternormalisasi
--   dengan collation biner, sehingga UNIQUE membandingkan nilai yang sudah dinormalisasi.

SET NAMES utf8mb4;

CREATE TABLE divisions (
  id    SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
  code  ENUM('IT', 'HR', 'FINANCE', 'OPERATIONS', 'QA', 'RND', 'OTHER') NOT NULL,
  name  VARCHAR(80) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_divisions_code (code),
  UNIQUE KEY uq_divisions_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Identitas login kedua role. Satu-satunya sumber email, nama, role dan status akun.
CREATE TABLE users (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  role           ENUM('EMPLOYEE', 'ADMIN_HRD') NOT NULL,
  email          VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  name           VARCHAR(120) NOT NULL,
  -- Hash scrypt saja. NULL berarti akses awal belum diterbitkan dan login selalu ditolak.
  password_hash  VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     DATETIME(3) NOT NULL,
  updated_at     DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_email (email),
  CONSTRAINT ck_users_email_normalized CHECK (email <> '' AND email = LOWER(TRIM(email))),
  CONSTRAINT ck_users_name CHECK (name <> '')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Session server-side. Cookie berisi token acak; DB hanya menyimpan SHA-256 hex token tersebut.
CREATE TABLE sessions (
  token_hash  CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id     BIGINT UNSIGNED NOT NULL,
  created_at  DATETIME(3) NOT NULL,
  expires_at  DATETIME(3) NOT NULL,
  revoked_at  DATETIME(3) NULL,
  PRIMARY KEY (token_hash),
  KEY ix_sessions_user (user_id, revoked_at),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT ck_sessions_expiry CHECK (expires_at > created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Data master karyawan, 1:1 dengan users ber-role EMPLOYEE. Akun HRD tidak memiliki baris di sini.
CREATE TABLE employees (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id            BIGINT UNSIGNED NOT NULL,
  nik                VARCHAR(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  division_id        SMALLINT UNSIGNED NOT NULL,
  city               VARCHAR(80) NULL,
  eligible_from      DATE NOT NULL,
  avatar_storage_key VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
  avatar_mime        ENUM('image/jpeg', 'image/png') NULL,
  avatar_size_bytes  INT UNSIGNED NULL,
  deleted_at         DATETIME(3) NULL,
  created_at         DATETIME(3) NOT NULL,
  -- Dinaikkan pada setiap mutasi master, termasuk nama, email dan status di users serta foto profil.
  updated_at         DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_employees_user (user_id),
  UNIQUE KEY uq_employees_nik (nik),
  UNIQUE KEY uq_employees_avatar (avatar_storage_key),
  KEY ix_employees_division (division_id),
  CONSTRAINT fk_employees_user FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT fk_employees_division FOREIGN KEY (division_id) REFERENCES divisions (id),
  CONSTRAINT ck_employees_nik_normalized CHECK (nik <> '' AND nik = UPPER(TRIM(nik))),
  CONSTRAINT ck_employees_avatar CHECK (
    (avatar_storage_key IS NULL AND avatar_mime IS NULL AND avatar_size_bytes IS NULL)
    OR (avatar_storage_key IS NOT NULL AND avatar_mime IS NOT NULL AND avatar_size_bytes BETWEEN 1 AND 2097152)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Interval aktif historis [active_from, active_to) per hari WIB. Eligibility tanggal D:
-- D >= employees.eligible_from AND ada interval dengan active_from <= D AND (active_to IS NULL OR D < active_to).
CREATE TABLE employee_active_periods (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  employee_id  BIGINT UNSIGNED NOT NULL,
  active_from  DATE NOT NULL,
  active_to    DATE NULL,
  -- 1 untuk interval terbuka, NULL untuk interval tertutup: UNIQUE di bawah membatasi satu interval terbuka.
  open_marker  TINYINT AS (IF(active_to IS NULL, 1, NULL)) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY uq_periods_one_open (employee_id, open_marker),
  KEY ix_periods_employee_from (employee_id, active_from),
  CONSTRAINT fk_periods_employee FOREIGN KEY (employee_id) REFERENCES employees (id),
  CONSTRAINT ck_periods_range CHECK (active_to IS NULL OR active_to >= active_from)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Fakta check-in. Hari tanpa check-in tidak memiliki baris; statusnya dihitung saat dibaca.
CREATE TABLE attendances (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  employee_id           BIGINT UNSIGNED NOT NULL,
  attendance_date       DATE NOT NULL,
  checked_in_at         DATETIME(3) NOT NULL,
  status                ENUM('HADIR', 'TERLAMBAT') NOT NULL,
  late_minutes          SMALLINT UNSIGNED NOT NULL,
  -- Lokasi dari perangkat, hanya untuk HRD. location_captured_at adalah waktu fix GPS, bukan waktu absensi.
  latitude              DECIMAL(8,6) NOT NULL,
  longitude             DECIMAL(9,6) NOT NULL,
  accuracy_meters       DOUBLE NOT NULL,
  location_captured_at  DATETIME(3) NOT NULL,
  location_label        VARCHAR(80) NULL,
  photo_storage_key     VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  photo_mime            ENUM('image/jpeg', 'image/png') NOT NULL,
  photo_size_bytes      INT UNSIGNED NOT NULL,
  idempotency_key       VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  payload_sha256        CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY (id),
  -- Satu check-in per karyawan per tanggal WIB; juga indeks riwayat dan kalender per karyawan.
  UNIQUE KEY uq_attendances_employee_date (employee_id, attendance_date),
  UNIQUE KEY uq_attendances_employee_idempotency (employee_id, idempotency_key),
  UNIQUE KEY uq_attendances_photo (photo_storage_key),
  -- Monitoring per tanggal dan tren tujuh hari kerja (range tanggal).
  KEY ix_attendances_date (attendance_date, employee_id),
  CONSTRAINT fk_attendances_employee FOREIGN KEY (employee_id) REFERENCES employees (id),
  CONSTRAINT ck_attendances_status CHECK (
    (status = 'HADIR' AND late_minutes = 0) OR (status = 'TERLAMBAT' AND late_minutes > 0)
  ),
  CONSTRAINT ck_attendances_wib_date CHECK (attendance_date = DATE(checked_in_at + INTERVAL 7 HOUR)),
  CONSTRAINT ck_attendances_location CHECK (
    latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180 AND accuracy_meters >= 0
  ),
  CONSTRAINT ck_attendances_photo CHECK (photo_size_bytes BETWEEN 1 AND 5242880)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Hak akses service monitoring (read-only). Dijalankan terpisah oleh DBA; user, host dan password tidak disimpan di repo.
-- GRANT SELECT ON <db>.divisions TO '<monitoring_user>'@'<host>';
-- GRANT SELECT ON <db>.employees TO '<monitoring_user>'@'<host>';
-- GRANT SELECT ON <db>.employee_active_periods TO '<monitoring_user>'@'<host>';
-- GRANT SELECT ON <db>.attendances TO '<monitoring_user>'@'<host>';
-- GRANT SELECT (id, name) ON <db>.users TO '<monitoring_user>'@'<host>';
-- Tidak ada akses ke sessions maupun ke users.email, users.password_hash.
