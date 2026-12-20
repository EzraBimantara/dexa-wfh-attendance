// Framework-free time helpers for the employee dashboard. Display time is the last serverNow
// plus monotonic time elapsed since that sync; the device wall clock is never read, so moving
// the device clock cannot change what the UI predicts. The server still decides at commit.
import type { AttendanceDay, Instant, LocalDate, Month } from '../../types'
import { addDays, assertLocalDate, atWib, instantMs, isWorkday, wibParts } from '../../lib/date-time/wib'

export interface ClockAnchor { serverMs: number; monotonicMs: number }

export function anchorFrom(serverNow: Instant, monotonicMs: number): ClockAnchor {
  return { serverMs: instantMs(serverNow), monotonicMs }
}

export function liveMs(anchor: ClockAnchor, monotonicNow: number): number {
  return anchor.serverMs + Math.max(0, monotonicNow - anchor.monotonicMs)
}

export function toInstant(epochMs: number): Instant {
  return new Date(epochMs).toISOString()
}

// Instants where the attendance state or today's classification can change: 06:00:00 opens,
// 08:00:01 starts "late", 17:00:00 closes, and the WIB date changes at midnight.
export function nextBoundaryMs(nowMs: number): number {
  const { date } = wibParts(toInstant(nowMs))
  const candidates = [atWib(date, '06:00:00'), atWib(date, '08:00:01'), atWib(date, '17:00:00'), atWib(addDays(date, 1), '00:00:00')]
  for (const candidate of candidates) {
    const value = instantMs(candidate)
    if (value > nowMs) return value
  }
  return instantMs(atWib(addDays(date, 1), '00:00:00'))
}

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/

export function isMonth(value: unknown): value is Month {
  return typeof value === 'string' && MONTH.test(value) && Number(value.slice(0, 4)) >= 1970
}

export function monthOf(date: LocalDate): Month {
  assertLocalDate(date)
  return date.slice(0, 7)
}

export function shiftMonth(month: Month, delta: number): Month {
  if (!isMonth(month) || !Number.isInteger(delta)) throw new RangeError('Bulan tidak valid.')
  const total = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + delta
  const shifted = `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`
  // Leaving the supported range (1970-01 to 9999-12) throws instead of returning "1969-12".
  if (!isMonth(shifted)) throw new RangeError('Bulan tidak valid.')
  return shifted
}

// The last `count` working days up to and including `today`, oldest first. Weekends are
// skipped; when today is a weekend the window ends on the previous Friday.
export function lastWorkdays(today: LocalDate, count = 7): LocalDate[] {
  assertLocalDate(today)
  const days: LocalDate[] = []
  for (let date = today; days.length < count; date = addDays(date, -1)) {
    if (isWorkday(date)) days.unshift(date)
  }
  return days
}

// Months that must be loaded to cover the given dates, in ascending order.
export function monthsFor(dates: readonly LocalDate[]): Month[] {
  return [...new Set(dates.map(monthOf))].sort()
}

// Looks up each requested date in the loaded month calendars; undefined while a month is
// still loading. Order follows `dates`.
export function pickDays(dates: readonly LocalDate[], sources: readonly (readonly AttendanceDay[] | undefined)[]): (AttendanceDay | undefined)[] {
  const byDate = new Map<LocalDate, AttendanceDay>()
  for (const source of sources) for (const day of source ?? []) byDate.set(day.date, day)
  return dates.map(date => byDate.get(date))
}
