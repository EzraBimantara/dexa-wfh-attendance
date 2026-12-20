// Riwayat absensi: framework-free history logic shared by the mock adapter (server side) and the
// UI. Days arrive already classified by rules.ts; nothing here decides attendance. Order of
// work is always filter → sort → paginate, so counts and exports never depend on one page.
import type { AttendanceDay, HistoryFilter, Page } from '../../types'
import { formatLocalDate, formatWibTime } from '../date-time/format'
import { dayStatus, kindLabels, lateLabel, statusLabels } from './labels'

export const HISTORY_PAGE_SIZE = 8
export const HISTORY_EXPORT_PAGE_SIZE = 100

// Rows of Riwayat: eligible working days up to today. LIBUR, FUTURE and INELIGIBLE are not rows.
export function isHistoryDay(day: AttendanceDay): boolean {
  return day.kind === 'RECORDED' || day.kind === 'UNRECORDED' || day.kind === 'CLOSED_TODAY'
}

// 04D Riwayat wording: HADIR reads "Tepat waktu"; lateness comes from the record value.
export function historyStatusLabel(day: AttendanceDay): string {
  if (day.kind === 'RECORDED') return day.record.status === 'HADIR' ? 'Tepat waktu' : lateLabel(day.record.lateMinutes)
  if (day.kind === 'UNRECORDED') return statusLabels[day.status]
  return kindLabels[day.kind]
}

// What the search box matches: the date as shown and as typed (ISO, dd/mm/yyyy), the status
// label, the check-in time (07.30 and 07:30) and the coarse location label.
export function historySearchText(day: AttendanceDay): string {
  const [year, month, date] = day.date.split('-')
  const parts = [day.date, `${date}/${month}/${year}`, formatLocalDate(day.date, 'long'), formatLocalDate(day.date, 'short'), historyStatusLabel(day)]
  if (day.kind === 'RECORDED') {
    const time = formatWibTime(day.record.checkedInAt, { seconds: false })
    parts.push(time, time.replace('.', ':'), day.record.locationLabel ?? '')
  }
  return parts.join(' ').toLocaleLowerCase('id-ID')
}

const lateOf = (day: AttendanceDay) => (day.kind === 'RECORDED' ? day.record.lateMinutes : -1)

// Terbaru (date desc, default), Terlama (date asc) or Paling terlambat (lateMinutes desc). Days
// without a record rank below on-time days; ties fall back to the newest date.
export function sortHistory(days: readonly AttendanceDay[], sort: HistoryFilter['sort']): AttendanceDay[] {
  const field = sort?.field ?? 'date'
  const sign = sort?.direction === 'asc' ? 1 : -1
  return [...days].sort((a, b) => field === 'lateMinutes'
    ? sign * (lateOf(a) - lateOf(b)) || b.date.localeCompare(a.date)
    : sign * a.date.localeCompare(b.date))
}

// A page past the end is clamped to the last page; zero items never invent a page.
export function paginate<T>(items: readonly T[], page: number, pageSize: number): Page<T> {
  const pages = Math.max(1, Math.ceil(items.length / pageSize))
  const current = Math.min(Math.max(1, Math.floor(page)), pages)
  return { items: items.slice((current - 1) * pageSize, current * pageSize), page: current, pageSize, totalItems: items.length }
}

export function queryHistory(days: readonly AttendanceDay[], filter: HistoryFilter): Page<AttendanceDay> {
  const search = filter.search?.trim().toLocaleLowerCase('id-ID') ?? ''
  const rows = days.filter(day => isHistoryDay(day) && day.date.startsWith(`${filter.month}-`)
    && (!filter.status || dayStatus(day) === filter.status)
    && (!search || historySearchText(day).includes(search)))
  return paginate(sortHistory(rows, filter.sort), filter.page, filter.pageSize)
}

// Total minutes late over the same classified days the recap counts (records only).
export function totalLateMinutes(days: readonly AttendanceDay[]): number {
  return days.reduce((sum, day) => sum + (day.kind === 'RECORDED' ? day.record.lateMinutes : 0), 0)
}
