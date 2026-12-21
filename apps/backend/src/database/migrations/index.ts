import { InitialSchema1797811200000 } from './1797811200000-InitialSchema'

/** Daftar kelas eksplisit, bukan glob: CLI hanya memuat JS hasil build, tanpa TS/JS ganda. */
export const MIGRATIONS = [InitialSchema1797811200000]

export const MIGRATION_NAMES: readonly string[] = MIGRATIONS.map(Migration => new Migration().name)

export const INITIAL_MIGRATION = new InitialSchema1797811200000().name

/** Tabel histori TypeORM, terpisah dari enam tabel domain. */
export const MIGRATIONS_TABLE = 'migrations'
