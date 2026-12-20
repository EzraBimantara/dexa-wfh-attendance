// One label map for the employee attendance UI (ClockCard, calendar, chart, dialog, receipt)
// so every screen names a status the same way. Sentence case, as in 04D.
import type { AttendanceDay, AttendanceRecord, AttendanceStatus } from '../../types'

export const statusLabels: Record<AttendanceStatus, string> = {
  HADIR: 'Hadir',
  TERLAMBAT: 'Terlambat',
  BELUM_ABSEN: 'Belum absen',
  TANPA_CATATAN: 'Tidak ada catatan',
}

export const kindLabels = {
  CLOSED_TODAY: 'Absensi ditutup',
  LIBUR: 'Libur',
  FUTURE: 'Belum berlangsung',
  INELIGIBLE: 'Di luar periode data',
} as const

export function lateLabel(minutes: number): string {
  return `Terlambat ${minutes} menit`
}

// "Hadir" or "Terlambat 12 menit" — always from the record value, never recomputed.
export function recordLabel(record: AttendanceRecord): string {
  return record.status === 'HADIR' ? statusLabels.HADIR : lateLabel(record.lateMinutes)
}

// The status filter a day belongs to (undefined for days without a business status:
// CLOSED_TODAY, LIBUR, FUTURE and INELIGIBLE).
export function dayStatus(day: AttendanceDay): AttendanceStatus | undefined {
  if (day.kind === 'RECORDED') return day.record.status
  if (day.kind === 'UNRECORDED') return day.status
  return undefined
}

export function dayLabel(day: AttendanceDay): string {
  if (day.kind === 'RECORDED') return recordLabel(day.record)
  if (day.kind === 'UNRECORDED') return statusLabels[day.status]
  return kindLabels[day.kind]
}
