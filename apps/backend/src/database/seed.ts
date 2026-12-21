import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { DataSource } from 'typeorm'
import { SafeError, runEntrypoint } from '../common/entrypoint'
import { hashPassword } from '../common/password'
import { STORAGE_ROOT, loadSeedConfig, type SeedConfig } from '../config'
import { connectDatabase } from './connection'
import { MIGRATION_NAMES } from './migrations'
import {
  SEED_DIVISIONS, SEED_EMPLOYEES, SEED_HRD, SEED_TEST_EMPLOYEE,
  payloadSha256, planAttendances, seedWindow, syntheticEvidencePng, type SeedPerson,
} from './seed-data'
import { configTargetProblems, readSchemaState, readServerIdentity, seedProblems, serverProblems } from './target'

type Row = Record<string, unknown>
type Query = (sql: string, parameters?: unknown[]) => Promise<Row[]>

interface Inserted { divisions: number; users: number; employees: number; periods: number; attendances: number }
interface SeedResult { readonly from: string; readonly today: string; readonly inserted: Inserted }

function placeholders(values: readonly unknown[]): string {
  return values.map(() => '?').join(', ')
}

function insertUser(query: Query, role: 'EMPLOYEE' | 'ADMIN_HRD', person: SeedPerson, passwordHash: string | null, at: Date): Promise<Row[]> {
  return query(
    'INSERT INTO users (role, email, name, password_hash, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, TRUE, ?, ?)',
    [role, person.email, person.name, passwordHash, at, at],
  )
}

/** Eligibility B0 pada tanggal D: D >= eligible_from dan ada interval active_from <= D < active_to (NULL terbuka). */
async function loadEligibility(query: Query, employeeIds: readonly string[]): Promise<(employeeId: string, date: string) => boolean> {
  const list = placeholders(employeeIds)
  const employees = await query(`SELECT id, eligible_from AS eligibleFrom FROM employees WHERE id IN (${list})`, [...employeeIds])
  const periods = await query(
    `SELECT employee_id AS employeeId, active_from AS activeFrom, active_to AS activeTo FROM employee_active_periods WHERE employee_id IN (${list})`,
    [...employeeIds],
  )
  const eligibleFrom = new Map(employees.map(row => [String(row.id), String(row.eligibleFrom)]))
  return (employeeId, date) => {
    const start = eligibleFrom.get(employeeId)
    return start !== undefined && date >= start && periods.some(period =>
      String(period.employeeId) === employeeId && String(period.activeFrom) <= date &&
      (period.activeTo === null || date < String(period.activeTo)))
  }
}

/**
 * Satu transaksi dengan parameter binding. Hanya menambah baris yang belum ada berdasarkan unique key stabil
 * (kode divisi, email, NIK, karyawan + tanggal). Data manual, password lama dan absensi asli tidak diubah.
 * Session tidak dibuat. File bukti ditulis sebelum barisnya, dan dihapus lagi bila transaksi gagal.
 */
async function seed(dataSource: DataSource, config: SeedConfig, now: Date): Promise<SeedResult> {
  const runner = dataSource.createQueryRunner()
  const createdFiles: string[] = []
  await runner.connect()
  try {
    await runner.startTransaction()
    const query: Query = async (sql, parameters) => (await runner.query(sql, parameters)) as Row[]

    // Tanggal acuan: created_at akun uji dari seed pertama. Seed ulang pada hari lain menghasilkan dataset sama.
    const [anchor] = await query('SELECT created_at AS createdAt FROM users WHERE email = ?', [SEED_TEST_EMPLOYEE.email])
    const reference = anchor?.createdAt instanceof Date ? anchor.createdAt : now
    const { from, today } = seedWindow(reference)
    const inserted: Inserted = { divisions: 0, users: 0, employees: 0, periods: 0, attendances: 0 }

    const divisionIds = new Map<string, string>()
    for (const division of SEED_DIVISIONS) {
      let [row] = await query('SELECT id FROM divisions WHERE code = ?', [division.code])
      if (!row) {
        await query('INSERT INTO divisions (code, name) VALUES (?, ?)', [division.code, division.name])
        ;[row] = await query('SELECT id FROM divisions WHERE code = ?', [division.code])
        inserted.divisions++
      }
      divisionIds.set(division.code, String(row?.id))
    }

    const [hrd] = await query('SELECT role FROM users WHERE email = ?', [SEED_HRD.email])
    if (!hrd) {
      await insertUser(query, 'ADMIN_HRD', SEED_HRD, await hashPassword(config.hrdPassword), reference)
      inserted.users++
    } else if (hrd.role !== 'ADMIN_HRD') {
      throw new SafeError(`${SEED_HRD.email} sudah ada dengan role lain; seed dibatalkan tanpa perubahan.`)
    }

    const employeeIds = new Map<string, string>()
    for (const employee of SEED_EMPLOYEES) {
      const [user] = await query('SELECT id FROM users WHERE email = ?', [employee.email])
      const [existing] = await query('SELECT id, user_id AS userId FROM employees WHERE nik = ?', [employee.nik])
      if (user && existing && String(existing.userId) === String(user.id)) {
        employeeIds.set(employee.nik, String(existing.id))
        continue
      }
      if (user || existing) {
        throw new SafeError(`${employee.nik} atau ${employee.email} sudah ada tetapi tidak cocok dengan seed; seed dibatalkan tanpa perubahan.`)
      }
      // Hanya akun uji yang mendapat password awal; akun lain mengikuti provisioning B0 (hash NULL).
      const passwordHash = employee === SEED_TEST_EMPLOYEE ? await hashPassword(config.employeePassword) : null
      await insertUser(query, 'EMPLOYEE', employee, passwordHash, reference)
      const [createdUser] = await query('SELECT id FROM users WHERE email = ?', [employee.email])
      await query(
        'INSERT INTO employees (user_id, nik, division_id, city, eligible_from, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?, ?)',
        [createdUser?.id, employee.nik, divisionIds.get(employee.divisionCode), from, reference, reference],
      )
      const [createdEmployee] = await query('SELECT id FROM employees WHERE nik = ?', [employee.nik])
      await query('INSERT INTO employee_active_periods (employee_id, active_from, active_to) VALUES (?, ?, NULL)', [createdEmployee?.id, from])
      employeeIds.set(employee.nik, String(createdEmployee?.id))
      inserted.users++
      inserted.employees++
      inserted.periods++
    }

    const ids = [...employeeIds.values()]
    const recorded = new Set((await query(
      `SELECT employee_id AS employeeId, attendance_date AS date FROM attendances
       WHERE attendance_date BETWEEN ? AND ? AND employee_id IN (${placeholders(ids)})`,
      [from, today, ...ids],
    )).map(row => `${String(row.employeeId)}|${String(row.date)}`))
    const isEligible = await loadEligibility(query, ids)

    for (const item of planAttendances(reference)) {
      const employeeId = employeeIds.get(item.employee.nik) ?? ''
      if (recorded.has(`${employeeId}|${item.date}`) || !isEligible(employeeId, item.date)) continue
      const photo = syntheticEvidencePng(item.employee.index)
      const storageKey = `attendance/${item.date.slice(0, 4)}/${item.date.slice(5, 7)}/${randomUUID()}.png`
      const file = join(STORAGE_ROOT, ...storageKey.split('/'))
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, photo, { flag: 'wx' })
      createdFiles.push(file)
      await query(
        `INSERT INTO attendances (employee_id, attendance_date, checked_in_at, status, late_minutes, latitude, longitude,
          accuracy_meters, location_captured_at, location_label, photo_storage_key, photo_mime, photo_size_bytes,
          idempotency_key, payload_sha256)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'image/png', ?, ?, ?)`,
        [
          employeeId, item.date, item.checkedInAt, item.status, item.lateMinutes, item.latitude, item.longitude,
          item.accuracyMeters, item.locationCapturedAt, item.locationLabel, storageKey, photo.length,
          item.idempotencyKey, payloadSha256(photo, item),
        ],
      )
      inserted.attendances++
    }

    await runner.commitTransaction()
    return { from, today, inserted }
  } catch (error) {
    if (runner.isTransactionActive) await runner.rollbackTransaction().catch(() => undefined)
    await Promise.all(createdFiles.map(file => rm(file, { force: true })))
    throw error
  } finally {
    await runner.release()
  }
}

async function report(dataSource: DataSource, result: SeedResult): Promise<void> {
  const count = async (sql: string, parameters: unknown[] = []): Promise<number> =>
    Number(((await dataSource.query(sql, parameters)) as Row[])[0]?.total ?? 0)
  const { inserted } = result
  const totals = {
    divisions: await count('SELECT COUNT(*) AS total FROM divisions'),
    hrd: await count("SELECT COUNT(*) AS total FROM users WHERE role = 'ADMIN_HRD'"),
    employees: await count('SELECT COUNT(*) AS total FROM employees'),
    openPeriods: await count('SELECT COUNT(*) AS total FROM employee_active_periods WHERE active_to IS NULL'),
    onTime: await count("SELECT COUNT(*) AS total FROM attendances WHERE status = 'HADIR'"),
    late: await count("SELECT COUNT(*) AS total FROM attendances WHERE status = 'TERLAMBAT'"),
    testEmployeeToday: await count(
      'SELECT COUNT(*) AS total FROM attendances a JOIN employees e ON e.id = a.employee_id WHERE e.nik = ? AND a.attendance_date = ?',
      [SEED_TEST_EMPLOYEE.nik, result.today],
    ),
  }
  console.log(`Tanggal acuan ${result.today} WIB; riwayat ${result.from} s.d. ${result.today}.`)
  console.log(`Ditambahkan: ${inserted.divisions} divisi, ${inserted.users} akun, ${inserted.employees} karyawan, ` +
    `${inserted.periods} periode aktif, ${inserted.attendances} absensi (dengan file bukti sintetis privat).`)
  console.log(`Total: ${totals.divisions} divisi · ${totals.hrd} Admin HRD · ${totals.employees} karyawan · ` +
    `${totals.openPeriods} periode terbuka · ${totals.onTime + totals.late} absensi (HADIR ${totals.onTime}, TERLAMBAT ${totals.late}).`)
  console.log(`${SEED_TEST_EMPLOYEE.name} (${SEED_TEST_EMPLOYEE.nik}) ${totals.testEmployeeToday ? 'sudah' : 'belum'} absen pada ${result.today}.`)
  console.log(`Akun uji: ${SEED_TEST_EMPLOYEE.email} (SEED_EMPLOYEE_PASSWORD) dan ${SEED_HRD.email} (SEED_HRD_PASSWORD). ` +
    'Karyawan lain belum memiliki akses awal.')
}

async function main(): Promise<void> {
  const config = loadSeedConfig()
  const targetProblems = configTargetProblems(config.db)
  if (targetProblems.length) throw new SafeError(`Target ditolak sebelum koneksi: ${targetProblems.join('; ')}.`)
  for (const [name, value] of [['SEED_EMPLOYEE_PASSWORD', config.employeePassword], ['SEED_HRD_PASSWORD', config.hrdPassword]] as const) {
    if (value.length < 8) console.warn(`Peringatan: ${name} kurang dari 8 karakter. Hanya layak untuk DB lokal.`)
  }

  const dataSource = await connectDatabase(config)
  try {
    const server = await readServerIdentity(dataSource)
    console.log(`Target: MySQL ${server.version} · @@port ${server.port} · DATABASE() ${server.database} · CURRENT_USER() ${server.currentUser}`)
    const problems = [...serverProblems(server, config.db.username), ...seedProblems(await readSchemaState(dataSource), MIGRATION_NAMES)]
    if (problems.length) throw new SafeError(`Seed dibatalkan, tidak ada perubahan: ${problems.join('; ')}.`)
    await report(dataSource, await seed(dataSource, config, new Date()))
  } finally {
    await dataSource.destroy()
  }
}

runEntrypoint('seed:dev', main)
