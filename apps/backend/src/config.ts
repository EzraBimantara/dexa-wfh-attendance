import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'

/** Root package backend: dist/src/config.js → apps/backend. */
export const BACKEND_ROOT = resolve(__dirname, '..', '..')
/** Satu file lokal untuk CLI dan Nest. Diabaikan Git; process.env tidak dibaca atau diubah. */
export const ENV_FILE = join(BACKEND_ROOT, '.env')
/** Foto bukti dan avatar privat, di luar web root dan diabaikan Git. */
export const STORAGE_ROOT = join(BACKEND_ROOT, 'storage')

export type Env = Readonly<Record<string, string | undefined>>
export type NodeEnv = 'development' | 'test' | 'production'

export interface Endpoint { readonly host: string; readonly port: number }
export interface DbConfig extends Endpoint {
  readonly database: string
  readonly username: string
  readonly password: string
}
export interface ApiConfig {
  readonly nodeEnv: NodeEnv
  readonly port: number
  readonly monitoring: Endpoint
  readonly db: DbConfig
  /** Satu-satunya origin web yang boleh memakai cookie sesi (CORS dan pemeriksaan Origin mutasi). */
  readonly webOrigin: string
  /** Kunci HMAC token CSRF (B0 §3). */
  readonly csrfSecret: string
  /** Base URL publik API untuk avatarUrl (B0 §6), mis. http://127.0.0.1:3000/api. */
  readonly apiBaseUrl: string
  /** Domain email kantor karyawan tanpa @ (B0 §8), mis. dexa.example. */
  readonly officeEmailDomain: string
  /**
   * Password awal akun karyawan yang dibuat HRD lewat `POST /employees`: hash scrypt-nya disimpan saat create.
   * Di luar production diisi dari SEED_EMPLOYEE_PASSWORD bila ada. null → `password_hash` NULL (belum bisa login).
   */
  readonly employeeInitialPassword: string | null
}
export interface MonitoringConfig { readonly nodeEnv: NodeEnv; readonly listen: Endpoint; readonly db: DbConfig }
export interface MigrationConfig { readonly nodeEnv: NodeEnv; readonly db: DbConfig }
export interface SeedConfig {
  readonly nodeEnv: NodeEnv
  readonly db: DbConfig
  readonly employeePassword: string
  readonly hrdPassword: string
}

/** Token DI Nest untuk ApiConfig. */
export const API_CONFIG = Symbol('API_CONFIG')
/**
 * WEB_ORIGIN bawaan di luar production: Vite (port 5173) pada host yang sama dengan API, agar cookie
 * SameSite=Lax tetap terkirim. localhost dan 127.0.0.1 adalah site berbeda.
 */
export const DEV_WEB_ORIGIN = 'http://127.0.0.1:5173'
/** OFFICE_EMAIL_DOMAIN bawaan di luar production, sama dengan seed dan mock frontend. */
export const DEV_OFFICE_EMAIL_DOMAIN = 'dexa.example'

/** Pesan hanya menyebut nama variabel dan aturannya, tidak pernah nilainya. */
export class ConfigError extends Error {
  override readonly name = 'ConfigError'
}

export function readEnvFile(file: string = ENV_FILE): Env {
  let content: string
  try {
    content = readFileSync(file, 'utf8')
  } catch {
    throw new ConfigError('apps/backend/.env tidak ditemukan. Salin .env.example menjadi .env lalu isi nilainya.')
  }
  // parseEnv tidak melakukan ekspansi ${VAR} dan tidak menyentuh process.env.
  return parseEnv(content)
}

class EnvReader {
  private readonly problems: string[] = []

  constructor(private readonly env: Env) {}

  text(name: string): string {
    const value = this.env[name]?.trim() ?? ''
    if (!value) this.problems.push(`${name} wajib diisi`)
    return value
  }

  /** Secret dipakai apa adanya (tanpa trim) dan tidak pernah dicetak. */
  secret(name: string, maxLength = 1024): string {
    const value = this.env[name] ?? ''
    if (!value) this.problems.push(`${name} wajib diisi`)
    else if (value.length > maxLength) this.problems.push(`${name} maksimal ${maxLength} karakter`)
    return value
  }

  /** Secret opsional: kosong atau tidak ada → null; selebihnya seperti `secret`. */
  optionalSecret(name: string, maxLength = 1024): string | null {
    return this.env[name] ? this.secret(name, maxLength) : null
  }

  port(name: string): number {
    const value = this.text(name)
    const port = Number(value)
    if (value && !(/^\d{1,5}$/.test(value) && port >= 1 && port <= 65535)) this.problems.push(`${name} harus port 1–65535`)
    return port
  }

  identifier(name: string): string {
    const value = this.text(name)
    if (value && !/^[A-Za-z0-9_]{1,64}$/.test(value)) this.problems.push(`${name} hanya boleh huruf, angka dan _`)
    return value
  }

  nodeEnv(): NodeEnv {
    const value = this.text('NODE_ENV')
    if (value && value !== 'development' && value !== 'test' && value !== 'production') {
      this.problems.push('NODE_ENV harus development, test atau production')
    }
    return value as NodeEnv
  }

  /** Origin http(s) persis, tanpa path atau garis miring akhir. Nilai kosong memakai fallback bila ada. */
  origin(name: string, fallback?: string): string {
    const value = this.env[name]?.trim() || fallback || ''
    if (!value) {
      this.problems.push(`${name} wajib diisi`)
      return value
    }
    let origin: string | undefined
    try {
      const url = new URL(value)
      if (url.protocol === 'http:' || url.protocol === 'https:') origin = url.origin
    } catch {
      origin = undefined
    }
    if (origin !== value) this.problems.push(`${name} harus origin http(s) tanpa path, misalnya ${DEV_WEB_ORIGIN}`)
    return value
  }

  /** URL http(s) absolut tanpa query, fragment atau garis miring akhir. Nilai kosong memakai fallback bila ada. */
  baseUrl(name: string, fallback?: string): string {
    const value = this.env[name]?.trim() || fallback || ''
    if (!value) {
      this.problems.push(`${name} wajib diisi`)
      return value
    }
    let valid: boolean
    try {
      const url = new URL(value)
      valid = (url.protocol === 'http:' || url.protocol === 'https:') && !url.pathname.endsWith('/')
        && `${url.origin}${url.pathname}` === value
    } catch {
      valid = false
    }
    if (!valid) this.problems.push(`${name} harus URL http(s) tanpa query dan garis miring akhir, misalnya http://127.0.0.1:3000/api`)
    return value
  }

  /** Nama domain huruf kecil tanpa @. Nilai kosong memakai fallback bila ada. */
  domain(name: string, fallback?: string): string {
    const value = this.env[name]?.trim() || fallback || ''
    if (!value) this.problems.push(`${name} wajib diisi`)
    else if (value.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value)) {
      this.problems.push(`${name} harus nama domain huruf kecil tanpa @, misalnya ${DEV_OFFICE_EMAIL_DOMAIN}`)
    }
    return value
  }

  /** Secret HMAC: wajib bila `required`; bila kosong dan tidak wajib, dibuat acak untuk proses ini saja. */
  hmacSecret(name: string, required: boolean): string {
    const value = this.env[name] ?? ''
    if (!value) {
      if (required) this.problems.push(`${name} wajib diisi di production`)
      return randomBytes(32).toString('base64url')
    }
    if (value.length < 32 || value.length > 1024) this.problems.push(`${name} harus 32–1024 karakter`)
    return value
  }

  require(condition: boolean, problem: string): void {
    if (!condition) this.problems.push(problem)
  }

  done<T>(config: T): T {
    if (this.problems.length) throw new ConfigError(`Konfigurasi apps/backend/.env tidak valid: ${this.problems.join('; ')}.`)
    return config
  }
}

function database(reader: EnvReader, user: string, password: string): DbConfig {
  return {
    host: reader.text('DB_HOST'),
    port: reader.port('DB_PORT'),
    database: reader.identifier('DB_NAME'),
    username: reader.text(user),
    password: reader.secret(password),
  }
}

/**
 * Proses api: akun DB api saja, alamat monitoring yang dipanggil, origin web, secret CSRF, base URL publik
 * dan domain email kantor. Di luar production, WEB_ORIGIN, CSRF_SECRET, API_BASE_URL dan OFFICE_EMAIL_DOMAIN
 * boleh kosong (DEV_WEB_ORIGIN, secret acak per proses, http://127.0.0.1:API_PORT/api dan dexa.example), dan
 * SEED_EMPLOYEE_PASSWORD yang sama dengan seed menjadi password awal akun karyawan yang dibuat HRD. Production
 * tidak membacanya: tidak ada password universal (B0), akun baru lahir dengan `password_hash` NULL.
 */
export function loadApiConfig(env: Env = readEnvFile()): ApiConfig {
  const reader = new EnvReader(env)
  const nodeEnv = reader.nodeEnv()
  const production = nodeEnv === 'production'
  const port = reader.port('API_PORT')
  return reader.done({
    nodeEnv,
    port,
    monitoring: { host: reader.text('MONITORING_HOST'), port: reader.port('MONITORING_PORT') },
    db: database(reader, 'DB_API_USER', 'DB_API_PASSWORD'),
    webOrigin: reader.origin('WEB_ORIGIN', production ? undefined : DEV_WEB_ORIGIN),
    csrfSecret: reader.hmacSecret('CSRF_SECRET', production),
    apiBaseUrl: reader.baseUrl('API_BASE_URL', production ? undefined : `http://127.0.0.1:${port}/api`),
    officeEmailDomain: reader.domain('OFFICE_EMAIL_DOMAIN', production ? undefined : DEV_OFFICE_EMAIL_DOMAIN),
    // Batas 128 mengikuti form login frontend, sama dengan loadSeedConfig.
    employeeInitialPassword: production ? null : reader.optionalSecret('SEED_EMPLOYEE_PASSWORD', 128),
  })
}

/** Proses monitoring: akun DB SELECT-only saja. */
export function loadMonitoringConfig(env: Env = readEnvFile()): MonitoringConfig {
  const reader = new EnvReader(env)
  return reader.done({
    nodeEnv: reader.nodeEnv(),
    listen: { host: reader.text('MONITORING_HOST'), port: reader.port('MONITORING_PORT') },
    db: database(reader, 'DB_MONITOR_USER', 'DB_MONITOR_PASSWORD'),
  })
}

/** CLI migration: akun DDL saja, hanya untuk development lokal. */
export function loadMigrationConfig(env: Env = readEnvFile()): MigrationConfig {
  const reader = new EnvReader(env)
  const nodeEnv = reader.nodeEnv()
  reader.require(!nodeEnv || nodeEnv === 'development', 'migration:* hanya untuk NODE_ENV=development')
  return reader.done({ nodeEnv, db: database(reader, 'DB_MIGRATION_USER', 'DB_MIGRATION_PASSWORD') })
}

/** CLI seed:dev: DML memakai akun api, password awal dua akun uji, hanya development. */
export function loadSeedConfig(env: Env = readEnvFile()): SeedConfig {
  const reader = new EnvReader(env)
  const nodeEnv = reader.nodeEnv()
  reader.require(!nodeEnv || nodeEnv === 'development', 'seed:dev hanya untuk NODE_ENV=development')
  const config = {
    nodeEnv,
    db: database(reader, 'DB_API_USER', 'DB_API_PASSWORD'),
    // Batas 128 mengikuti form login frontend.
    employeePassword: reader.secret('SEED_EMPLOYEE_PASSWORD', 128),
    hrdPassword: reader.secret('SEED_HRD_PASSWORD', 128),
  }
  reader.require(
    !config.employeePassword || config.employeePassword !== config.hrdPassword,
    'SEED_EMPLOYEE_PASSWORD dan SEED_HRD_PASSWORD harus berbeda',
  )
  return reader.done(config)
}
