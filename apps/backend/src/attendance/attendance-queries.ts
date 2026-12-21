import { wibDate } from '../common/wib'
import {
  classifyDay, isEligible, monthDates, recordDto, type ActivePeriod, type AttendanceDay, type AttendanceRecord, type RecordRow,
} from './attendance-rules'

/**
 * Baca absensi bersama untuk proses api (EMPLOYEE, akun dexa_api) dan monitoring (HRD, akun SELECT-only
 * dexa_monitor). Hanya SELECT pada employees, employee_active_periods dan attendances; tanpa koneksi sendiri.
 */
export interface Queryable {
  query(sql: string, parameters?: unknown[]): Promise<unknown>
}

/** Kolom attendances yang boleh keluar sebagai AttendanceRecord (B0 §6). Koordinat, foto, key dan hash tidak ikut. */
export const RECORD_COLUMNS = `id, employee_id AS employeeId, attendance_date AS date, checked_in_at AS checkedInAt, status,
  late_minutes AS lateMinutes, location_label AS locationLabel`

export async function rows<T>(runner: Queryable, sql: string, parameters: unknown[]): Promise<T[]> {
  return (await runner.query(sql, parameters)) as T[]
}

/**
 * Hari kerja eligible satu bulan satu karyawan (termasuk soft delete): satu query employees, satu query interval
 * yang beririsan dan satu query record dalam rentang [max(awal bulan, eligibleFrom), min(akhir bulan, hari ini)].
 * Tanpa query per tanggal. Karyawan tidak dikenal → null; pemanggil memilih 401 (diri sendiri) atau 404 (HRD).
 */
export async function classifyMonth(runner: Queryable, employeeId: string, month: string, now: Date): Promise<AttendanceDay[] | null> {
  const dates = monthDates(month)
  const today = wibDate(now)
  const [employee] = await rows<{ eligibleFrom: string }>(runner, 'SELECT eligible_from AS eligibleFrom FROM employees WHERE id = ?', [employeeId])
  if (!employee) return null
  const first = dates[0] as string
  const last = dates[dates.length - 1] as string
  const from = first > employee.eligibleFrom ? first : employee.eligibleFrom
  const to = last < today ? last : today
  let periods: ActivePeriod[] = []
  const records = new Map<string, AttendanceRecord>()
  if (from <= to) {
    periods = await rows<ActivePeriod>(runner, `SELECT active_from AS activeFrom, active_to AS activeTo FROM employee_active_periods
      WHERE employee_id = ? AND active_from <= ? AND (active_to IS NULL OR active_to > ?)`, [employeeId, to, from])
    const found = await rows<RecordRow>(runner,
      `SELECT ${RECORD_COLUMNS} FROM attendances WHERE employee_id = ? AND attendance_date BETWEEN ? AND ?`, [employeeId, from, to])
    for (const row of found) records.set(row.date, recordDto(row))
  }
  return dates.map(date => classifyDay({
    date, now, eligible: isEligible(date, employee.eligibleFrom, periods), record: records.get(date) ?? null,
  }))
}
