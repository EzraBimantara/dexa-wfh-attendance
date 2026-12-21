import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DbConfig, NodeEnv } from '../src/config'
import { mysqlOptions } from '../src/database/connection'

const DB: DbConfig = { host: '127.0.0.1', port: 3307, database: 'dexawfhdev', username: 'dexa_api', password: 'secret-api' }

test('RSA public key MySQL hanya diambil untuk development lokal', () => {
  const extra = (nodeEnv: NodeEnv, host: string): unknown => mysqlOptions({ nodeEnv, db: { ...DB, host } }).extra
  for (const host of ['127.0.0.1', 'localhost', '::1']) assert.deepEqual(extra('development', host), { allowPublicKeyRetrieval: true })
  for (const nodeEnv of ['production', 'test'] as const) assert.deepEqual(extra(nodeEnv, '127.0.0.1'), {})
  assert.deepEqual(extra('development', 'db.example.internal'), {})
  assert.deepEqual(extra('development', '10.0.0.5'), {})
})

test('DataSource tidak pernah mengubah schema sendiri', () => {
  const options = mysqlOptions({ nodeEnv: 'development', db: DB })
  assert.equal(options.synchronize, false)
  assert.equal(options.dropSchema, false)
  assert.equal(options.migrationsRun, false)
})
