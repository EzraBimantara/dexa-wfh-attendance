import 'reflect-metadata'
import { SafeError, describeFailure, runEntrypoint } from '../common/entrypoint'
import { loadMigrationConfig } from '../config'
import { connectDatabase } from './connection'
import { MIGRATIONS, MIGRATIONS_TABLE, MIGRATION_NAMES } from './migrations'
import {
  DOMAIN_TABLES, configTargetProblems, migrationPlan, readSchemaState, readServerIdentity, serverProblems,
} from './target'

/**
 * migration:show | migration:run. Memakai akun migration saja. Sebelum menulis, target diperiksa:
 * 127.0.0.1:3307, MySQL 8.4.x (bukan MariaDB), datadir di luar XAMPP, DATABASE(), CURRENT_USER(),
 * tabel dan histori migration. Tidak ada revert, DROP atau reset dari CLI ini.
 */
async function main(command: string | undefined): Promise<void> {
  if (command !== 'show' && command !== 'run') throw new SafeError('Pemakaian: node dist/src/database/migrate.js show|run')
  const config = loadMigrationConfig()
  const targetProblems = configTargetProblems(config.db)
  if (targetProblems.length) throw new SafeError(`Target ditolak sebelum koneksi: ${targetProblems.join('; ')}.`)

  const dataSource = await connectDatabase(config, {
    migrations: MIGRATIONS,
    migrationsTableName: MIGRATIONS_TABLE,
    migrationsTransactionMode: 'none',
  })
  try {
    const server = await readServerIdentity(dataSource)
    console.log(`Target: MySQL ${server.version} · @@port ${server.port} · DATABASE() ${server.database} · ` +
      `CURRENT_USER() ${server.currentUser} · time_zone ${server.timeZone}`)
    console.log(`@@datadir: ${server.datadir}`)
    const problems = serverProblems(server, config.db.username)
    if (problems.length) throw new SafeError(`Target ditolak, tidak ada perubahan: ${problems.join('; ')}.`)

    const state = await readSchemaState(dataSource)
    const plan = migrationPlan(state, MIGRATION_NAMES)
    if (plan.problems.length) throw new SafeError(`Schema ditolak, tidak ada perubahan: ${plan.problems.join('; ')}.`)
    for (const name of MIGRATION_NAMES) console.log(`${plan.pending.includes(name) ? '[ ]' : '[X]'} ${name}`)
    if (command === 'show' || !plan.pending.length) {
      console.log(plan.pending.length ? `${plan.pending.length} migration tertunda.` : 'Tidak ada migration tertunda.')
      return
    }

    try {
      const applied = await dataSource.runMigrations({ transaction: 'none' })
      console.log(`Diterapkan: ${applied.map(migration => migration.name).join(', ')}`)
    } catch (error) {
      // DDL MySQL meng-commit implisit per statement: rollback transaksi tidak menghapus tabel yang sudah dibuat.
      const after = await readSchemaState(dataSource).catch(() => null)
      const present = after ? DOMAIN_TABLES.filter(table => after.tables.includes(table)).join(', ') || 'tidak ada' : 'tidak terbaca'
      throw new SafeError(`Migration gagal: ${describeFailure(error)} Tidak ada rollback atau DROP yang dijalankan. ` +
        `Tabel domain yang kini ada: ${present}. Periksa schema di phpMyAdmin sebelum menjalankan ulang.`)
    }

    const after = await readSchemaState(dataSource)
    const missing = DOMAIN_TABLES.filter(table => !after.tables.includes(table))
    if (missing.length) throw new SafeError(`Migration selesai tetapi tabel tidak ditemukan: ${missing.join(', ')}.`)
    console.log(`Enam tabel domain tersedia: ${DOMAIN_TABLES.join(', ')}. Histori terpisah di tabel ${MIGRATIONS_TABLE}.`)
    console.log('Berikutnya: jalankan GRANT runtime (apps/backend/README.md), lalu seed:dev.')
  } finally {
    await dataSource.destroy()
  }
}

runEntrypoint('migration', () => main(process.argv[2]))
