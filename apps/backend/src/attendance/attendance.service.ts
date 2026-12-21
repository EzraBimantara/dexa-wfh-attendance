import { Inject, Injectable } from '@nestjs/common'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DataSource, type EntityManager } from 'typeorm'
import { forbidden, unauthenticated } from '../common/errors'
import { wibDate } from '../common/wib'
import { isId, type Page } from '../employees/employee-rules'
import {
  alreadyCheckedIn, attendanceState, checkInStatus, classifyDay, idempotencyKeyReused, isEligible, monthDates, notEligible,
  parseHistoryQuery, parseMonth, queryHistory, receiptNotFound, recordDto,
  type ActivePeriod, type AttendanceDay, type AttendanceRecord, type AttendanceState, type RecordRow,
} from './attendance-rules'
import { duplicateAttendance, isEvidenceKey, newEvidenceKey, type CheckInInput } from './check-in'

/**
 * Jam dan root storage absensi. Production memakai jam server dan STORAGE_ROOT (AppModule); hanya test yang
 * mengganti keduanya. Tidak ada env, header atau endpoint untuk mengubah waktu.
 */
export interface AttendanceRuntime {
  now(): Date
  readonly storageRoot: string
}
export const ATTENDANCE_RUNTIME = Symbol('ATTENDANCE_RUNTIME')

/** Identitas dari sesi B2 yang sudah lolos AuthGuard. */
export interface SessionIdentity { readonly employeeId: string; readonly userId: string; readonly tokenHash: string }

export interface CheckInResult { readonly record: AttendanceRecord; readonly replayed: boolean }

interface Queryable {
  query(sql: string, parameters?: unknown[]): Promise<unknown>
}

interface InsertResult { readonly insertId: number | string }

const RECORD_COLUMNS = `id, employee_id AS employeeId, attendance_date AS date, checked_in_at AS checkedInAt, status,
  late_minutes AS lateMinutes, location_label AS locationLabel`

async function rows<T>(runner: Queryable, sql: string, parameters: unknown[]): Promise<T[]> {
  return (await runner.query(sql, parameters)) as T[]
}

/**
 * Statement pertama transaksi submit: kunci baris employees + users dengan bentuk query yang sama dengan lock B3,
 * sehingga submit karyawan yang sama, deaktivasi dan soft delete berjalan berurutan. Snapshot baca transaksi baru
 * dibuat sesudah lock (REPEATABLE READ InnoDB), jadi record pemenang yang sudah commit terlihat. Lalu sesi, akun
 * aktif dan kepemilikan diperiksa ulang: request yang menunggu upload tidak boleh menulis bila sesi sudah dicabut.
 */
async function lockAccount(manager: EntityManager, identity: SessionIdentity): Promise<{ readonly eligibleFrom: string }> {
  const [account] = await rows<{ userId: string | number; eligibleFrom: string; deletedAt: Date | null; isActive: number | string }>(manager,
    `SELECT e.user_id AS userId, e.eligible_from AS eligibleFrom, e.deleted_at AS deletedAt, u.is_active AS isActive
     FROM employees e JOIN users u ON u.id = e.user_id WHERE e.id = ? FOR UPDATE`, [identity.employeeId])
  const [session] = await rows<{ expiresAt: Date; revokedAt: Date | null }>(manager,
    'SELECT expires_at AS expiresAt, revoked_at AS revokedAt FROM sessions WHERE token_hash = ? AND user_id = ?',
    [identity.tokenHash, identity.userId])
  // Masa sesi memakai jam server nyata, sama dengan AuthGuard.
  const valid = account !== undefined && String(account.userId) === identity.userId && account.deletedAt === null
    && Number(account.isActive) === 1 && session !== undefined && session.revokedAt === null && session.expiresAt.getTime() > Date.now()
  if (!valid) throw unauthenticated()
  return { eligibleFrom: account.eligibleFrom }
}

/** Langkah 3 B0 §7: key milik karyawan ini. Fingerprint sama → record asli; beda → 409 IDEMPOTENCY_KEY_REUSED. */
async function replayOf(manager: EntityManager, employeeId: string, input: CheckInInput): Promise<AttendanceRecord | null> {
  const [previous] = await rows<RecordRow & { payloadSha256: string }>(manager,
    `SELECT ${RECORD_COLUMNS}, payload_sha256 AS payloadSha256 FROM attendances WHERE employee_id = ? AND idempotency_key = ?`,
    [employeeId, input.idempotencyKey])
  if (!previous) return null
  if (previous.payloadSha256 !== input.fingerprint) throw idempotencyKeyReused()
  return recordDto(previous)
}

async function eligibleOn(manager: EntityManager, employeeId: string, eligibleFrom: string, date: string): Promise<boolean> {
  const periods = await rows<ActivePeriod>(manager, `SELECT active_from AS activeFrom, active_to AS activeTo FROM employee_active_periods
    WHERE employee_id = ? AND active_from <= ? AND (active_to IS NULL OR active_to > ?)`, [employeeId, date, date])
  return isEligible(date, eligibleFrom, periods)
}

/**
 * Absensi karyawan (B0 §5 #12–16, §7). Hak akses (sesi, role EMPLOYEE, Origin dan CSRF) sudah diperiksa AuthGuard
 * sebelum body dibaca; identitas selalu dari sesi. Respons hanya metadata AttendanceRecord: koordinat, foto, path,
 * storage key dan fingerprint tidak pernah dibaca untuk respons atau ditulis ke log.
 */
@Injectable()
export class AttendanceService {
  constructor(
    private readonly dataSource: DataSource,
    @Inject(ATTENDANCE_RUNTIME) private readonly runtime: AttendanceRuntime,
  ) {}

  /** Satu snapshot waktu server untuk satu hasil baca. */
  async state(employeeId: string): Promise<AttendanceState> {
    const now = this.runtime.now()
    const [row] = await rows<RecordRow>(this.dataSource,
      `SELECT ${RECORD_COLUMNS} FROM attendances WHERE employee_id = ? AND attendance_date = ?`, [employeeId, wibDate(now)])
    return attendanceState(now, row ? recordDto(row) : null)
  }

  async calendar(employeeId: string, month: unknown): Promise<AttendanceDay[]> {
    return this.classifyMonth(employeeId, parseMonth(month), this.runtime.now())
  }

  /** Rekap kalender tidak memakai hasil ini; filter, search, sort dan halaman hanya memengaruhi tabel. */
  async history(employeeId: string, query: Readonly<Record<string, unknown>> | undefined): Promise<Page<AttendanceDay>> {
    const filter = parseHistoryQuery(query)
    return queryHistory(await this.classifyMonth(employeeId, filter.month, this.runtime.now()), filter)
  }

  /** Metadata satu record. ID non-kanonik atau tidak ada → 404 RECEIPT_NOT_FOUND; milik orang lain → 403 (B0 §5 #16). */
  async receipt(employeeId: string, id: string): Promise<AttendanceRecord> {
    const [row] = isId(id) ? await rows<RecordRow>(this.dataSource, `SELECT ${RECORD_COLUMNS} FROM attendances WHERE id = ?`, [id]) : []
    if (!row) throw receiptNotFound()
    if (String(row.employeeId) !== employeeId) throw forbidden()
    return recordDto(row)
  }

  /**
   * Submit B0 §7 dalam satu transaksi pendek: lock + sesi → replay → tulis foto → `now` → eligible, sudah absen,
   * jendela → satu INSERT. UNIQUE (employee, tanggal) dan (employee, key) tetap menjadi pengaman akhir.
   */
  async submit(identity: SessionIdentity, input: CheckInInput): Promise<CheckInResult> {
    const attempt = { written: [] as string[], inserted: null as string | null }
    try {
      return await this.dataSource.transaction(async manager => {
        const account = await lockAccount(manager, identity)
        const replay = await replayOf(manager, identity.employeeId, input)
        if (replay) return { record: replay, replayed: true }
        const photoKey = await this.storeEvidence(input, attempt.written)
        // Waktu resmi diambil sesudah validasi, lock dan penulisan file: tanggal, status dan menit dari `now` yang sama.
        const now = this.runtime.now()
        const date = wibDate(now)
        if (!(await eligibleOn(manager, identity.employeeId, account.eligibleFrom, date))) throw notEligible()
        const existing = await rows(manager, 'SELECT 1 FROM attendances WHERE employee_id = ? AND attendance_date = ? LIMIT 1', [identity.employeeId, date])
        if (existing.length) throw alreadyCheckedIn()
        const decision = checkInStatus(now)
        const inserted = await manager.query(`INSERT INTO attendances (employee_id, attendance_date, checked_in_at, status, late_minutes,
          latitude, longitude, accuracy_meters, location_captured_at, location_label, photo_storage_key, photo_mime, photo_size_bytes,
          idempotency_key, payload_sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
          identity.employeeId, date, now, decision.status, decision.lateMinutes,
          input.latitude, input.longitude, input.accuracyMeters, input.capturedAt, input.locationLabel,
          photoKey, input.mime, input.photo.length, input.idempotencyKey, input.fingerprint,
        ]) as InsertResult
        attempt.inserted = photoKey
        const [row] = await rows<RecordRow>(manager, `SELECT ${RECORD_COLUMNS} FROM attendances WHERE id = ?`, [String(inserted.insertId)])
        if (!row) throw new Error('record baru tidak terbaca')
        return { record: recordDto(row), replayed: false }
      })
    } catch (error) {
      if (attempt.inserted) {
        // INSERT sudah berhasil, jadi kegagalan sesudahnya (termasuk COMMIT) belum pasti. Periksa DB dulu: bukti
        // yang sudah dirujuk tidak boleh dihapus. Bila pemeriksaan gagal, file dibiarkan (tanpa rujukan, aman dibersihkan).
        const committed = await this.byPhotoKey(attempt.inserted).then(record => record, () => undefined)
        if (committed) return { record: committed, replayed: false }
        if (committed === undefined) throw error
      }
      await Promise.all(attempt.written.map(key => this.removeEvidence(key)))
      if (duplicateAttendance(error)) return this.afterDuplicate(identity, input)
      throw error
    }
  }

  /** Duplicate key B0 §7 langkah 7: baca ulang key di bawah lock yang sama. Tidak ditemukan → 409 ALREADY_CHECKED_IN. */
  private afterDuplicate(identity: SessionIdentity, input: CheckInInput): Promise<CheckInResult> {
    return this.dataSource.transaction(async manager => {
      await lockAccount(manager, identity)
      const replay = await replayOf(manager, identity.employeeId, input)
      if (!replay) throw alreadyCheckedIn()
      return { record: replay, replayed: true }
    })
  }

  private async byPhotoKey(key: string): Promise<AttendanceRecord | null> {
    const [row] = await rows<RecordRow>(this.dataSource, `SELECT ${RECORD_COLUMNS} FROM attendances WHERE photo_storage_key = ?`, [key])
    return row ? recordDto(row) : null
  }

  /**
   * Hari kerja eligible satu bulan: satu query employees, satu query interval yang beririsan dan satu query
   * record dalam rentang [max(awal bulan, eligibleFrom), min(akhir bulan, hari ini)]. Tanpa query per tanggal.
   */
  private async classifyMonth(employeeId: string, month: string, now: Date): Promise<AttendanceDay[]> {
    const dates = monthDates(month)
    const today = wibDate(now)
    const [employee] = await rows<{ eligibleFrom: string }>(this.dataSource, 'SELECT eligible_from AS eligibleFrom FROM employees WHERE id = ?', [employeeId])
    if (!employee) throw unauthenticated()
    const first = dates[0] as string
    const last = dates[dates.length - 1] as string
    const from = first > employee.eligibleFrom ? first : employee.eligibleFrom
    const to = last < today ? last : today
    let periods: ActivePeriod[] = []
    const records = new Map<string, AttendanceRecord>()
    if (from <= to) {
      periods = await rows<ActivePeriod>(this.dataSource, `SELECT active_from AS activeFrom, active_to AS activeTo FROM employee_active_periods
        WHERE employee_id = ? AND active_from <= ? AND (active_to IS NULL OR active_to > ?)`, [employeeId, to, from])
      const found = await rows<RecordRow>(this.dataSource,
        `SELECT ${RECORD_COLUMNS} FROM attendances WHERE employee_id = ? AND attendance_date BETWEEN ? AND ?`, [employeeId, from, to])
      for (const row of found) records.set(row.date, recordDto(row))
    }
    return dates.map(date => classifyDay({
      date, now, eligible: isEligible(date, employee.eligibleFrom, periods), record: records.get(date) ?? null,
    }))
  }

  // ---- Storage bukti privat: <root>/attendance/YYYY/MM, di luar web root, tidak pernah dilayani ke karyawan ----

  private evidencePath(key: string): string {
    return join(this.runtime.storageRoot, ...key.split('/'))
  }

  /** Tulis tanpa menimpa (wx). Key dicatat sesudah berhasil, sehingga pembersihan hanya menyentuh file percobaan ini. */
  private async storeEvidence(input: CheckInInput, written: string[]): Promise<string> {
    const key = newEvidenceKey(input.mime, this.runtime.now())
    const path = this.evidencePath(key)
    await mkdir(dirname(path), { recursive: true })
    try {
      await writeFile(path, input.photo, { flag: 'wx' })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') await rm(path, { force: true }).catch(() => undefined)
      throw error
    }
    written.push(key)
    return key
  }

  private async removeEvidence(key: string): Promise<void> {
    if (isEvidenceKey(key)) await rm(this.evidencePath(key), { force: true }).catch(() => undefined)
  }
}
