// Pure view model for AttendanceCalendar (no React, no DOM, no rules). It lays a month out in
// Monday-first week rows, counts the legend before any filter, decides which days a filter
// dims and builds the visible and accessible day texts from labels.ts and format.ts.
// Classification is not done here: every AttendanceDay arrives classified by the API (rules.ts).
import type { AttendanceDay, AttendanceStatus, LocalDate, Month } from '../../types'
import { formatLocalDate, formatMonth, formatWeekdayShort, formatWibTime } from '../../lib/date-time/format'
import { dayLabel, dayStatus, statusLabels } from './labels'

// Legend order (04D order, docs labels). LIBUR, FUTURE, INELIGIBLE and CLOSED_TODAY get no chip.
export const legendStatuses = ['HADIR', 'TERLAMBAT', 'BELUM_ABSEN', 'TANPA_CATATAN'] as const satisfies readonly AttendanceStatus[]

export type StatusTone = 'hadir' | 'terlambat' | 'belum' | 'tanpa-catatan'
export type DayTone = StatusTone | 'neutral'
export const statusTone: Readonly<Record<AttendanceStatus, StatusTone>> = {
  HADIR: 'hadir', TERLAMBAT: 'terlambat', BELUM_ABSEN: 'belum', TANPA_CATATAN: 'tanpa-catatan',
}

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/
const pad = (value: number) => String(value).padStart(2, '0')

function parseMonth(month: Month): { year: number; index: number } {
  const match = MONTH.exec(month)
  if (!match) throw new RangeError('Bulan harus YYYY-MM.')
  return { year: Number(match[1]), index: Number(match[2]) - 1 }
}

export function daysInMonth(month: Month): number {
  const { year, index } = parseMonth(month)
  return new Date(Date.UTC(year, index + 1, 0)).getUTCDate()
}

// Blank cells before the 1st in a Monday-first week (0 when the month starts on a Monday).
export function leadingBlanks(month: Month): number {
  const { year, index } = parseMonth(month)
  return (new Date(Date.UTC(year, index, 1)).getUTCDay() + 6) % 7
}

export function shiftMonth(month: Month, step: number): Month {
  const { year, index } = parseMonth(month)
  const first = new Date(Date.UTC(year, index + step, 1))
  return `${first.getUTCFullYear()}-${pad(first.getUTCMonth() + 1)}`
}

export function inMonth(date: LocalDate, month: Month): boolean {
  return date.length === 10 && date.startsWith(`${month}-`)
}

const dateOf = (month: Month, dayNumber: number): LocalDate => `${month}-${pad(dayNumber)}`

// Monday-first header ("Sen" … "Min") with the full name for assistive technology.
// 1 January 2024 is a Monday.
export const weekdays: readonly { short: string; long: string; weekend: boolean }[] = Array.from({ length: 7 }, (_, index) => {
  const date = `2024-01-${pad(index + 1)}`
  return { short: formatWeekdayShort(date), long: formatLocalDate(date, 'long').split(',')[0] ?? '', weekend: index >= 5 }
})

export type CalendarCell =
  | { type: 'blank'; key: string; row: number; column: number }
  | { type: 'date'; key: string; date: LocalDate; dayNumber: number; row: number; column: number; day?: AttendanceDay }

// Week rows of exactly seven cells: leading blanks before the 1st, trailing blanks after the
// last date. `day` is the classified day for that date (undefined while loading).
export function calendarWeeks(month: Month, days?: readonly AttendanceDay[]): CalendarCell[][] {
  const total = daysInMonth(month)
  const skip = leadingBlanks(month)
  const byDate = new Map(days?.map(day => [day.date, day]))
  return Array.from({ length: Math.ceil((skip + total) / 7) }, (_, row) => Array.from({ length: 7 }, (_, column): CalendarCell => {
    const dayNumber = row * 7 + column - skip + 1
    if (dayNumber < 1 || dayNumber > total) return { type: 'blank', key: `blank-${row}-${column}`, row, column }
    const date = dateOf(month, dayNumber)
    return { type: 'date', key: date, date, dayNumber, row, column, day: byDate.get(date) }
  }))
}

// The days to show for `month`, or undefined while they are missing or belong to another
// month: a previous month's response never appears under a newly selected month label.
export function daysForMonth(month: Month, days: readonly AttendanceDay[] | undefined): readonly AttendanceDay[] | undefined {
  return days && days.every(day => inMonth(day.date, month)) ? days : undefined
}

export type CalendarView = 'ready' | 'loading' | 'error' | 'empty'

// Data first: a refresh that is loading or failed keeps the days already shown. Without data a
// running request (also a retry after an error) shows the skeleton, then the error or empty state.
export function calendarView(days: readonly AttendanceDay[] | undefined, request: { loading?: boolean; error?: boolean }): CalendarView {
  if (days && days.length > 0) return 'ready'
  if (request.loading) return 'loading'
  if (request.error) return 'error'
  return days ? 'empty' : 'loading'
}

export type LegendCounts = Readonly<Record<AttendanceStatus, number>>

// Counted over the whole month before any filter; days without a status count for no chip.
export function legendCounts(days: readonly AttendanceDay[]): LegendCounts {
  const counts: Record<AttendanceStatus, number> = { HADIR: 0, TERLAMBAT: 0, BELUM_ABSEN: 0, TANPA_CATATAN: 0 }
  for (const day of days) {
    const status = dayStatus(day)
    if (status) counts[status] += 1
  }
  return counts
}

// A filter only dims: every day that does not carry the chosen status, CLOSED_TODAY included.
export function isDimmed(day: AttendanceDay, filter?: AttendanceStatus): boolean {
  return filter !== undefined && dayStatus(day) !== filter
}

const DASH = '—'

export interface DayInfo {
  title: string            // "Rabu, 16 Desember 2026"
  checkIn: string          // "08.03 WIB", or "—" without a record
  status: string           // dayLabel: "Hadir", "Terlambat 3 menit", "Libur", …
  late: string             // "3 menit" ("0 menit" when on time), or "—" without a record
  tone: DayTone            // tint of the status chip in the details
  dot?: StatusTone         // 6 px status dot; none for days without a status
  muted: boolean           // LIBUR, FUTURE and INELIGIBLE: muted number, no dot, no action
  receiptId?: string       // RECORDED only: the record that "Lihat bukti" opens
  label: string            // accessible name of the day
}

export function dayInfo(day: AttendanceDay): DayInfo {
  const status = dayStatus(day)
  const record = day.kind === 'RECORDED' ? day.record : undefined
  const title = formatLocalDate(day.date, 'long')
  const checkIn = record ? `${formatWibTime(record.checkedInAt, { seconds: false })} WIB` : DASH
  const late = record ? `${record.lateMinutes} menit` : DASH
  const short = status ? statusLabels[status] : dayLabel(day)
  return {
    title, checkIn, late,
    status: dayLabel(day),
    tone: status ? statusTone[status] : 'neutral',
    dot: status ? statusTone[status] : undefined,
    muted: day.kind === 'LIBUR' || day.kind === 'FUTURE' || day.kind === 'INELIGIBLE',
    receiptId: record?.id,
    label: `${title}, ${short}, jam masuk ${checkIn}, keterlambatan ${late}`,
  }
}

export type GridKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'Home' | 'End'
const gridKeys: readonly string[] = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']

export function isGridKey(key: string): key is GridKey {
  return gridKeys.includes(key)
}

// Roving focus: ←/→ one day, ↑/↓ one week, Home/End the edges of the week row. Focus never
// leaves the month: a move past the first or last date keeps the current date.
export function moveFocus(month: Month, date: LocalDate, key: GridKey): LocalDate {
  if (!inMonth(date, month)) return date
  const total = daysInMonth(month)
  const day = Number(date.slice(8))
  const column = (leadingBlanks(month) + day - 1) % 7
  const target = key === 'ArrowLeft' ? day - 1 : key === 'ArrowRight' ? day + 1
    : key === 'ArrowUp' ? day - 7 : key === 'ArrowDown' ? day + 7
      : key === 'Home' ? Math.max(1, day - column) : Math.min(total, day + 6 - column)
  return target >= 1 && target <= total ? dateOf(month, target) : date
}

// The grid's single tab stop before the user picks a day: today in its month, else the 1st.
export function initialFocus(month: Month, today: LocalDate): LocalDate {
  return inMonth(today, month) ? today : dateOf(month, 1)
}

// Details open below a day in the upper half of the grid and above it in the lower half, so
// they stay inside the card (04D lifts them past ~53 % of the calendar area).
export function panelPlacement(row: number, rows: number): 'below' | 'above' {
  return row >= Math.ceil(rows / 2) ? 'above' : 'below'
}

// "Data tersedia mulai 5 Desember 2026" when the data period starts inside the shown month.
export function coverageNote(month: Month, periodStart?: LocalDate): string | undefined {
  return periodStart && inMonth(periodStart, month) ? `Data tersedia mulai ${formatLocalDate(periodStart, 'medium')}` : undefined
}

// Filtered-empty: the chosen status does not occur in the shown month.
export function filterNote(month: Month, filter: AttendanceStatus | undefined, counts: LegendCounts | undefined): string {
  if (!filter || !counts || counts[filter] > 0) return ''
  return `Tidak ada hari berstatus ${statusLabels[filter]} pada ${formatMonth(month)}.`
}
