/**
 * Waktu bisnis WIB (Asia/Jakarta, UTC+7 tanpa DST). Port minimal dari apps/web/src/lib/date-time/wib.ts dan
 * aturan menit telat rules.ts. Instant selalu Date UTC; tanggal kerja selalu string 'YYYY-MM-DD'.
 */
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

function shifted(instant: Date): Date {
  return new Date(instant.getTime() + WIB_OFFSET_MS)
}

export function wibDate(instant: Date): string {
  return shifted(instant).toISOString().slice(0, 10)
}

/** Detik sejak 00:00:00 WIB pada tanggal WIB instant tersebut. */
export function wibSeconds(instant: Date): number {
  const wib = shifted(instant)
  return wib.getUTCHours() * 3600 + wib.getUTCMinutes() * 60 + wib.getUTCSeconds()
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

/** Instant untuk jam WIB 'HH:MM:SS' pada tanggal WIB. */
export function atWib(date: string, time: string): Date {
  return new Date(`${date}T${time}+07:00`)
}

/** Senin–Jumat, tanpa kalender libur (sama dengan rules.ts). */
export function isWorkday(date: string): boolean {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay()
  return day >= 1 && day <= 5
}

/** Jendela check-in rules.ts: buka 06:00:00, tutup 17:00:00 WIB (eksklusif). */
export function withinCheckInWindow(instant: Date): boolean {
  const seconds = wibSeconds(instant)
  return seconds >= 6 * 3600 && seconds < 17 * 3600
}

/** Menit telat rules.ts: floor setelah 08:00:00 WIB, minimal 1 bila positif (08:00:01 → 1). */
export function lateMinutes(instant: Date): number {
  const delta = wibSeconds(instant) - 8 * 3600
  return delta > 0 ? Math.max(1, Math.floor(delta / 60)) : 0
}
