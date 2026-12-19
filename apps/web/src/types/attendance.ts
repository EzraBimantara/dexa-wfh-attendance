// DRAFT v0 - sinkron dengan kontrak
import type { Instant, ListQuery, LocalDate, Month } from './common'

export type RecordedStatus = 'HADIR' | 'TERLAMBAT'
export type AttendanceStatus = RecordedStatus | 'BELUM_ABSEN' | 'TANPA_CATATAN'
export interface AttendanceLocation {
  latitude: number
  longitude: number
  accuracyMeters: number
  capturedAt: Instant
}
export interface AttendanceSubmitInput {
  photo: File
  location: AttendanceLocation
  idempotencyKey: string
}
export type AttendanceRecord = {
  id: string
  employeeId: string
  date: LocalDate
  checkedInAt: Instant
  locationLabel: string | null
} & (
  | { status: 'HADIR'; lateMinutes: 0 }
  | { status: 'TERLAMBAT'; lateMinutes: number }
)
export type AttendanceDay = { date: LocalDate } & (
  | { kind: 'RECORDED'; record: AttendanceRecord }
  | { kind: 'UNRECORDED'; status: 'BELUM_ABSEN' | 'TANPA_CATATAN' }
  | { kind: 'LIBUR' | 'FUTURE' | 'CLOSED_TODAY' | 'INELIGIBLE' }
)
export type AttendanceState = { serverNow: Instant; date: LocalDate } & (
  | { state: 'LIBUR' | 'DITUTUP'; canSubmit: false }
  | { state: 'BELUM_DIBUKA'; canSubmit: false; opensAt: Instant }
  | { state: 'TEPAT_WAKTU'; canSubmit: true; cutoffAt: Instant }
  | { state: 'TERLAMBAT'; canSubmit: true; lateMinutes: number }
  | { state: 'SUDAH_ABSEN'; canSubmit: false; record: AttendanceRecord }
)
export interface HistoryFilter extends ListQuery<'date' | 'lateMinutes'> {
  month: Month
  status?: AttendanceStatus
}
