import type { Instant, LocalDate } from '../../types'

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000

export function instantMs(value: Instant): number {
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)) {
    throw new RangeError('Instant harus ISO 8601 dengan zona waktu.')
  }
  assertLocalDate(value.slice(0, 10))
  const result = Date.parse(value)
  if (!Number.isFinite(result)) throw new RangeError('Instant tidak valid.')
  return result
}

export function assertLocalDate(value: LocalDate): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new RangeError('Tanggal harus YYYY-MM-DD.')
  const parsed = new Date(`${value}T00:00:00Z`)
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new RangeError('Tanggal tidak valid.')
  }
}

export function wibParts(value: Instant): { date: LocalDate; time: string; seconds: number } {
  const shifted = new Date(instantMs(value) + WIB_OFFSET_MS)
  return {
    date: shifted.toISOString().slice(0, 10),
    time: shifted.toISOString().slice(11, 19),
    seconds: shifted.getUTCHours() * 3600 + shifted.getUTCMinutes() * 60 + shifted.getUTCSeconds(),
  }
}

export function isWorkday(date: LocalDate): boolean {
  assertLocalDate(date)
  const day = new Date(`${date}T00:00:00Z`).getUTCDay()
  return day >= 1 && day <= 5
}

export function addDays(date: LocalDate, count: number): LocalDate {
  assertLocalDate(date)
  if (!Number.isInteger(count)) throw new RangeError('Jumlah hari harus integer.')
  return new Date(Date.parse(`${date}T00:00:00Z`) + count * 86400000).toISOString().slice(0, 10)
}

export function atWib(date: LocalDate, time: string): Instant {
  assertLocalDate(date)
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time)) throw new RangeError('Jam tidak valid.')
  return `${date}T${time}+07:00`
}
