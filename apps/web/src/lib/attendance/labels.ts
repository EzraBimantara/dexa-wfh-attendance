// Status names shared by the attendance UI and the mock adapter (history search and export).
// Sentence case, as in 04D. features/attendance/labels.ts re-exports these for the S2 screens.
import type { AttendanceDay, AttendanceStatus } from '../../types'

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

// The status filter a day belongs to (undefined for days without a business status:
// CLOSED_TODAY, LIBUR, FUTURE and INELIGIBLE).
export function dayStatus(day: AttendanceDay): AttendanceStatus | undefined {
  if (day.kind === 'RECORDED') return day.record.status
  if (day.kind === 'UNRECORDED') return day.status
  return undefined
}
