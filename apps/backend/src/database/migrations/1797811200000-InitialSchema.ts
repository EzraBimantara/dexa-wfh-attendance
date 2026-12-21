import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * DDL B0 dari docs/backend/schema.sql tanpa komentar, dalam urutan FK. Satu statement per query
 * (tanpa multipleStatements). test/schema.test.ts menjaga teksnya tetap identik dengan schema.sql.
 */
export const INITIAL_SCHEMA: readonly string[] = [
  `CREATE TABLE divisions (
    id    SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
    code  ENUM('IT', 'HR', 'FINANCE', 'OPERATIONS', 'QA', 'RND', 'OTHER') NOT NULL,
    name  VARCHAR(80) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_divisions_code (code),
    UNIQUE KEY uq_divisions_name (name)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`,

  `CREATE TABLE users (
    id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    role           ENUM('EMPLOYEE', 'ADMIN_HRD') NOT NULL,
    email          VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    name           VARCHAR(120) NOT NULL,
    password_hash  VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
    is_active      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at     DATETIME(3) NOT NULL,
    updated_at     DATETIME(3) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_users_email (email),
    CONSTRAINT ck_users_email_normalized CHECK (email <> '' AND email = LOWER(TRIM(email))),
    CONSTRAINT ck_users_name CHECK (name <> '')
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`,

  `CREATE TABLE sessions (
    token_hash  CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id     BIGINT UNSIGNED NOT NULL,
    created_at  DATETIME(3) NOT NULL,
    expires_at  DATETIME(3) NOT NULL,
    revoked_at  DATETIME(3) NULL,
    PRIMARY KEY (token_hash),
    KEY ix_sessions_user (user_id, revoked_at),
    CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id),
    CONSTRAINT ck_sessions_expiry CHECK (expires_at > created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`,

  `CREATE TABLE employees (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`,

  `CREATE TABLE employee_active_periods (
    id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    employee_id  BIGINT UNSIGNED NOT NULL,
    active_from  DATE NOT NULL,
    active_to    DATE NULL,
    open_marker  TINYINT AS (IF(active_to IS NULL, 1, NULL)) STORED,
    PRIMARY KEY (id),
    UNIQUE KEY uq_periods_one_open (employee_id, open_marker),
    KEY ix_periods_employee_from (employee_id, active_from),
    CONSTRAINT fk_periods_employee FOREIGN KEY (employee_id) REFERENCES employees (id),
    CONSTRAINT ck_periods_range CHECK (active_to IS NULL OR active_to >= active_from)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`,

  `CREATE TABLE attendances (
    id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    employee_id           BIGINT UNSIGNED NOT NULL,
    attendance_date       DATE NOT NULL,
    checked_in_at         DATETIME(3) NOT NULL,
    status                ENUM('HADIR', 'TERLAMBAT') NOT NULL,
    late_minutes          SMALLINT UNSIGNED NOT NULL,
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
    UNIQUE KEY uq_attendances_employee_date (employee_id, attendance_date),
    UNIQUE KEY uq_attendances_employee_idempotency (employee_id, idempotency_key),
    UNIQUE KEY uq_attendances_photo (photo_storage_key),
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`,
]

/** Urutan FK terbalik. Hanya untuk rollback eksplisit; tidak ada script npm yang memanggilnya. */
export const INITIAL_SCHEMA_DROP_ORDER = [
  'attendances', 'employee_active_periods', 'employees', 'sessions', 'users', 'divisions',
] as const

export class InitialSchema1797811200000 implements MigrationInterface {
  name = 'InitialSchema1797811200000'

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const statement of INITIAL_SCHEMA) await queryRunner.query(statement)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of INITIAL_SCHEMA_DROP_ORDER) await queryRunner.query(`DROP TABLE ${table}`)
  }
}
