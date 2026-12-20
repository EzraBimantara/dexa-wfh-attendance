// Pure view model for ArrivalChart ("Jam masuk 7 hari terakhir"). The days arrive already
// classified by rules.ts (through the API) and the window is chosen by the page; this module
// only turns them into axis ticks, bar geometry and text. No attendance rule is decided here.
import type { AttendanceDay, LocalDate } from '../../types'
import type { AttendanceRules } from '../../lib/attendance/rules'
import { formatLocalDate, formatWeekdayShort, formatWibTime } from '../../lib/date-time/format'
import { wibParts } from '../../lib/date-time/wib'
import { dayLabel } from '../attendance/labels'

const DAY_MINUTES = 24 * 60
// Tick steps in minutes. Every step is a multiple of 30, so each tick sits on a half hour
// (HH.00 or HH.30). The half-hour step is used whenever it fits; wider steps only for outliers.
export const TICK_STEPS = [30, 60, 120, 180, 240, 360, 720] as const
// At most four intervals (five labels) keep the 152 px plot readable.
export const MAX_INTERVALS = 4

// "08:00:00" or "08:00" (attendanceRules schedule strings) -> minutes after midnight.
export function scheduleMinutes(time: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(time)
  if (!match) throw new RangeError('Jam jadwal harus HH:MM atau HH:MM:SS.')
  return Number(match[1]) * 60 + Number(match[2]) + Number(match[3] ?? 0) / 60
}

// Minutes after midnight -> "08.00" (id-ID dot separator, seconds dropped).
export function formatMinutes(minutes: number): string {
  const whole = Math.max(0, Math.floor(minutes))
  return `${String(Math.floor(whole / 60)).padStart(2, '0')}.${String(whole % 60).padStart(2, '0')}`
}

// attendanceRules.cutoff "08:00:00" -> "08.00", for notes such as "Hingga 08.00 WIB".
export function formatScheduleTime(time: string): string {
  return formatMinutes(scheduleMinutes(time))
}

export interface ArrivalTick {
  minutes: number
  label: string
  // Distance from the plot floor in % of the plot height.
  position: number
  // The cutoff (08.00) line: dashed and labelled in bold.
  reference: boolean
}

export interface ArrivalScale { low: number; high: number; step: number; ticks: ArrivalTick[] }

function percent(minutes: number, low: number, high: number): number {
  if (high <= low) return 0
  return Math.min(100, Math.max(0, (100 * (minutes - low)) / (high - low)))
}

// Time axis covering every recorded time and the reference (08.00). The floor stays at least
// a sixth of a step under the earliest check-in, so every bar keeps a visible height, and the
// default half-hour axis keeps two steps under 08.00 (04D: 07.00–08.30, 08.00 at two thirds).
export function arrivalScale(times: readonly number[], reference: number): ArrivalScale {
  const earliest = Math.min(reference, ...times)
  const latest = Math.max(reference, ...times)
  let step: number = TICK_STEPS[0]
  let below = 2
  let above = 1
  for (const candidate of TICK_STEPS) {
    step = candidate
    below = Math.max(candidate === TICK_STEPS[0] ? 2 : 1, Math.ceil((reference - earliest + candidate / 6) / candidate))
    above = Math.max(1, Math.ceil((latest - reference) / candidate))
    if (below + above <= MAX_INTERVALS) break
  }
  const low = Math.max(0, reference - below * step)
  const high = Math.min(DAY_MINUTES, reference + above * step)
  const ticks: ArrivalTick[] = []
  for (let index = -below; index <= above; index++) {
    const minutes = reference + index * step
    if (minutes < low || minutes > high) continue
    ticks.push({ minutes, label: formatMinutes(minutes), position: percent(minutes, low, high), reference: index === 0 })
  }
  return { low, high, step, ticks }
}

export type ArrivalTone = 'normal' | 'late' | 'today' | 'empty'
export type PillAlign = 'start' | 'center' | 'end'

export interface ArrivalColumn {
  date: LocalDate
  // X label: "Kam" over "17".
  weekday: string
  dayNumber: string
  isToday: boolean
  // normal / late / today (with a record) colour the bar; empty = no record, no bar.
  tone: ArrivalTone
  // Bar height in % of the plot, measured from the axis floor; null without a record.
  height: number | null
  // "07.28" for a recorded day, null otherwise.
  time: string | null
  // "Hadir", "Terlambat 3 menit", "Tidak ada catatan", "Belum absen", "Absensi ditutup" …
  status: string
  // Dark pill text: the time, or the status when the day has no record.
  pill: string
  // Pill anchoring so it never leaves the card: first columns start, last columns end.
  align: PillAlign
  // Accessible name, e.g. "Kamis, 17 Desember 2026, masuk 07.28, Hadir".
  name: string
}

export interface ArrivalRow { date: LocalDate; dateLabel: string; time: string; status: string }

export interface ArrivalChartModel {
  // "10 Des – 18 Des · WIB" (no year, as in 04D).
  subtitle: string
  // Caption of the visually hidden table equivalent.
  caption: string
  scale: ArrivalScale
  columns: ArrivalColumn[]
  rows: ArrivalRow[]
  // Number of days with a record; 0 means the chart shows its empty state.
  recorded: number
}

export function pillAlign(index: number, count: number): PillAlign {
  if (index >= count - 3 && index >= count / 2) return 'end'
  if (index < 2 && index < count / 2) return 'start'
  return 'center'
}

function checkInMinutes(day: AttendanceDay): number | null {
  return day.kind === 'RECORDED' ? wibParts(day.record.checkedInAt).seconds / 60 : null
}

export function arrivalSubtitle(days: readonly AttendanceDay[]): string {
  const first = days[0]
  const last = days[days.length - 1]
  if (!first || !last) return ''
  const start = formatLocalDate(first.date, 'short')
  const end = formatLocalDate(last.date, 'short')
  return `${first.date === last.date ? start : `${start} – ${end}`} · WIB`
}

// days: the working days to show, oldest first, as classified by the API (rules.ts).
export function arrivalChartModel(days: readonly AttendanceDay[], today: LocalDate, cutoff: AttendanceRules['cutoff']): ArrivalChartModel {
  const minutes = days.map(checkInMinutes)
  const scale = arrivalScale(minutes.filter((value): value is number => value !== null), scheduleMinutes(cutoff))
  const columns = days.map((day, index): ArrivalColumn => {
    const isToday = day.date === today
    const dateLabel = formatLocalDate(day.date, 'long')
    const status = dayLabel(day)
    const base = {
      date: day.date, weekday: formatWeekdayShort(day.date), dayNumber: String(Number(day.date.slice(8, 10))),
      isToday, status, align: pillAlign(index, days.length),
    }
    const value = minutes[index]
    if (day.kind === 'RECORDED' && value !== null && value !== undefined) {
      const time = formatWibTime(day.record.checkedInAt, { seconds: false })
      const tone: ArrivalTone = isToday ? 'today' : day.record.status === 'TERLAMBAT' ? 'late' : 'normal'
      return { ...base, tone, height: percent(value, scale.low, scale.high), time, pill: time, name: `${dateLabel}, masuk ${time}, ${status}` }
    }
    return { ...base, tone: 'empty', height: null, time: null, pill: status, name: `${dateLabel}, ${status}` }
  })
  const rows = columns.map(column => ({
    date: column.date, dateLabel: formatLocalDate(column.date, 'long'),
    time: column.time ? `${column.time} WIB` : 'Tidak ada', status: column.status,
  }))
  return {
    subtitle: arrivalSubtitle(days),
    caption: `Jam masuk ${days.length} hari kerja terakhir`,
    scale, columns, rows,
    recorded: columns.filter(column => column.tone !== 'empty').length,
  }
}
