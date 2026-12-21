import * as mysql2 from 'mysql2'
import { DataSource, type DataSourceOptions } from 'typeorm'
import type { DbConfig, NodeEnv } from '../config'

export type MysqlOptions = Extract<DataSourceOptions, { type: 'mysql' | 'mariadb' }>

/** Akun DB satu proses beserta NODE_ENV-nya; bentuk yang sama dengan config api, monitoring, migration dan seed. */
export interface DbTarget { readonly nodeEnv: NodeEnv; readonly db: DbConfig }

/**
 * mysql2 dengan `time_zone` sesi '+00:00' pada setiap koneksi pool (konvensi B0). Listener dipasang
 * sebelum koneksi pertama dibuat, dan perintah SET masuk antrean sebelum query lain pada koneksi itu.
 */
const utcMysql2 = {
  ...mysql2,
  createPool(options: mysql2.PoolOptions): mysql2.Pool {
    const pool = mysql2.createPool(options)
    pool.on('connection', connection => {
      connection.query("SET time_zone = '+00:00'", error => {
        if (error) connection.destroy()
      })
    })
    return pool
  },
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost'])

/**
 * caching_sha2_password (default MySQL 8.4) tanpa TLS memerlukan RSA public key server. Pengambilan key
 * hanya diizinkan untuk development lokal (NODE_ENV=development dan host loopback), karena tidak ada jalur
 * jaringan yang dapat menyisipkan key palsu. Production dan host lain memerlukan TLS, yang belum
 * dikonfigurasi di B1.
 */
function driverExtras({ nodeEnv, db }: DbTarget): mysql2.PoolOptions {
  return nodeEnv === 'development' && LOOPBACK_HOSTS.has(db.host) ? { allowPublicKeyRetrieval: true } : {}
}

export function mysqlOptions(target: DbTarget, overrides: Partial<MysqlOptions> = {}): MysqlOptions {
  const { db } = target
  return {
    extra: driverExtras(target),
    type: 'mysql',
    driver: utcMysql2,
    host: db.host,
    port: db.port,
    database: db.database,
    username: db.username,
    password: db.password,
    charset: 'utf8mb4_0900_ai_ci',
    // DATETIME(3) dibaca dan ditulis sebagai instant UTC.
    timezone: 'Z',
    // DATE tetap string 'YYYY-MM-DD' (tanggal WIB) agar tidak bergeser oleh zona waktu proses.
    dateStrings: ['DATE'],
    // BIGINT sebagai string desimal, sama dengan ID di kontrak.
    supportBigNumbers: true,
    bigNumberStrings: true,
    connectTimeout: 5000,
    poolSize: 5,
    synchronize: false,
    dropSchema: false,
    migrationsRun: false,
    logging: false,
    entities: [],
    ...overrides,
  } as MysqlOptions
}

export async function connectDatabase(target: DbTarget, overrides: Partial<MysqlOptions> = {}): Promise<DataSource> {
  const dataSource = new DataSource(mysqlOptions(target, overrides))
  await dataSource.initialize()
  return dataSource
}

interface DriverErrorShape { code?: unknown; sqlMessage?: unknown; message?: unknown }

/** Ringkasan error DB tanpa password, parameter maupun teks query. */
export function describeDbError(error: unknown): string {
  const { code, sqlMessage, message } = (error ?? {}) as DriverErrorShape
  switch (code) {
    case 'ECONNREFUSED':
      return 'MySQL tidak menerima koneksi pada DB_HOST:DB_PORT (ECONNREFUSED). Pastikan service MySQL84 berjalan.'
    case 'ETIMEDOUT':
      return 'Koneksi ke MySQL melewati batas waktu (ETIMEDOUT).'
    case 'ENOTFOUND':
      return 'DB_HOST tidak dapat di-resolve (ENOTFOUND).'
    case 'ER_ACCESS_DENIED_ERROR':
      return 'Login MySQL ditolak (ER_ACCESS_DENIED_ERROR). Periksa user dan password akun ini di apps/backend/.env.'
    case 'ER_DBACCESS_DENIED_ERROR':
      return 'Akun ini belum punya hak akses ke DB_NAME (ER_DBACCESS_DENIED_ERROR). Jalankan GRANT runtime di apps/backend/README.md.'
    case 'ER_TABLEACCESS_DENIED_ERROR':
    case 'ER_COLUMNACCESS_DENIED_ERROR':
      return `Hak akses tabel tidak cukup (${code}). Periksa GRANT runtime di apps/backend/README.md.`
    case 'ER_BAD_DB_ERROR':
      return 'Database DB_NAME tidak ditemukan (ER_BAD_DB_ERROR).'
  }
  const text = typeof sqlMessage === 'string' ? sqlMessage : typeof message === 'string' ? message : 'Error tidak dikenal.'
  return typeof code === 'string' ? `${code}: ${text}` : text
}
