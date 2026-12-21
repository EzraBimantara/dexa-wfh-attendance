import { ApiException } from '../common/errors'
import { atWib, isWorkday, lateMinutes, wibDate, wibSeconds } from '../common/wib'
import type { Page } from '../employees/employee-rules'

/**
 * Aturan absensi backend, satu sumber untuk state, submit, kalender dan riwayat. Port dari
 * apps/web/src/lib/attendance/rules.ts, history.ts dan labels.ts (tanpa import source React). Waktu selalu
 * dari pemanggil (serverNow); modul ini tidak membaca jam sendiri. Hari tanpa record tidak pernah disimpan.
 */

// ---- DTO B0 §6, sama dengan apps/web/src/types/attendance.ts --------------------------------------------------

export type RecordedStatus = 'HADIR' | 'TERLAMBAT'
export type AttendanceStatus = RecordedStatus | 'BELUM_ABSEN' | 'TANPA_CATATAN'
export type AttendanceRecord = {
  readonly id: string
  readonly employeeId: string
  readonly date: string
  readonly checkedInAt: string
  readonly locationLabel: string | null
} & ({ readonly status: 'HADIR'; readonly lateMinutes: 0 } | { readonly status: 'TERLAMBAT'; readonly lateMinutes: number })
export type AttendanceDay = { readonly date: string } & (
  | { readonly kind: 'RECORDED'; readonly record: AttendanceRecord }
  | { readonly kind: 'UNRECORDED'; readonly status: 'BELUM_ABSEN' | 'TANPA_CATATAN' }
  | { readonly kind: 'LIBUR' | 'FUTURE' | 'CLOSED_TODAY' | 'INELIGIBLE' }
)
export type ClosedState = 'LIBUR' | 'BELUM_DIBUKA' | 'DITUTUP'
export type AttendanceState = { readonly serverNow: string; readonly date: string } & (
  | { readonly state: 'LIBUR' | 'DITUTUP'; readonly canSubmit: false }
  | { readonly state: 'BELUM_DIBUKA'; readonly canSubmit: false; readonly opensAt: string }
  | { readonly state: 'TEPAT_WAKTU'; readonly canSubmit: true; readonly cutoffAt: string }
  | { readonly state: 'TERLAMBAT'; readonly canSubmit: true; readonly lateMinutes: number }
  | { readonly state: 'SUDAH_ABSEN'; readonly canSubmit: false; readonly record: AttendanceRecord }
)

/** Kolom attendances yang boleh keluar ke karyawan (B0 §6). Koordinat, foto, key dan hash tidak pernah dibaca di sini. */
export interface RecordRow {
  readonly id: string | number
  readonly employeeId: string | number
  readonly date: string
  readonly checkedInAt: Date
  readonly status: string
  readonly lateMinutes: number | string
  readonly locationLabel: string | null
}

export function recordDto(row: RecordRow): AttendanceRecord {
  const base = {
    id: String(row.id), employeeId: String(row.employeeId), date: row.date,
    checkedInAt: row.checkedInAt.toISOString(), locationLabel: row.locationLabel,
  }
  return row.status === 'HADIR' ? { ...base, status: 'HADIR', lateMinutes: 0 } : { ...base, status: 'TERLAMBAT', lateMinutes: Number(row.lateMinutes) }
}

// ---- Jendela waktu rules.ts: 06:00:00 buka, s.d. 08:00:00 tepat waktu, 17:00:00 tutup (WIB) ----------------------

const OPENS = 6 * 3600
const CUTOFF = 8 * 3600
const CLOSES = 17 * 3600

/** validRecord rules.ts: record tanggal itu, hari kerja, di dalam jendela, tidak di masa depan, status konsisten. */
function validRecord(record: AttendanceRecord | null, date: string, now: Date): record is AttendanceRecord {
  if (!record || record.date !== date) return false
  const checked = new Date(record.checkedInAt)
  const seconds = wibSeconds(checked)
  const minutes = lateMinutes(checked)
  return wibDate(checked) === date && isWorkday(date) && seconds >= OPENS && seconds < CLOSES
    && checked.getTime() <= now.getTime()
    && (minutes === 0 ? record.status === 'HADIR' && record.lateMinutes === 0 : record.status === 'TERLAMBAT' && record.lateMinutes === minutes)
}

/** getAttendanceState rules.ts. Instant keluar sebagai ISO UTC dengan milidetik (B0 §4). */
export function attendanceState(now: Date, record: AttendanceRecord | null): AttendanceState {
  const date = wibDate(now)
  const seconds = wibSeconds(now)
  const base = { serverNow: now.toISOString(), date }
  if (validRecord(record, date, now)) return { ...base, state: 'SUDAH_ABSEN', canSubmit: false, record }
  if (!isWorkday(date)) return { ...base, state: 'LIBUR', canSubmit: false }
  if (seconds < OPENS) return { ...base, state: 'BELUM_DIBUKA', canSubmit: false, opensAt: atWib(date, '06:00:00').toISOString() }
  if (seconds <= CUTOFF) return { ...base, state: 'TEPAT_WAKTU', canSubmit: true, cutoffAt: atWib(date, '08:00:00').toISOString() }
  if (seconds >= CLOSES) return { ...base, state: 'DITUTUP', canSubmit: false }
  return { ...base, state: 'TERLAMBAT', canSubmit: true, lateMinutes: lateMinutes(now) }
}

/** classifyDay rules.ts, prioritas B0: FUTURE → LIBUR → INELIGIBLE → RECORDED → TANPA_CATATAN/CLOSED_TODAY/BELUM_ABSEN. */
export function classifyDay(input: { date: string; now: Date; eligible: boolean; record: AttendanceRecord | null }): AttendanceDay {
  const { date, now, eligible, record } = input
  const today = wibDate(now)
  if (date > today) return { date, kind: 'FUTURE' }
  if (!isWorkday(date)) return { date, kind: 'LIBUR' }
  if (!eligible) return { date, kind: 'INELIGIBLE' }
  if (validRecord(record, date, now)) return { date, kind: 'RECORDED', record }
  if (date < today) return { date, kind: 'UNRECORDED', status: 'TANPA_CATATAN' }
  if (wibSeconds(now) >= CLOSES) return { date, kind: 'CLOSED_TODAY' }
  return { date, kind: 'UNRECORDED', status: 'BELUM_ABSEN' }
}

/** Interval aktif [activeFrom, activeTo) B3. Eligible: D >= eligibleFrom dan ada interval yang memuat D (ERD). */
export interface ActivePeriod { readonly activeFrom: string; readonly activeTo: string | null }

export function isEligible(date: string, eligibleFrom: string, periods: readonly ActivePeriod[]): boolean {
  return date >= eligibleFrom && periods.some(period => period.activeFrom <= date && (period.activeTo === null || date < period.activeTo))
}

// ---- Keputusan tulis (B0 §7 langkah 5) ----------------------------------------------------------------------------

export const attendanceMessages = {
  notEligible: 'Akun Anda belum terdaftar untuk absensi pada tanggal ini.',
  alreadyCheckedIn: 'Anda sudah absen hari ini.',
  keyReused: 'Kunci pengiriman sudah dipakai untuk data absensi lain.',
  receiptNotFound: 'Bukti absensi tidak ditemukan.',
  window: {
    LIBUR: 'Hari ini libur. Absensi hanya pada hari kerja Senin–Jumat.',
    BELUM_DIBUKA: 'Absensi belum dibuka. Absensi dibuka pukul 06.00 WIB.',
    DITUTUP: 'Absensi hari ini sudah ditutup pukul 17.00 WIB.',
  } satisfies Record<ClosedState, string>,
} as const

export const notEligible = (): ApiException =>
  new ApiException(422, { code: 'NOT_ELIGIBLE', message: attendanceMessages.notEligible })
export const alreadyCheckedIn = (): ApiException =>
  new ApiException(409, { code: 'ALREADY_CHECKED_IN', message: attendanceMessages.alreadyCheckedIn })
export const idempotencyKeyReused = (): ApiException =>
  new ApiException(409, { code: 'IDEMPOTENCY_KEY_REUSED', message: attendanceMessages.keyReused })
export const receiptNotFound = (): ApiException =>
  new ApiException(404, { code: 'RECEIPT_NOT_FOUND', message: attendanceMessages.receiptNotFound })

/**
 * Status record baru dari satu `now`: TEPAT_WAKTU → HADIR 0, TERLAMBAT → menit telat. Libur, belum dibuka dan
 * sesudah 17:00:00 → 422 ATTENDANCE_WINDOW_CLOSED. Request yang melewati 17:00 atau tengah malam selama
 * diproses dinilai dengan `now` saat keputusan, sehingga ditolak, tidak pernah ditulis ke tanggal berikutnya.
 */
export function checkInStatus(now: Date): { status: 'HADIR'; lateMinutes: 0 } | { status: 'TERLAMBAT'; lateMinutes: number } {
  const state = attendanceState(now, null)
  if (state.state === 'TEPAT_WAKTU') return { status: 'HADIR', lateMinutes: 0 }
  if (state.state === 'TERLAMBAT') return { status: 'TERLAMBAT', lateMinutes: state.lateMinutes }
  const closed: ClosedState = state.state === 'SUDAH_ABSEN' ? 'DITUTUP' : state.state
  throw new ApiException(422, { code: 'ATTENDANCE_WINDOW_CLOSED', message: attendanceMessages.window[closed] })
}

// ---- Bulan (B0 §5 #14–15) -------------------------------------------------------------------------------------

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/
const MONTH_MESSAGE = 'Gunakan format YYYY-MM.'

const invalidMonth = (fields: Record<string, string[]>): ApiException =>
  new ApiException(422, { code: 'INVALID_MONTH', message: 'Bulan tidak valid.', fields })

export function parseMonth(value: unknown): string {
  if (typeof value !== 'string' || !MONTH.test(value)) throw invalidMonth({ month: [MONTH_MESSAGE] })
  return value
}

/** Semua tanggal bulan. setUTCFullYear menjaga tahun 0000–0099 apa adanya (sama dengan mock). */
export function monthDates(month: string): string[] {
  const match = MONTH.exec(month)
  if (!match) throw invalidMonth({ month: [MONTH_MESSAGE] })
  const end = new Date(0)
  end.setUTCFullYear(Number(match[1]), Number(match[2]), 0)
  return Array.from({ length: end.getUTCDate() }, (_, day) => `${month}-${String(day + 1).padStart(2, '0')}`)
}

// ---- Riwayat (port history.ts dan labels.ts) -------------------------------------------------------------------

export type HistorySort = 'date' | 'lateMinutes'
export interface HistoryQuery {
  readonly month: string
  readonly page: number
  readonly pageSize: number
  readonly search: string
  readonly status?: AttendanceStatus
  readonly sortBy: HistorySort
  readonly direction: 'asc' | 'desc'
}

const STATUSES: readonly string[] = ['HADIR', 'TERLAMBAT', 'BELUM_ABSEN', 'TANPA_CATATAN'] satisfies AttendanceStatus[]
const SORTS: readonly string[] = ['date', 'lateMinutes'] satisfies HistorySort[]

/**
 * Query string riwayat. month wajib (422 INVALID_MONTH); page 1–1000 default 1, pageSize 1–100 default 10,
 * search maksimal 100, status, sortBy + direction berpasangan (default date desc). Nilai berulang → 422.
 */
export function parseHistoryQuery(query: Readonly<Record<string, unknown>> = {}): HistoryQuery {
  const fields: Record<string, string[]> = {}
  const text = (key: string, message: string): string | undefined => {
    const value = query[key]
    if (value === undefined || typeof value === 'string') return value
    fields[key] = [message]
    return undefined
  }
  const integer = (key: string, max: number, fallback: number): number => {
    const message = `${key} harus bilangan bulat 1–${max}.`
    const value = text(key, message)
    if (value === undefined) return fallback
    const number = /^\d{1,4}$/.test(value) ? Number(value) : 0
    if (number >= 1 && number <= max) return number
    fields[key] = [message]
    return fallback
  }
  const month = text('month', MONTH_MESSAGE)
  if (!fields.month && (month === undefined || !MONTH.test(month))) fields.month = [MONTH_MESSAGE]
  const page = integer('page', 1000, 1)
  const pageSize = integer('pageSize', 100, 10)
  const search = text('search', 'Pencarian maksimal 100 karakter.') ?? ''
  if (search.length > 100) fields.search = ['Pencarian maksimal 100 karakter.']
  const status = text('status', 'Status tidak valid.')
  if (status !== undefined && !STATUSES.includes(status)) fields.status = ['Status tidak valid.']
  const sortBy = text('sortBy', 'sortBy harus date atau lateMinutes.')
  const direction = text('direction', 'direction harus asc atau desc.')
  if (sortBy !== undefined && !SORTS.includes(sortBy)) fields.sortBy = ['sortBy harus date atau lateMinutes.']
  if (direction !== undefined && direction !== 'asc' && direction !== 'desc') fields.direction = ['direction harus asc atau desc.']
  if ((sortBy === undefined) !== (direction === undefined) && !fields.sortBy && !fields.direction) {
    fields[sortBy === undefined ? 'sortBy' : 'direction'] = ['sortBy dan direction harus dikirim berpasangan.']
  }
  if (fields.month) throw invalidMonth(fields)
  if (Object.keys(fields).length) throw new ApiException(422, { code: 'VALIDATION_ERROR', message: 'Filter riwayat tidak valid.', fields })
  return {
    month: month as string, page, pageSize, search,
    ...(status !== undefined && { status: status as AttendanceStatus }),
    sortBy: (sortBy ?? 'date') as HistorySort,
    direction: (direction ?? 'desc') as 'asc' | 'desc',
  }
}

const statusLabels: Record<AttendanceStatus, string> = {
  HADIR: 'Hadir', TERLAMBAT: 'Terlambat', BELUM_ABSEN: 'Belum absen', TANPA_CATATAN: 'Tidak ada catatan',
}
const kindLabels = { CLOSED_TODAY: 'Absensi ditutup', LIBUR: 'Libur', FUTURE: 'Belum berlangsung', INELIGIBLE: 'Di luar periode data' } as const

// Format tampilan yang dicocokkan pencarian, sama dengan apps/web/src/lib/date-time/format.ts (id-ID).
const dateLong = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const dateShort = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', day: 'numeric', month: 'short' })
const wibTimeShort = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const calendarDay = (date: string): Date => new Date(`${date}T12:00:00Z`)

/** Baris Riwayat: hari kerja eligible sampai hari ini. LIBUR, FUTURE dan INELIGIBLE bukan baris. */
export function isHistoryDay(day: AttendanceDay): boolean {
  return day.kind === 'RECORDED' || day.kind === 'UNRECORDED' || day.kind === 'CLOSED_TODAY'
}

/** Status filter tabel (labels.ts dayStatus); CLOSED_TODAY tidak punya status sehingga hanya tampil di "Semua". */
export function dayStatus(day: AttendanceDay): AttendanceStatus | undefined {
  if (day.kind === 'RECORDED') return day.record.status
  if (day.kind === 'UNRECORDED') return day.status
  return undefined
}

function historyStatusLabel(day: AttendanceDay): string {
  if (day.kind === 'RECORDED') return day.record.status === 'HADIR' ? 'Tepat waktu' : `Terlambat ${day.record.lateMinutes} menit`
  if (day.kind === 'UNRECORDED') return statusLabels[day.status]
  return kindLabels[day.kind]
}

/** Yang dicocokkan kotak pencarian: tanggal (ISO, dd/mm/yyyy, panjang, pendek), label status, jam WIB dan label lokasi. */
export function historySearchText(day: AttendanceDay): string {
  const [year, month, date] = day.date.split('-')
  const parts = [day.date, `${date}/${month}/${year}`, dateLong.format(calendarDay(day.date)), dateShort.format(calendarDay(day.date)), historyStatusLabel(day)]
  if (day.kind === 'RECORDED') {
    const time = wibTimeShort.format(new Date(day.record.checkedInAt))
    parts.push(time, time.replace('.', ':'), day.record.locationLabel ?? '')
  }
  return parts.join(' ').toLocaleLowerCase('id-ID')
}

const lateOf = (day: AttendanceDay): number => (day.kind === 'RECORDED' ? day.record.lateMinutes : -1)

/** Terbaru (date desc, default), Terlama (date asc), Paling terlambat (lateMinutes desc; tanpa record −1, tie tanggal terbaru). */
function sortHistory(days: readonly AttendanceDay[], sortBy: HistorySort, direction: 'asc' | 'desc'): AttendanceDay[] {
  const sign = direction === 'asc' ? 1 : -1
  return [...days].sort((a, b) => (sortBy === 'lateMinutes'
    ? sign * (lateOf(a) - lateOf(b)) || b.date.localeCompare(a.date)
    : sign * a.date.localeCompare(b.date)))
}

/** Halaman melewati akhir dijepit ke halaman terakhir; hasil kosong selalu page 1. */
export function paginate<T>(items: readonly T[], page: number, pageSize: number): Page<T> {
  const pages = Math.max(1, Math.ceil(items.length / pageSize))
  const current = Math.min(Math.max(1, page), pages)
  return { items: items.slice((current - 1) * pageSize, current * pageSize), page: current, pageSize, totalItems: items.length }
}

/** Satu bulan yang sudah diklasifikasi: filter → search → sort stabil → paginate (B0 §4). */
export function queryHistory(days: readonly AttendanceDay[], query: HistoryQuery): Page<AttendanceDay> {
  const search = query.search.trim().toLocaleLowerCase('id-ID')
  const rows = days.filter(day => isHistoryDay(day) && day.date.startsWith(`${query.month}-`)
    && (!query.status || dayStatus(day) === query.status)
    && (!search || historySearchText(day).includes(search)))
  return paginate(sortHistory(rows, query.sortBy, query.direction), query.page, query.pageSize)
}
