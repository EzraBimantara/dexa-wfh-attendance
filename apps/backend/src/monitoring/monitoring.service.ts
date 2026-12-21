import { Injectable } from '@nestjs/common'
import { DataSource } from 'typeorm'
import { classifyMonth, rows } from '../attendance/attendance-queries'
import {
  classifyDay, isEligible, parseHistoryQuery, parseMonth, queryHistory, recordDto,
  type ActivePeriod, type AttendanceDay, type RecordRow,
} from '../attendance/attendance-rules'
import { wibDate } from '../common/wib'
import { employeeNotFound, isId, type Page } from '../employees/employee-rules'
import type { DetailReply } from './contract'
import {
  assertDateInRange, attendanceNotFound, availableFrom, countDays, dashboardSummary, isDivisionId, parseAsOf,
  parseMonitoringQuery, parseSummaryQuery, recordKey, rosterRows, trendDates, unknownDivision,
  type DashboardSummary, type EmployeeAttendanceSummary, type MonitoringScope, type Roster, type RosterRow,
} from './monitoring-rules'

interface MemberRow {
  readonly id: string | number
  readonly nik: string
  readonly eligibleFrom: string
  readonly divisionId: string | number
  readonly divisionCode: string
  readonly divisionName: string
}
interface PeriodRow extends ActivePeriod { readonly employeeId: string | number }
interface DetailRow extends RecordRow, Omit<MemberRow, 'id'> {
  readonly latitude: string | number
  readonly longitude: string | number
  readonly accuracyMeters: string | number
  readonly capturedAt: Date
  readonly photoKey: string
  readonly photoMime: string
}

const MEMBER_COLUMNS = 'e.nik, e.eligible_from AS eligibleFrom, d.id AS divisionId, d.code AS divisionCode, d.name AS divisionName'
const RECORD_COLUMNS = `a.id, a.employee_id AS employeeId, a.attendance_date AS date, a.checked_in_at AS checkedInAt, a.status,
  a.late_minutes AS lateMinutes, a.location_label AS locationLabel`

function message(payload: unknown): Readonly<Record<string, unknown>> {
  return typeof payload === 'object' && payload !== null && !Array.isArray(payload) ? payload as Record<string, unknown> : {}
}

const division = (row: Omit<MemberRow, 'id'>) => ({ id: String(row.divisionId), code: row.divisionCode, name: row.divisionName })

/**
 * Query bisnis monitoring HRD di proses monitoring dengan akun dexa_monitor (SELECT pada divisions, employees,
 * employee_active_periods, attendances). Tanpa tulis, tanpa tabel users/sessions dan tanpa byte foto. Semua
 * klasifikasi memakai classifyDay B4 dengan `asOf` dari api, sehingga hasilnya sama dengan riwayat karyawan.
 */
@Injectable()
export class MonitoringService {
  constructor(private readonly dataSource: DataSource) {}

  async summary(payload: unknown): Promise<DashboardSummary> {
    const input = message(payload)
    const asOf = parseAsOf(input.asOf)
    const query = parseSummaryQuery({ date: input.date, divisionId: input.divisionId })
    const scope: MonitoringScope = { ...query, date: query.date ?? wibDate(asOf) }
    const from = await this.checkScope(scope, asOf)
    const roster = await this.roster(trendDates(scope.date, from)[0] ?? scope.date, scope.date, scope.divisionId)
    return dashboardSummary(roster, scope, asOf, from)
  }

  /** Roster penuh scope; nama, status, search, sort dan halaman diselesaikan api sesudah proyeksi identitas. */
  async list(payload: unknown): Promise<RosterRow[]> {
    const input = message(payload)
    const asOf = parseAsOf(input.asOf)
    const { date, divisionId } = parseMonitoringQuery({ date: input.date, divisionId: input.divisionId })
    const scope: MonitoringScope = { date, ...(divisionId !== undefined && { divisionId }) }
    await this.checkScope(scope, asOf)
    return rosterRows(await this.roster(date, date, divisionId), scope, asOf)
  }

  /** Record yang masih lolos classifyDay (RECORDED) pada tanggalnya; selain itu 404 ATTENDANCE_NOT_FOUND. */
  async detail(payload: unknown): Promise<DetailReply> {
    const input = message(payload)
    const asOf = parseAsOf(input.asOf)
    if (!isId(input.id)) throw attendanceNotFound()
    const [row] = await rows<DetailRow>(this.dataSource, `SELECT ${RECORD_COLUMNS}, a.latitude, a.longitude,
      a.accuracy_meters AS accuracyMeters, a.location_captured_at AS capturedAt, a.photo_storage_key AS photoKey,
      a.photo_mime AS photoMime, ${MEMBER_COLUMNS}
      FROM attendances a JOIN employees e ON e.id = a.employee_id JOIN divisions d ON d.id = e.division_id WHERE a.id = ?`, [input.id])
    if (!row) throw attendanceNotFound()
    const employeeId = String(row.employeeId)
    const periods = await rows<ActivePeriod>(this.dataSource, `SELECT active_from AS activeFrom, active_to AS activeTo
      FROM employee_active_periods WHERE employee_id = ? AND active_from <= ? AND (active_to IS NULL OR active_to > ?)`,
    [employeeId, row.date, row.date])
    const day = classifyDay({ date: row.date, now: asOf, eligible: isEligible(row.date, row.eligibleFrom, periods), record: recordDto(row) })
    if (day.kind !== 'RECORDED') throw attendanceNotFound()
    return {
      employee: { id: employeeId, nik: row.nik, division: division(row) },
      record: day.record,
      location: {
        latitude: Number(row.latitude), longitude: Number(row.longitude),
        accuracyMeters: Number(row.accuracyMeters), capturedAt: row.capturedAt.toISOString(),
      },
      photo: { key: row.photoKey, mime: row.photoMime },
    }
  }

  /** Riwayat S4 per employeeId stabil (bertahan saat NIK/divisi berubah, termasuk soft delete). */
  async employeeHistory(payload: unknown): Promise<Page<AttendanceDay>> {
    const input = message(payload)
    const asOf = parseAsOf(input.asOf)
    if (!isId(input.employeeId)) throw employeeNotFound()
    const filter = parseHistoryQuery(message(input.query))
    return queryHistory(await this.month(input.employeeId, filter.month, asOf), filter)
  }

  /** Ringkasan sebulan penuh (metrics.ts monthly); filter tabel tidak pernah mengubahnya. */
  async employeeSummary(payload: unknown): Promise<EmployeeAttendanceSummary> {
    const input = message(payload)
    const asOf = parseAsOf(input.asOf)
    if (!isId(input.employeeId)) throw employeeNotFound()
    const month = parseMonth(input.month)
    const { checkedIn, onTime, late, punctualityPct } = countDays(await this.month(input.employeeId, month, asOf))
    return { employeeId: input.employeeId, month, checkedIn, onTime, late, punctualityPct }
  }

  private async month(employeeId: string, month: string, asOf: Date): Promise<AttendanceDay[]> {
    const days = await classifyMonth(this.dataSource, employeeId, month, asOf)
    if (!days) throw employeeNotFound()
    return days
  }

  /** Divisi harus ada (422 INVALID_DIVISION) dan availableFrom ≤ date ≤ hari ini WIB (422 DATE_OUT_OF_RANGE). */
  private async checkScope(scope: MonitoringScope, asOf: Date): Promise<string> {
    if (scope.divisionId !== undefined) {
      const found = isDivisionId(scope.divisionId)
        && (await rows(this.dataSource, 'SELECT 1 FROM divisions WHERE id = ? LIMIT 1', [scope.divisionId])).length > 0
      if (!found) throw unknownDivision()
    }
    const [first] = await rows<{ first: string | null }>(this.dataSource, 'SELECT MIN(eligible_from) AS first FROM employees', [])
    const today = wibDate(asOf)
    const from = availableFrom(first?.first ?? null, today)
    assertDateInRange(scope.date, from, today)
    return from
  }

  /**
   * Tiga query terbatas untuk rentang [from, to]: karyawan yang sudah eligible (termasuk soft delete) + divisi,
   * interval aktif yang beririsan, dan record pada rentang itu. Tanpa query per karyawan atau per tanggal.
   */
  private async roster(from: string, to: string, divisionId: string | undefined): Promise<Roster> {
    const scoped = divisionId === undefined ? '' : ' AND e.division_id = ?'
    const extra = divisionId === undefined ? [] : [divisionId]
    const [members, periods, records] = await Promise.all([
      rows<MemberRow>(this.dataSource, `SELECT e.id, ${MEMBER_COLUMNS} FROM employees e JOIN divisions d ON d.id = e.division_id
        WHERE e.eligible_from <= ?${scoped} ORDER BY e.id`, [to, ...extra]),
      rows<PeriodRow>(this.dataSource, `SELECT p.employee_id AS employeeId, p.active_from AS activeFrom, p.active_to AS activeTo
        FROM employee_active_periods p JOIN employees e ON e.id = p.employee_id
        WHERE p.active_from <= ? AND (p.active_to IS NULL OR p.active_to > ?) AND e.eligible_from <= ?${scoped}`, [to, from, to, ...extra]),
      rows<RecordRow>(this.dataSource, `SELECT ${RECORD_COLUMNS} FROM attendances a JOIN employees e ON e.id = a.employee_id
        WHERE a.attendance_date BETWEEN ? AND ?${scoped}`, [from, to, ...extra]),
    ])
    const byEmployee = new Map<string, ActivePeriod[]>()
    for (const period of periods) {
      const id = String(period.employeeId)
      byEmployee.set(id, [...(byEmployee.get(id) ?? []), { activeFrom: period.activeFrom, activeTo: period.activeTo }])
    }
    return {
      members: members.map(row => ({
        id: String(row.id), nik: row.nik, division: division(row), eligibleFrom: row.eligibleFrom, periods: byEmployee.get(String(row.id)) ?? [],
      })),
      records: new Map(records.map(row => {
        const record = recordDto(row)
        return [recordKey(record.employeeId, record.date), record]
      })),
    }
  }
}
