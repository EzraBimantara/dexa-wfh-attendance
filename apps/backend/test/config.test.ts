import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  BACKEND_ROOT, ConfigError, ENV_FILE, loadApiConfig, loadMigrationConfig, loadMonitoringConfig, loadSeedConfig,
} from '../src/config'

const ENV = {
  NODE_ENV: 'development', API_PORT: '3000', MONITORING_HOST: '127.0.0.1', MONITORING_PORT: '4001',
  DB_HOST: '127.0.0.1', DB_PORT: '3307', DB_NAME: 'dexawfhdev',
  DB_MIGRATION_USER: 'dexa_migrate', DB_MIGRATION_PASSWORD: 'secret-migrate',
  DB_API_USER: 'dexa_api', DB_API_PASSWORD: 'secret-api',
  DB_MONITOR_USER: 'dexa_monitor', DB_MONITOR_PASSWORD: 'secret-monitor',
  SEED_EMPLOYEE_PASSWORD: 'secret-employee', SEED_HRD_PASSWORD: 'secret-hrd',
  WEB_ORIGIN: 'http://127.0.0.1:5173', CSRF_SECRET: 'secret-csrf-0123456789abcdefghijklmnopqrstuv',
}

function secretsIn(config: unknown): string[] {
  return (JSON.stringify(config).match(/secret-[a-z]+/g) ?? []).sort()
}

test('setiap proses hanya menerima kredensial identitasnya sendiri', () => {
  assert.deepEqual(secretsIn(loadApiConfig(ENV)), ['secret-api', 'secret-csrf'])
  assert.deepEqual(secretsIn(loadMonitoringConfig(ENV)), ['secret-monitor'])
  assert.deepEqual(secretsIn(loadMigrationConfig(ENV)), ['secret-migrate'])
  assert.deepEqual(secretsIn(loadSeedConfig(ENV)), ['secret-api', 'secret-employee', 'secret-hrd'])
  assert.equal(loadApiConfig(ENV).db.username, 'dexa_api')
  assert.equal(loadMonitoringConfig(ENV).db.username, 'dexa_monitor')
  assert.deepEqual(loadMonitoringConfig(ENV).listen, { host: '127.0.0.1', port: 4001 })
})

test('variabel hilang atau tidak valid ditolak dengan nama saja, tanpa nilai dan tanpa fallback', () => {
  const broken = { ...ENV, DB_API_USER: '', DB_API_PASSWORD: undefined, API_PORT: '3000x', DB_NAME: 'dexa;drop' }
  assert.throws(() => loadApiConfig(broken), (error: unknown) => {
    assert.ok(error instanceof ConfigError)
    for (const name of ['DB_API_USER', 'DB_API_PASSWORD', 'API_PORT', 'DB_NAME']) assert.match(error.message, new RegExp(name))
    assert.doesNotMatch(error.message, /secret|3000x|dexa;drop|root/)
    return true
  })
})

test('migration dan seed hanya untuk development; password seed wajib berbeda dan maksimal 128', () => {
  assert.throws(() => loadMigrationConfig({ ...ENV, NODE_ENV: 'production' }), /NODE_ENV=development/)
  assert.throws(() => loadSeedConfig({ ...ENV, NODE_ENV: 'test' }), /NODE_ENV=development/)
  assert.throws(() => loadSeedConfig({ ...ENV, SEED_HRD_PASSWORD: ENV.SEED_EMPLOYEE_PASSWORD }), /harus berbeda/)
  assert.throws(() => loadSeedConfig({ ...ENV, SEED_HRD_PASSWORD: 'x'.repeat(129) }), /maksimal 128/)
})

test('WEB_ORIGIN dan CSRF_SECRET wajib di production; development memakai origin Vite 127.0.0.1 dan secret acak', () => {
  const base = Object.fromEntries(Object.entries(ENV).filter(([name]) => name !== 'WEB_ORIGIN' && name !== 'CSRF_SECRET'))
  assert.throws(() => loadApiConfig({ ...base, NODE_ENV: 'production' }), (error: unknown) => {
    assert.ok(error instanceof ConfigError)
    assert.match(error.message, /WEB_ORIGIN wajib diisi/)
    assert.match(error.message, /CSRF_SECRET wajib diisi di production/)
    assert.doesNotMatch(error.message, /secret-/)
    return true
  })
  const [first, second] = [loadApiConfig(base), loadApiConfig(base)]
  assert.equal(first.webOrigin, 'http://127.0.0.1:5173')
  assert.ok(first.csrfSecret.length >= 32 && first.csrfSecret !== second.csrfSecret)
  assert.equal(loadApiConfig({ ...ENV, NODE_ENV: 'production' }).webOrigin, ENV.WEB_ORIGIN)
  for (const origin of ['http://127.0.0.1:5173/', 'http://127.0.0.1:5173/app', '*', 'null', 'ftp://127.0.0.1']) {
    assert.throws(() => loadApiConfig({ ...ENV, WEB_ORIGIN: origin }), /WEB_ORIGIN harus origin http\(s\)/)
  }
  assert.throws(() => loadApiConfig({ ...ENV, CSRF_SECRET: 'pendek' }), /CSRF_SECRET harus 32–1024 karakter/)
})

test('.env dibaca dari root package backend dan tetap diabaikan Git; .env.example tanpa secret', () => {
  assert.equal(ENV_FILE, join(BACKEND_ROOT, '.env'))
  assert.ok(existsSync(join(BACKEND_ROOT, 'package.json')))
  assert.match(readFileSync(join(BACKEND_ROOT, '.gitignore'), 'utf8'), /^\.env$/m)
  const example = readFileSync(join(BACKEND_ROOT, '.env.example'), 'utf8')
  for (const name of Object.keys(ENV)) assert.match(example, new RegExp(`^${name}=`, 'm'))
  assert.deepEqual(example.match(/^\w*(PASSWORD|SECRET)=.+$/gm), null)
})
