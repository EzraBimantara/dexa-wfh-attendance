import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DbConfig } from '../src/config'
import { MIGRATION_NAMES } from '../src/database/migrations'
import {
  DOMAIN_TABLES, configTargetProblems, migrationPlan, seedProblems, serverProblems, type ServerIdentity,
} from '../src/database/target'

const MYSQL: ServerIdentity = {
  version: '8.4.13', versionComment: 'MySQL Community Server - GPL', port: 3307,
  datadir: 'C:\\ProgramData\\MySQL\\MySQL Server 8.4\\Data\\', database: 'dexawfhdev',
  currentUser: 'dexa_migrate@127.0.0.1', timeZone: '+00:00',
}
const DB: DbConfig = { host: '127.0.0.1', port: 3307, database: 'dexawfhdev', username: 'dexa_migrate', password: 'x' }

test('target lokal MySQL 8.4 pada 127.0.0.1:3307/dexawfhdev diterima', () => {
  assert.deepEqual(configTargetProblems(DB), [])
  assert.deepEqual(serverProblems(MYSQL, 'dexa_migrate'), [])
})

test('MariaDB XAMPP, port lain, datadir XAMPP, schema lain, akun lain dan zona sesi lain ditolak', () => {
  assert.equal(configTargetProblems({ ...DB, port: 3306 }).length, 1)
  assert.equal(configTargetProblems({ ...DB, host: 'localhost', database: 'other' }).length, 2)
  const cases: Partial<ServerIdentity>[] = [
    { version: '10.4.32-MariaDB', versionComment: 'mariadb.org binary distribution' },
    { version: '8.0.39' },
    { port: 3306 },
    { datadir: 'C:\\xampp\\mysql\\data\\' },
    { database: 'phpmyadmin' },
    { database: null },
    { currentUser: 'root@localhost' },
    { timeZone: 'SYSTEM' },
  ]
  for (const change of cases) assert.equal(serverProblems({ ...MYSQL, ...change }, 'dexa_migrate').length, 1, JSON.stringify(change))
})

test('rencana migration: schema kosong tertunda, schema lengkap tidak ada perubahan', () => {
  assert.deepEqual(migrationPlan({ tables: [], executed: null }, MIGRATION_NAMES), { pending: [...MIGRATION_NAMES], problems: [] })
  const applied = { tables: [...DOMAIN_TABLES, 'migrations'], executed: [...MIGRATION_NAMES] }
  assert.deepEqual(migrationPlan(applied, MIGRATION_NAMES), { pending: [], problems: [] })
})

test('migration menolak tabel asing, tabel domain tanpa histori, histori asing dan tabel yang hilang', () => {
  assert.match(migrationPlan({ tables: ['wp_posts'], executed: null }, MIGRATION_NAMES).problems.join(), /di luar B0/)
  assert.match(migrationPlan({ tables: ['users', 'divisions'], executed: null }, MIGRATION_NAMES).problems.join(), /tanpa histori/)
  assert.match(migrationPlan({ tables: ['migrations'], executed: ['Other1700000000000'] }, MIGRATION_NAMES).problems.join(), /tidak dikenal/)
  assert.match(migrationPlan({ tables: ['migrations', 'users'], executed: [...MIGRATION_NAMES] }, MIGRATION_NAMES).problems.join(), /tabel hilang/)
})

test('seed butuh histori lengkap dan semua tabel domain terbaca oleh akun api', () => {
  assert.deepEqual(seedProblems({ tables: [...DOMAIN_TABLES, 'migrations'], executed: [...MIGRATION_NAMES] }, MIGRATION_NAMES), [])
  assert.match(seedProblems({ tables: [], executed: null }, MIGRATION_NAMES).join(), /GRANT runtime/)
  assert.match(seedProblems({ tables: ['migrations', 'divisions'], executed: [...MIGRATION_NAMES] }, MIGRATION_NAMES).join(), /GRANT runtime/)
  assert.match(seedProblems({ tables: [...DOMAIN_TABLES, 'migrations'], executed: [] }, MIGRATION_NAMES).join(), /tertunda/)
})
