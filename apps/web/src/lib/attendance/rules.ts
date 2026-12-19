// Kontrak saja. Implementasi pure function dikerjakan pada slice 0.
import type {
  AttendanceDay, AttendanceRecord, AttendanceState, Instant, LocalDate
} from '../../types'

export interface AttendanceRules {
  readonly timezone: 'Asia/Jakarta'
  readonly weekdays: readonly [1, 2, 3, 4, 5]
  readonly opens: '06:00:00'
  readonly starts: '08:00:00'
  readonly cutoff: '08:00:00'
  readonly closes: '17:00:00'
  getAttendanceState(now: Instant, record: AttendanceRecord | null): AttendanceState
  classifyDay(input: {
    date: LocalDate
    serverNow: Instant
    eligible: boolean
    record: AttendanceRecord | null
  }): AttendanceDay
}
