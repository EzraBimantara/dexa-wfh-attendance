// DRAFT v0. Sumber tunggal keputusan absensi untuk UI dan adapter.
import type {
  AttendanceDay, AttendanceRecord, AttendanceState, Instant, LocalDate
} from '../../types'
import { assertLocalDate, atWib, instantMs, isWorkday, wibParts } from '../date-time/wib'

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

const schedule = {
  timezone: 'Asia/Jakarta', weekdays: [1, 2, 3, 4, 5],
  opens: '06:00:00', starts: '08:00:00', cutoff: '08:00:00', closes: '17:00:00',
} as const

function lateMinutes(seconds: number): number {
  const delta = seconds - 8 * 3600
  // DRAFT: floor, minimum satu menit bila positif (08:01:01 => 1).
  return delta > 0 ? Math.max(1, Math.floor(delta / 60)) : 0
}

function validRecord(record: AttendanceRecord | null, date: LocalDate, now: Instant): record is AttendanceRecord {
  if (!record || record.date !== date) return false
  const checked = wibParts(record.checkedInAt)
  const minutes = lateMinutes(checked.seconds)
  return checked.date === date && isWorkday(date) &&
    checked.time >= schedule.opens && checked.time < schedule.closes &&
    instantMs(record.checkedInAt) <= instantMs(now) &&
    (minutes === 0 ? record.status === 'HADIR' && record.lateMinutes === 0 :
      record.status === 'TERLAMBAT' && record.lateMinutes === minutes)
}

export const attendanceRules: AttendanceRules = {
  ...schedule,
  getAttendanceState(now, record) {
    const { date, time, seconds } = wibParts(now)
    const base = { serverNow: now, date }
    if (validRecord(record, date, now)) return { ...base, state: 'SUDAH_ABSEN', canSubmit: false, record }
    if (!isWorkday(date)) return { ...base, state: 'LIBUR', canSubmit: false }
    if (time < schedule.opens) return { ...base, state: 'BELUM_DIBUKA', canSubmit: false, opensAt: atWib(date, schedule.opens) }
    if (time <= schedule.cutoff) return { ...base, state: 'TEPAT_WAKTU', canSubmit: true, cutoffAt: atWib(date, schedule.cutoff) }
    if (time >= schedule.closes) return { ...base, state: 'DITUTUP', canSubmit: false }
    return { ...base, state: 'TERLAMBAT', canSubmit: true, lateMinutes: lateMinutes(seconds) }
  },
  classifyDay({ date, serverNow, eligible, record }) {
    assertLocalDate(date)
    const now = wibParts(serverNow)
    if (date > now.date) return { date, kind: 'FUTURE' }
    if (!isWorkday(date)) return { date, kind: 'LIBUR' }
    if (!eligible) return { date, kind: 'INELIGIBLE' }
    if (validRecord(record, date, serverNow)) return { date, kind: 'RECORDED', record }
    if (date < now.date) return { date, kind: 'UNRECORDED', status: 'TANPA_CATATAN' }
    if (now.time >= schedule.closes) return { date, kind: 'CLOSED_TODAY' }
    return { date, kind: 'UNRECORDED', status: 'BELUM_ABSEN' }
  },
}
