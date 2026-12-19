// DRAFT v0 - sinkron dengan kontrak
import type { Instant, ListQuery, LocalDate, Month } from './common'
import type { Employee } from './employee'
import type {
  AttendanceDay, AttendanceLocation, AttendanceRecord, AttendanceStatus
} from './attendance'

export interface MonitoringScope { date: LocalDate; divisionId?: string }
export interface MonitoringFilter
  extends MonitoringScope, ListQuery<'name' | 'nik' | 'checkedInAt'> {
  status?: AttendanceStatus
}
export interface MonitoringRow {
  employee: Pick<Employee, 'id' | 'nik' | 'name' | 'division' | 'avatarUrl'>
  day: AttendanceDay
}
export interface MonitoringDetailData {
  employee: MonitoringRow['employee']
  record: AttendanceRecord
  location: AttendanceLocation | null
  photoAvailable: boolean
}
export interface TrendPoint {
  date: LocalDate
  onTime: number
  late: number
}
export interface DashboardSummary extends MonitoringScope {
  asOf: Instant
  eligible: number
  checkedIn: number
  onTime: number
  late: number
  pending: number
  noRecord: number
  closedWithoutRecord: number
  punctualityPct: number | null
  trend: readonly TrendPoint[]
}
export interface EmployeeAttendanceSummary {
  employeeId: string
  month: Month
  checkedIn: number
  onTime: number
  late: number
  punctualityPct: number | null
}
