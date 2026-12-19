// Kontrak saja. Input sudah diklasifikasi oleh rules.ts.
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
}
