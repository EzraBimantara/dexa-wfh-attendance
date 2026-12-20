// Input sudah diklasifikasi oleh rules.ts; agregasi selalu sebelum pagination.
import type {
  AttendanceDay, DashboardSummary, EmployeeAttendanceSummary, Instant,
  MonitoringRow, MonitoringScope, Month, TrendPoint
} from '../../types'

export interface AttendanceMetrics {
  dashboard(input: {
    scope: MonitoringScope
    asOf: Instant
    rows: readonly MonitoringRow[]
    trend: readonly TrendPoint[]
  }): DashboardSummary
  monthly(employeeId: string, month: Month,
    days: readonly AttendanceDay[]): EmployeeAttendanceSummary
  // Same scope as monthly(), with every counter (eligible working days, pending, no record,
  // closed without record). Display-only helper for the dashboard notes; no wire type changes.
  monthlyBreakdown(employeeId: string, month: Month,
    days: readonly AttendanceDay[]): MonthlyBreakdown
}

export interface MonthlyBreakdown {
  eligible: number
  checkedIn: number
  onTime: number
  late: number
  pending: number
  noRecord: number
  closedWithoutRecord: number
  punctualityPct: number | null
}

function monthScope(employeeId: string, month: Month, days: readonly AttendanceDay[]): AttendanceDay[] {
  if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)) throw new RangeError('Bulan tidak valid.')
  return days.filter(day => day.date.startsWith(`${month}-`) &&
    (day.kind !== 'RECORDED' || day.record.employeeId === employeeId))
}

function count(days: readonly AttendanceDay[]) {
  let onTime = 0, late = 0, pending = 0, noRecord = 0, closedWithoutRecord = 0
  for (const day of days) {
    if (day.kind === 'RECORDED') {
      if (day.record.status === 'HADIR') onTime++
      else late++
    } else if (day.kind === 'UNRECORDED') {
      if (day.status === 'BELUM_ABSEN') pending++
      else noRecord++
    } else if (day.kind === 'CLOSED_TODAY') closedWithoutRecord++
  }
  const checkedIn = onTime + late
  return {
    eligible: checkedIn + pending + noRecord + closedWithoutRecord,
    checkedIn, onTime, late, pending, noRecord, closedWithoutRecord,
    punctualityPct: checkedIn ? 100 * onTime / checkedIn : null,
  }
}

export const attendanceMetrics: AttendanceMetrics = {
  dashboard({ scope, asOf, rows, trend }) {
    const scoped = rows.filter(row => row.day.date === scope.date &&
      (!scope.divisionId || row.employee.division.id === scope.divisionId))
    return { ...scope, asOf, ...count(scoped.map(row => row.day)), trend }
  },
  monthly(employeeId, month, days) {
    const { checkedIn, onTime, late, punctualityPct } = count(monthScope(employeeId, month, days))
    return { employeeId, month, checkedIn, onTime, late, punctualityPct }
  },
  monthlyBreakdown(employeeId, month, days) {
    return count(monthScope(employeeId, month, days))
  },
}
