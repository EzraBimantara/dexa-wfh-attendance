import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { QueryRunner } from 'typeorm'
import { BACKEND_ROOT } from '../src/config'
import { MIGRATIONS } from '../src/database/migrations'
import { INITIAL_SCHEMA, InitialSchema1797811200000 } from '../src/database/migrations/1797811200000-InitialSchema'
import { DOMAIN_TABLES } from '../src/database/target'

/** Spasi dirapatkan agar perbandingan peka terhadap setiap token, bukan format. */
function normalize(sql: string): string {
  return sql.replace(/\s+/g, ' ').replace(/\s*([(),])\s*/g, '$1').trim()
}

function schemaSqlTables(): string[] {
  const text = readFileSync(join(BACKEND_ROOT, '..', '..', 'docs', 'backend', 'schema.sql'), 'utf8')
  return text.replace(/--[^\n]*/g, '').split(';').map(statement => statement.trim())
    .filter(statement => /^CREATE TABLE /.test(statement)).map(normalize)
}

function recorder(): { runner: QueryRunner; queries: string[] } {
  const queries: string[] = []
  return { queries, runner: { query: async (sql: string) => { queries.push(sql) } } as unknown as QueryRunner }
}

test('migration awal identik token demi token dengan DDL B0 di docs/backend/schema.sql', () => {
  const expected = schemaSqlTables()
  assert.equal(expected.length, 6)
  assert.deepEqual(INITIAL_SCHEMA.map(normalize), expected)
  assert.deepEqual(expected.map(statement => /^CREATE TABLE (\w+)/.exec(statement)?.[1]), [...DOMAIN_TABLES])
})

test('up: satu statement per query tanpa multipleStatements; down: DROP berurutan FK terbalik', async () => {
  const { runner, queries } = recorder()
  const migration = new InitialSchema1797811200000()
  await migration.up(runner)
  assert.equal(queries.length, 6)
  assert.ok(queries.every(sql => !sql.includes(';')))
  queries.length = 0
  await migration.down(runner)
  assert.deepEqual(queries, [...DOMAIN_TABLES].reverse().map(table => `DROP TABLE ${table}`))
})

test('nama migration memuat timestamp 13 digit yang diminta TypeORM', () => {
  assert.equal(MIGRATIONS.length, 1)
  assert.match(new InitialSchema1797811200000().name, /^InitialSchema\d{13}$/)
})
