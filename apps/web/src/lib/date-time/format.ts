// Display-only formatting. Attendance decisions use serverNow and rules.ts, never this module.
// Every UI time uses id-ID (dot separator, 24 h) in Asia/Jakarta: "07.30.05", "Jumat, 18 Desember 2026".
import type { Instant, LocalDate, Month } from '../../types'
import { assertLocalDate, instantMs } from './wib'

const zone = 'Asia/Jakarta'
const wibDateTime = new Intl.DateTimeFormat('id-ID', {
  timeZone: zone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
})
const wibTime = new Intl.DateTimeFormat('id-ID', { timeZone: zone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
const wibTimeShort = new Intl.DateTimeFormat('id-ID', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
// LocalDate and Month strings are calendar values, formatted in UTC so no zone can shift them.
const dateLong = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const dateMedium = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' })
const dateShort = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', day: 'numeric', month: 'short' })
const weekdayShort = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', weekday: 'short' })
const monthLong = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', month: 'long', year: 'numeric' })

const at = (value: Instant | number) => new Date(typeof value === 'number' ? value : instantMs(value))
const calendarDay = (date: LocalDate) => { assertLocalDate(date); return new Date(`${date}T12:00:00Z`) }

export function formatWibDateTime(epochMs: number): string {
  return `${wibDateTime.format(new Date(epochMs))} WIB`
}

// "07.30.05" (seconds) or "07.30".
export function formatWibTime(value: Instant | number, options: { seconds?: boolean } = {}): string {
  return (options.seconds === false ? wibTimeShort : wibTime).format(at(value))
}

// "Jumat, 18 Desember 2026" (long), "18 Desember 2026" (medium) or "18 Des" (short).
export function formatLocalDate(date: LocalDate, style: 'long' | 'medium' | 'short' = 'long'): string {
  const formatter = style === 'long' ? dateLong : style === 'medium' ? dateMedium : dateShort
  return formatter.format(calendarDay(date))
}

// "Jum", "Sab" …
export function formatWeekdayShort(date: LocalDate): string {
  return weekdayShort.format(calendarDay(date))
}

// "Desember 2026"
export function formatMonth(month: Month): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new RangeError('Bulan tidak valid.')
  return monthLong.format(new Date(`${month}-15T12:00:00Z`))
}

// Remaining time as "00.29.59" (h.mm.ss, never negative). Same separator as the clock.
export function formatCountdown(remainingMs: number): string {
  const total = Math.max(0, Math.floor(remainingMs / 1000))
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(Math.floor(total / 3600))}.${pad(Math.floor((total % 3600) / 60))}.${pad(total % 60)}`
}

// "75,0%" — always one decimal, id-ID comma. null stays a dash for the caller to render.
export function formatPercent(value: number | null): string {
  return value === null ? '—' : `${value.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`
}
