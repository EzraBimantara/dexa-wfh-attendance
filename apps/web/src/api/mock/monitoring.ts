import type { ApiClient } from '../client'
import type {
  DashboardSummary, Instant, LocalDate, MonitoringFilter, MonitoringRow, TrendPoint
} from '../../types'
import { paginate, queryHistory } from '../../lib/attendance/history'
import { dayStatus } from '../../lib/attendance/labels'
import { attendanceMetrics } from '../../lib/attendance/metrics'
import { attendanceRules } from '../../lib/attendance/rules'
import { addDays, instantMs, isWorkday, wibParts } from '../../lib/date-time/wib'
import { monitoringFilterSchema, monitoringScopeSchema } from '../attendance-schema'
import { ApiError } from '../errors'
import { classifyMonth, clone, contextGuard, parseHistoryFilter, parseMonth, recordOf } from './attendance'
import type { MockRuntime, Snapshot } from './attendance'
import { isEligible } from './store'

// HRD monitoring (S3B), read-only. Every row is one rules.ts classification of an employee on
// the selected WIB date; metrics.ts counts the whole scope before any filter or pagination.
// The evidence Blob and raw GPS come only from the in-memory store, never from localStorage.

const TREND_DAYS = 7
type Sort = NonNullable<MonitoringFilter['sort']>
const DEFAULT_SORT: Sort = { field: 'checkedInAt', direction: 'desc' }

function invalid(issues: readonly { path: readonly PropertyKey[]; message: string }[], message: string): ApiError {
  const fields: Record<string, string[]> = {}
  for (const issue of issues) (fields[issue.path.map(String).join('.') || 'filter'] ??= []).push(issue.message)
  return new ApiError(422, fields.date ? 'INVALID_DATE' : 'VALIDATION_ERROR', message, fields)
}

// Available range: the first seeded date up to the server's current WIB date.
function checkScope(snap: Snapshot, date: LocalDate, divisionId: string | undefined, now: Instant): void {
  if (divisionId && !snap.dataset.divisions.some(division => division.id === divisionId)) {
    throw new ApiError(422, 'INVALID_DIVISION', 'Divisi tidak ditemukan.', { divisionId: ['Divisi tidak ditemukan.'] })
  }
  if (date < snap.dataset.seedFrom || date > wibParts(now).date) {
    throw new ApiError(422, 'DATE_OUT_OF_RANGE', 'Tanggal di luar rentang data monitoring.', { date: ['Tanggal di luar rentang data monitoring.'] })
  }
}

export function createMockMonitoring(runtime: MockRuntime): {
  divisions: ApiClient['employees']['divisions']
  monitoring: ApiClient['monitoring']
} {
  const { snapshot, assertCurrent } = contextGuard(runtime)

  function employeeOf(snap: Snapshot, employeeId: string): MonitoringRow['employee'] | null {
    const employee = snap.dataset.employees.find(row => row.id === employeeId)
    if (!employee) return null
    // Identity only: the in-memory profile photo of this tab may replace the null avatar.
    const avatar = runtime.store.profilePhotos.get(snap.scenario)?.get(employee.id)
    return { id: employee.id, nik: employee.nik, name: employee.name, division: clone(employee.division), avatarUrl: avatar ?? employee.avatarUrl }
  }

  // The eligible roster of one date: RECORDED, UNRECORDED and CLOSED_TODAY rows. Holidays,
  // future dates and days outside an active interval have no denominator and no row.
  function roster(snap: Snapshot, date: LocalDate, now: Instant, divisionId?: string): MonitoringRow[] {
    const rows: MonitoringRow[] = []
    for (const employee of snap.dataset.employees) {
      if (divisionId && employee.division.id !== divisionId) continue
      const day = attendanceRules.classifyDay({
        date, serverNow: now,
        eligible: isEligible(snap.dataset, employee.id, date),
        record: recordOf(snap.dataset, employee.id, date),
      })
      if (day.kind !== 'RECORDED' && day.kind !== 'UNRECORDED' && day.kind !== 'CLOSED_TODAY') continue
      const identity = employeeOf(snap, employee.id)
      if (identity) rows.push({ employee: identity, day: clone(day) })
    }
    return rows
  }

  // Up to seven working days ending at the selected date, oldest first, inside the data range.
  function trend(snap: Snapshot, date: LocalDate, now: Instant, divisionId?: string): TrendPoint[] {
    const points: TrendPoint[] = []
    for (let day = date; points.length < TREND_DAYS && day >= snap.dataset.seedFrom; day = addDays(day, -1)) {
      if (!isWorkday(day)) continue
      const scope = { date: day, ...(divisionId ? { divisionId } : {}) }
      const counted = attendanceMetrics.dashboard({ scope, asOf: now, rows: roster(snap, day, now, divisionId), trend: [] })
      points.unshift({ date: day, onTime: counted.onTime, late: counted.late })
    }
    return points
  }

  function compare(sort: Sort) {
    const direction = sort.direction === 'asc' ? 1 : -1
    const time = (row: MonitoringRow) => (row.day.kind === 'RECORDED' ? instantMs(row.day.record.checkedInAt) : null)
    return (a: MonitoringRow, b: MonitoringRow): number => {
      if (sort.field === 'checkedInAt') {
        const left = time(a), right = time(b)
        // Rows without a time stay last in both directions.
        if (left === null || right === null) { if (left !== right) return left === null ? 1 : -1 }
        else if (left !== right) return (left - right) * direction
      } else {
        const order = a.employee[sort.field].localeCompare(b.employee[sort.field], 'id-ID', { sensitivity: 'base' })
        if (order) return order * direction
      }
      return a.employee.nik.localeCompare(b.employee.nik) || a.employee.id.localeCompare(b.employee.id)
    }
  }

  // A record HRD may open: it exists and rules.ts still accepts it for its date.
  function recordedRow(snap: Snapshot, id: unknown) {
    const record = typeof id === 'string' ? snap.dataset.records.find(row => row.id === id) : undefined
    const employee = record && employeeOf(snap, record.employeeId)
    if (!record || !employee) throw new ApiError(404, 'ATTENDANCE_NOT_FOUND', 'Data absensi tidak ditemukan.')
    const day = attendanceRules.classifyDay({
      date: record.date, serverNow: runtime.now(), eligible: isEligible(snap.dataset, record.employeeId, record.date), record,
    })
    if (day.kind !== 'RECORDED') throw new ApiError(404, 'ATTENDANCE_NOT_FOUND', 'Data absensi tidak ditemukan.')
    return { employee, record: day.record }
  }

  // Detail Karyawan (S4) reads by the stable employeeId, so a new NIK keeps the history. A
  // soft-deleted employee keeps it too; only an unknown id is 404.
  function employeeId(snap: Snapshot, id: unknown): string {
    const employee = typeof id === 'string' ? snap.dataset.employees.find(row => row.id === id) : undefined
    if (!employee) throw new ApiError(404, 'EMPLOYEE_NOT_FOUND', 'Karyawan tidak ditemukan.')
    return employee.id
  }

  return {
    divisions: opt => {
      const snap = snapshot()
      return runtime.transport.request(user => {
        assertCurrent(snap, user)
        return clone(snap.dataset.divisions)
      }, { role: 'ADMIN_HRD', opt })
    },

    monitoring: {
      // Without a date the server answers for its own WIB today and echoes the date it used.
      summary: (scope, opt) => {
        const snap = snapshot()
        return runtime.transport.request((user): DashboardSummary => {
          assertCurrent(snap, user)
          const parsed = monitoringScopeSchema.safeParse(scope ?? {})
          if (!parsed.success) throw invalid(parsed.error.issues, 'Tanggal atau divisi tidak valid.')
          const now = runtime.now()
          const { divisionId } = parsed.data
          const date = parsed.data.date ?? wibParts(now).date
          checkScope(snap, date, divisionId, now)
          const summary = attendanceMetrics.dashboard({
            scope: { date, ...(divisionId ? { divisionId } : {}) }, asOf: now,
            rows: roster(snap, date, now, divisionId), trend: trend(snap, date, now, divisionId),
          })
          return { ...summary, availableFrom: snap.dataset.seedFrom }
        }, { role: 'ADMIN_HRD', opt })
      },

      // Scope (date, division) → search → status → sort → page, all on the server side.
      list: (filter, opt) => {
        const snap = snapshot()
        return runtime.transport.request(user => {
          assertCurrent(snap, user)
          const parsed = monitoringFilterSchema.safeParse(filter)
          if (!parsed.success) throw invalid(parsed.error.issues, 'Filter monitoring tidak valid.')
          const { date, divisionId, status, page, pageSize } = parsed.data
          const now = runtime.now()
          checkScope(snap, date, divisionId, now)
          const search = parsed.data.search?.trim().toLocaleLowerCase('id-ID') ?? ''
          const rows = roster(snap, date, now, divisionId).filter(row => (!status || dayStatus(row.day) === status) &&
            (!search || row.employee.name.toLocaleLowerCase('id-ID').includes(search) ||
              row.employee.nik.toLocaleLowerCase('id-ID').includes(search)))
          return paginate(rows.sort(compare(parsed.data.sort ?? DEFAULT_SORT)), page, pageSize)
        }, { role: 'ADMIN_HRD', opt })
      },

      detail: (id, opt) => {
        const snap = snapshot()
        return runtime.transport.request(user => {
          assertCurrent(snap, user)
          const { employee, record } = recordedRow(snap, id)
          const location = runtime.store.locations.get(snap.scenario)?.get(record.id)
          return {
            employee, record: clone(record), location: location ? clone(location) : null,
            photoAvailable: !!runtime.store.photos.get(snap.scenario)?.has(record.id),
          }
        }, { role: 'ADMIN_HRD', opt })
      },

      // The evidence itself, HRD only (the transport rejects other roles before any lookup).
      photo: (id, opt) => {
        const snap = snapshot()
        return runtime.transport.request(user => {
          assertCurrent(snap, user)
          const { record } = recordedRow(snap, id)
          const photo = runtime.store.photos.get(snap.scenario)?.get(record.id)
          if (!photo) throw new ApiError(404, 'PHOTO_NOT_FOUND', 'Foto bukti tidak tersedia.')
          return photo.slice(0, photo.size, photo.type)
        }, { role: 'ADMIN_HRD', opt })
      },

      // One employee's month in the same classification as the own Riwayat: eligible working days
      // up to today, filtered, sorted and paginated. Read-only, no evidence.
      employeeHistory: (id, filter, opt) => {
        const snap = snapshot()
        return runtime.transport.request(user => {
          assertCurrent(snap, user)
          const employee = employeeId(snap, id)
          const parsed = parseHistoryFilter(filter)
          return queryHistory(classifyMonth(runtime, snap, employee, parsed.month), parsed)
        }, { role: 'ADMIN_HRD', opt })
      },

      // Ringkasan absensi of the whole month (metrics.ts); table filters never change it.
      employeeSummary: (id, month, opt) => {
        const snap = snapshot()
        return runtime.transport.request(user => {
          assertCurrent(snap, user)
          const employee = employeeId(snap, id)
          const value = parseMonth(month)
          return attendanceMetrics.monthly(employee, value, classifyMonth(runtime, snap, employee, value))
        }, { role: 'ADMIN_HRD', opt })
      },
    },
  }
}
