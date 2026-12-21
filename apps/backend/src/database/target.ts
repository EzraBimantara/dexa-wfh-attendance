import type { DbConfig } from '../config'
import { INITIAL_MIGRATION, MIGRATIONS_TABLE } from './migrations'

/** Satu-satunya target tulis yang diizinkan untuk migration:run dan seed:dev. */
export const DEV_TARGET = { host: '127.0.0.1', port: 3307, database: 'dexawfhdev', versionPrefix: '8.4.' } as const

export const DOMAIN_TABLES = [
  'divisions', 'users', 'sessions', 'employees', 'employee_active_periods', 'attendances',
] as const

export interface Queryable {
  query(sql: string, parameters?: unknown[]): Promise<unknown>
}

export interface ServerIdentity {
  readonly version: string
  readonly versionComment: string
  readonly port: number
  readonly datadir: string
  readonly database: string | null
  readonly currentUser: string
  readonly timeZone: string
}

export interface SchemaState {
  /** Tabel dan view di DATABASE() yang terlihat oleh akun yang terhubung. */
  readonly tables: readonly string[]
  /** Nama migration tercatat; null bila tabel histori tidak ada atau tidak terbaca. */
  readonly executed: readonly string[] | null
}

type Row = Record<string, unknown>

async function rows(db: Queryable, sql: string): Promise<Row[]> {
  return (await db.query(sql)) as Row[]
}

/** Masalah pada konfigurasi sebelum koneksi dibuka. */
export function configTargetProblems(db: DbConfig): string[] {
  const problems: string[] = []
  if (db.host !== DEV_TARGET.host) problems.push(`DB_HOST harus ${DEV_TARGET.host}`)
  if (db.port !== DEV_TARGET.port) problems.push(`DB_PORT harus ${DEV_TARGET.port}`)
  if (db.database !== DEV_TARGET.database) problems.push(`DB_NAME harus ${DEV_TARGET.database}`)
  return problems
}

export async function readServerIdentity(db: Queryable): Promise<ServerIdentity> {
  const [row] = await rows(db, `SELECT VERSION() AS version, @@version_comment AS versionComment, @@port AS port,
    @@datadir AS datadir, DATABASE() AS db, CURRENT_USER() AS currentUser, @@session.time_zone AS timeZone`)
  if (!row) throw new Error('Identitas server MySQL tidak terbaca.')
  return {
    version: String(row.version),
    versionComment: String(row.versionComment ?? ''),
    port: Number(row.port),
    datadir: String(row.datadir),
    database: row.db === null || row.db === undefined ? null : String(row.db),
    currentUser: String(row.currentUser),
    timeZone: String(row.timeZone),
  }
}

/** Memastikan koneksi benar-benar ke MySQL 8.4 lokal pada schema dev, bukan MariaDB XAMPP. */
export function serverProblems(server: ServerIdentity, expectedUser: string): string[] {
  const problems: string[] = []
  if (`${server.version} ${server.versionComment}`.toLowerCase().includes('mariadb')) {
    problems.push('server adalah MariaDB, bukan MySQL 8.4')
  } else if (!server.version.startsWith(DEV_TARGET.versionPrefix)) {
    problems.push(`VERSION() ${server.version} bukan MySQL 8.4.x`)
  }
  if (server.port !== DEV_TARGET.port) problems.push(`@@port ${server.port} bukan ${DEV_TARGET.port}`)
  if (/xampp/i.test(server.datadir)) problems.push('@@datadir berada di folder XAMPP')
  if (server.database !== DEV_TARGET.database) problems.push(`DATABASE() bukan ${DEV_TARGET.database}`)
  if (server.currentUser.split('@')[0] !== expectedUser) problems.push('CURRENT_USER() bukan akun yang dikonfigurasi untuk perintah ini')
  if (server.timeZone !== '+00:00') problems.push(`time_zone sesi ${server.timeZone}, seharusnya +00:00`)
  return problems
}

export async function readSchemaState(db: Queryable): Promise<SchemaState> {
  const tables = (await rows(db,
    'SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME',
  )).map(row => String(row.name))
  if (!tables.includes(MIGRATIONS_TABLE)) return { tables, executed: null }
  const executed = (await rows(db, `SELECT name FROM ${MIGRATIONS_TABLE} ORDER BY id`)).map(row => String(row.name))
  return { tables, executed }
}

/**
 * Rencana migration:run. Menolak schema yang berisi tabel di luar B0, histori asing, atau tabel domain
 * yang tidak sesuai histori (misalnya schema.sql pernah dijalankan manual).
 */
export function migrationPlan(state: SchemaState, available: readonly string[]): { pending: string[]; problems: string[] } {
  const problems: string[] = []
  const known = new Set<string>([...DOMAIN_TABLES, MIGRATIONS_TABLE])
  const foreignTables = state.tables.filter(table => !known.has(table))
  if (foreignTables.length) problems.push(`schema berisi tabel di luar B0 (${foreignTables.join(', ')}); DB tampak dipakai proyek lain`)
  const executed = state.executed ?? []
  const foreignHistory = executed.filter(name => !available.includes(name))
  if (foreignHistory.length) problems.push(`histori migration tidak dikenal: ${foreignHistory.join(', ')}`)
  const present = DOMAIN_TABLES.filter(table => state.tables.includes(table))
  if (executed.includes(INITIAL_MIGRATION)) {
    const missing = DOMAIN_TABLES.filter(table => !present.includes(table))
    if (missing.length) problems.push(`histori mencatat ${INITIAL_MIGRATION}, tetapi tabel hilang: ${missing.join(', ')}`)
  } else if (present.length) {
    problems.push(`tabel domain sudah ada tanpa histori migration (${present.join(', ')})`)
  }
  return { pending: available.filter(name => !executed.includes(name)), problems }
}

/** Prasyarat seed:dev dengan akun api: semua migration tercatat dan tabel domain terbaca (GRANT runtime). */
export function seedProblems(state: SchemaState, available: readonly string[]): string[] {
  if (state.executed === null) {
    return ['tabel histori migrations tidak terbaca oleh akun api: jalankan migration:run lalu GRANT runtime']
  }
  const problems: string[] = []
  const pending = available.filter(name => !state.executed?.includes(name))
  if (pending.length) problems.push(`masih ada migration tertunda: ${pending.join(', ')}`)
  const foreign = state.executed.filter(name => !available.includes(name))
  if (foreign.length) problems.push(`histori migration tidak dikenal: ${foreign.join(', ')}`)
  const hidden = DOMAIN_TABLES.filter(table => !state.tables.includes(table))
  if (hidden.length) problems.push(`tabel belum terbaca oleh akun api (${hidden.join(', ')}): jalankan GRANT runtime`)
  return problems
}
