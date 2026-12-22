import { Inject, Injectable } from '@nestjs/common'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DataSource, type EntityManager } from 'typeorm'
import { revokeUserSessions } from '../auth/auth.service'
import { unauthenticated } from '../common/errors'
import { addDays, wibDate } from '../common/wib'
import { API_CONFIG, STORAGE_ROOT, type ApiConfig } from '../config'
import {
  assertOfficeEmail, avatarNotFound, duplicateFields, employeeConflict, employeeDto, employeeNotFound, employeePage, initialPasswordHash,
  invalidDivision, isId, parseListQuery, type Division, type Employee, type EmployeeRow, type EmployeeValues, type NewEmployee, type Page,
} from './employee-rules'
import { avatarUrl, isAvatarKey, newAvatarKey, type AcceptedPhoto } from './photo'

interface Queryable {
  query(sql: string, parameters?: unknown[]): Promise<unknown>
}

/** Baris yang dikunci sebelum mutasi (ERD: SELECT … FOR UPDATE pada employees dan users). */
interface LockedRow {
  readonly userId: string | number
  readonly avatarKey: string | null
  readonly isActive: number | string
  readonly deletedAt: Date | null
}

interface InsertResult { readonly insertId: number | string }

export interface Avatar { readonly bytes: Buffer; readonly mime: string; readonly etag: string }
export interface EmployeeIdentity { readonly name: string; readonly avatarUrl: string | null }

const EMPLOYEE_SELECT = `SELECT e.id, e.nik, u.name, u.email, e.division_id AS divisionId, d.code AS divisionCode,
  d.name AS divisionName, u.is_active AS active, (e.avatar_storage_key IS NOT NULL) AS hasAvatar, e.city,
  e.eligible_from AS eligibleFrom, e.created_at AS createdAt, e.updated_at AS updatedAt, e.deleted_at AS deletedAt
  FROM employees e JOIN users u ON u.id = e.user_id JOIN divisions d ON d.id = e.division_id`

async function rows<T>(runner: Queryable, sql: string, parameters: unknown[]): Promise<T[]> {
  return (await runner.query(sql, parameters)) as T[]
}

function lock(manager: EntityManager, employeeId: string): Promise<LockedRow[]> {
  return rows<LockedRow>(manager, `SELECT e.user_id AS userId, e.avatar_storage_key AS avatarKey, e.deleted_at AS deletedAt,
    u.is_active AS isActive FROM employees e JOIN users u ON u.id = e.user_id WHERE e.id = ? FOR UPDATE`, [employeeId])
}

async function assertDivision(runner: Queryable, divisionId: string): Promise<void> {
  const found = /^\d{1,5}$/.test(divisionId) && (await rows(runner, 'SELECT id FROM divisions WHERE id = ?', [divisionId])).length > 0
  if (!found) throw invalidDivision()
}

/** Unik terhadap semua akun, termasuk soft delete dan HRD. Nilai milik karyawan yang diubah bukan konflik. */
async function assertUnique(runner: Queryable, values: EmployeeValues, self?: { employeeId: string; userId: string }): Promise<void> {
  const nik = values.nik !== undefined
    && (await rows(runner, 'SELECT 1 FROM employees WHERE nik = ? AND id <> ? LIMIT 1', [values.nik, self?.employeeId ?? 0])).length > 0
  const email = values.email !== undefined
    && (await rows(runner, 'SELECT 1 FROM users WHERE email = ? AND id <> ? LIMIT 1', [values.email, self?.userId ?? 0])).length > 0
  if (nik || email) throw employeeConflict(nik, email)
}

/** Interval aktif [from, to) hari WIB. Tutup di hari ini, atau besok bila hari ini sudah ada absensi. */
async function closePeriod(manager: EntityManager, employeeId: string, today: string): Promise<void> {
  const attended = await rows(manager, 'SELECT 1 FROM attendances WHERE employee_id = ? AND attendance_date = ? LIMIT 1', [employeeId, today])
  await manager.query('UPDATE employee_active_periods SET active_to = ? WHERE employee_id = ? AND active_to IS NULL',
    [attended.length ? addDays(today, 1) : today, employeeId])
}

/** Reaktivasi: lanjutkan interval terakhir yang berakhir hari ini atau sesudahnya, selain itu interval baru. */
async function openPeriod(manager: EntityManager, employeeId: string, today: string): Promise<void> {
  const [last] = await rows<{ id: string; activeTo: string | null }>(manager, `SELECT id, active_to AS activeTo
    FROM employee_active_periods WHERE employee_id = ? ORDER BY active_to IS NULL DESC, active_from DESC, id DESC LIMIT 1`, [employeeId])
  if (last?.activeTo === null) return
  if (last && last.activeTo >= today) await manager.query('UPDATE employee_active_periods SET active_to = NULL WHERE id = ?', [last.id])
  else await manager.query('INSERT INTO employee_active_periods (employee_id, active_from, active_to) VALUES (?, ?, NULL)', [employeeId, today])
}

/** Kolom tetap dari kode; nilai selalu lewat parameter binding. */
function assignments(values: Record<string, unknown>): { sql: string[]; parameters: unknown[] } {
  const entries = Object.entries(values).filter(([, value]) => value !== undefined)
  return { sql: entries.map(([column]) => `${column} = ?`), parameters: entries.map(([, value]) => value) }
}

// ---- Storage avatar privat: STORAGE_ROOT/avatars, di luar web root, tidak pernah dilayani sebagai folder statis ----

function avatarPath(key: string): string {
  return join(STORAGE_ROOT, ...key.split('/'))
}

/** Tulis tanpa menimpa (wx). Key dicatat setelah berhasil agar pembersihan tidak pernah menyentuh file lain. */
async function storeAvatar(photo: AcceptedPhoto, written: string[]): Promise<string> {
  const key = newAvatarKey(photo.mime)
  const path = avatarPath(key)
  await mkdir(dirname(path), { recursive: true })
  try {
    await writeFile(path, photo.bytes, { flag: 'wx' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') await rm(path, { force: true }).catch(() => undefined)
    throw error
  }
  written.push(key)
  return key
}

/** Hanya key avatar milik aplikasi yang dihapus. Kegagalan hapus tidak membatalkan hasil yang sudah commit. */
async function removeAvatar(key: string): Promise<void> {
  if (isAvatarKey(key)) await rm(avatarPath(key), { force: true }).catch(() => undefined)
}

/**
 * Master karyawan dan profil (B0 §5 #4–11, §8; ERD transaksi). Hak akses sudah diperiksa AuthGuard sebelum
 * body dibaca; method di sini menerima identitas dari sesi atau path, tidak pernah dari form.
 */
@Injectable()
export class EmployeesService {
  constructor(
    private readonly dataSource: DataSource,
    @Inject(API_CONFIG) private readonly config: Pick<ApiConfig, 'apiBaseUrl' | 'officeEmailDomain' | 'employeeInitialPassword'>,
  ) {}

  async divisions(): Promise<Division[]> {
    const divisions = await rows<{ id: number | string; code: string; name: string }>(this.dataSource, 'SELECT id, code, name FROM divisions ORDER BY id', [])
    return divisions.map(row => ({ id: String(row.id), code: row.code, name: row.name }))
  }

  /** Scope dan filter di SQL; search, sort dan pagination atas seluruh hasil (employeePage). */
  async list(query: Readonly<Record<string, unknown>> | undefined): Promise<Page<Employee>> {
    const filter = parseListQuery(query)
    if (filter.divisionId !== undefined) await assertDivision(this.dataSource, filter.divisionId)
    const where = assignments({ 'e.division_id': filter.divisionId, 'u.is_active': filter.active })
    const scope = await rows<EmployeeRow>(this.dataSource,
      `${EMPLOYEE_SELECT} WHERE ${['e.deleted_at IS NULL', ...where.sql].join(' AND ')}`, where.parameters)
    return employeePage(scope.map(row => employeeDto(row, this.config.apiBaseUrl)), filter)
  }

  /**
   * Proyeksi identitas minimal untuk monitoring HRD: nama dan avatarUrl per ID tepercaya dari proses monitoring
   * (bukan dari client). Satu query untuk seluruh ID, termasuk soft delete; email dan kolom lain tidak dibaca.
   */
  async identities(ids: readonly string[]): Promise<Map<string, EmployeeIdentity>> {
    const unique = [...new Set(ids)].filter(isId)
    if (!unique.length) return new Map()
    const found = await rows<{ id: string | number; name: string; hasAvatar: number | string; updatedAt: Date }>(this.dataSource,
      `SELECT e.id, u.name, (e.avatar_storage_key IS NOT NULL) AS hasAvatar, e.updated_at AS updatedAt
       FROM employees e JOIN users u ON u.id = e.user_id WHERE e.id IN (${unique.map(() => '?').join(', ')})`, unique)
    return new Map(found.map(row => {
      const id = String(row.id)
      return [id, { name: row.name, avatarUrl: avatarUrl(this.config.apiBaseUrl, id, Number(row.hasAvatar) === 1, row.updatedAt) }]
    }))
  }

  /** Termasuk karyawan soft delete (riwayat tetap dapat dibaca HRD). */
  async detail(id: string): Promise<Employee> {
    const employee = isId(id) ? await this.find(this.dataSource, id) : null
    if (!employee) throw employeeNotFound()
    return employee
  }

  async self(employeeId: string): Promise<Employee> {
    const employee = await this.find(this.dataSource, employeeId)
    if (!employee || !employee.active || employee.deletedAt !== null) throw unauthenticated()
    return employee
  }

  /**
   * ERD Create: users (EMPLOYEE, password_hash dari password awal konfigurasi atau NULL) + employees (eligible_from
   * hari ini) + interval bila aktif. Hash scrypt dihitung sebelum transaksi dibuka agar kunci baris tidak menunggu.
   */
  async create(values: NewEmployee, photo: AcceptedPhoto | null): Promise<Employee> {
    assertOfficeEmail(values.email, this.config.officeEmailDomain)
    const passwordHash = await initialPasswordHash(this.config.employeeInitialPassword)
    const now = new Date()
    const today = wibDate(now)
    return this.commit(async (manager, written) => {
      await assertDivision(manager, values.divisionId)
      await assertUnique(manager, values)
      const avatarKey = photo ? await storeAvatar(photo, written) : null
      const user = await manager.query(`INSERT INTO users (role, email, name, password_hash, is_active, created_at, updated_at)
        VALUES ('EMPLOYEE', ?, ?, ?, ?, ?, ?)`, [values.email, values.name, passwordHash, values.active, now, now]) as InsertResult
      const employee = await manager.query(`INSERT INTO employees (user_id, nik, division_id, city, eligible_from,
        avatar_storage_key, avatar_mime, avatar_size_bytes, deleted_at, created_at, updated_at)
        VALUES (?, ?, ?, NULL, ?, ?, ?, ?, NULL, ?, ?)`,
      [String(user.insertId), values.nik, values.divisionId, today, avatarKey, photo?.mime ?? null, photo?.bytes.length ?? null, now, now]) as InsertResult
      const id = String(employee.insertId)
      if (values.active) {
        await manager.query('INSERT INTO employee_active_periods (employee_id, active_from, active_to) VALUES (?, ?, NULL)', [id, today])
      }
      return { id, replacedKey: null }
    })
  }

  /**
   * ERD Update: kunci baris, ubah kolom yang dikirim saja, naikkan updated_at. Foto lama tetap bila tidak ada
   * foto baru. Perubahan status membuka/menutup interval; deaktivasi mencabut sesi di transaksi yang sama.
   */
  update(id: string, values: EmployeeValues, photo: AcceptedPhoto | null): Promise<Employee> {
    if (!isId(id)) return Promise.reject(employeeNotFound())
    const now = new Date()
    return this.commit(async (manager, written) => {
      const [current] = await lock(manager, id)
      if (!current || current.deletedAt !== null) throw employeeNotFound()
      const userId = String(current.userId)
      assertOfficeEmail(values.email, this.config.officeEmailDomain)
      if (values.divisionId !== undefined) await assertDivision(manager, values.divisionId)
      await assertUnique(manager, values, { employeeId: id, userId })
      const avatarKey = photo ? await storeAvatar(photo, written) : undefined
      const user = assignments({ name: values.name, email: values.email, is_active: values.active })
      if (user.sql.length) await manager.query(`UPDATE users SET ${[...user.sql, 'updated_at = ?'].join(', ')} WHERE id = ?`, [...user.parameters, now, userId])
      const employee = assignments({
        nik: values.nik, division_id: values.divisionId,
        avatar_storage_key: avatarKey, avatar_mime: photo?.mime, avatar_size_bytes: photo?.bytes.length,
      })
      await manager.query(`UPDATE employees SET ${[...employee.sql, 'updated_at = ?'].join(', ')} WHERE id = ?`, [...employee.parameters, now, id])
      if (values.active !== undefined && values.active !== (Number(current.isActive) === 1)) {
        if (values.active) {
          await openPeriod(manager, id, wibDate(now))
        } else {
          await closePeriod(manager, id, wibDate(now))
          await revokeUserSessions(manager, userId, now)
        }
      }
      return { id, replacedKey: avatarKey ? current.avatarKey : null }
    })
  }

  /** ERD Soft delete: langkah deaktivasi + deleted_at, lewat UPDATE. Absensi, foto bukti dan avatar tetap. */
  async softDelete(id: string): Promise<void> {
    if (!isId(id)) throw employeeNotFound()
    const now = new Date()
    await this.dataSource.transaction(async manager => {
      const [current] = await lock(manager, id)
      if (!current || current.deletedAt !== null) throw employeeNotFound()
      const userId = String(current.userId)
      await manager.query('UPDATE users SET is_active = FALSE, updated_at = ? WHERE id = ?', [now, userId])
      await manager.query('UPDATE employees SET deleted_at = ?, updated_at = ? WHERE id = ?', [now, now, id])
      await closePeriod(manager, id, wibDate(now))
      await revokeUserSessions(manager, userId, now)
    })
  }

  /** Foto milik sendiri: employeeId dari sesi, satu jalur validasi dan storage yang sama dengan HRD. */
  updateOwnPhoto(employeeId: string, photo: AcceptedPhoto): Promise<Employee> {
    const now = new Date()
    return this.commit(async (manager, written) => {
      const [current] = await lock(manager, employeeId)
      if (!current || current.deletedAt !== null || Number(current.isActive) !== 1) throw unauthenticated()
      const avatarKey = await storeAvatar(photo, written)
      await manager.query('UPDATE employees SET avatar_storage_key = ?, avatar_mime = ?, avatar_size_bytes = ?, updated_at = ? WHERE id = ?',
        [avatarKey, photo.mime, photo.bytes.length, now, employeeId])
      return { id: employeeId, replacedKey: current.avatarKey }
    })
  }

  /** Byte avatar untuk route GET /employees/:id/avatar. ETag dari key (file per key tidak pernah berubah). */
  async avatar(id: string): Promise<Avatar> {
    const [row] = isId(id)
      ? await rows<{ avatarKey: string | null; avatarMime: string | null }>(this.dataSource,
        'SELECT avatar_storage_key AS avatarKey, avatar_mime AS avatarMime FROM employees WHERE id = ?', [id])
      : []
    if (!row || !isAvatarKey(row.avatarKey) || !row.avatarMime) throw avatarNotFound()
    let bytes: Buffer
    try {
      bytes = await readFile(avatarPath(row.avatarKey))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw avatarNotFound()
      throw error
    }
    return { bytes, mime: row.avatarMime, etag: `"${createHash('sha256').update(row.avatarKey).digest('base64url')}"` }
  }

  private async find(runner: Queryable, id: string): Promise<Employee | null> {
    const [row] = await rows<EmployeeRow>(runner, `${EMPLOYEE_SELECT} WHERE e.id = ?`, [id])
    return row ? employeeDto(row, this.config.apiBaseUrl) : null
  }

  /**
   * Satu transaksi pada satu manager. File avatar baru ditulis di dalam transaksi setelah semua pemeriksaan lolos
   * dan dihapus bila transaksi gagal; avatar lama dihapus setelah commit. Duplicate key NIK/email → 409.
   */
  private async commit(
    work: (manager: EntityManager, written: string[]) => Promise<{ id: string; replacedKey: string | null }>,
  ): Promise<Employee> {
    const written: string[] = []
    let result: { employee: Employee | null; replacedKey: string | null }
    try {
      result = await this.dataSource.transaction(async manager => {
        const { id, replacedKey } = await work(manager, written)
        return { employee: await this.find(manager, id), replacedKey }
      })
    } catch (error) {
      await Promise.all(written.map(removeAvatar))
      const duplicate = duplicateFields(error)
      throw duplicate ? employeeConflict(duplicate.nik, duplicate.email) : error
    }
    if (result.replacedKey) await removeAvatar(result.replacedKey)
    if (!result.employee) throw employeeNotFound()
    return result.employee
  }
}
