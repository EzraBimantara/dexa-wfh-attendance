// One label map for the employee attendance UI (ClockCard, calendar, chart, dialog, receipt)
// so every screen names a status the same way. Sentence case, as in 04D. The base names live in
// lib/attendance/labels.ts so the mock adapter (history search, export) uses the same words.
import type { AttendanceDay, AttendanceRecord } from '../../types'
import { dayStatus, kindLabels, lateLabel, statusLabels } from '../../lib/attendance/labels'

export { dayStatus, kindLabels, lateLabel, statusLabels }

// "Hadir" or "Terlambat 12 menit" — always from the record value, never recomputed.
export function recordLabel(record: AttendanceRecord): string {
  return record.status === 'HADIR' ? statusLabels.HADIR : lateLabel(record.lateMinutes)
}

export function dayLabel(day: AttendanceDay): string {
  if (day.kind === 'RECORDED') return recordLabel(day.record)
  if (day.kind === 'UNRECORDED') return statusLabels[day.status]
  return kindLabels[day.kind]
}
