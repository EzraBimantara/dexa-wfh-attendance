import {
  classifyDay, dayStatus, isEligible, isHistoryDay, paginate,
  type ActivePeriod, type AttendanceDay, type AttendanceRecord, type AttendanceStatus,
} from '../attendance/attendance-rules'
import { ApiException } from '../common/errors'
import { addDays, isWorkday } from '../common/wib'
import { collator, compareIds, type Division, type Page } from '../employees/employee-rules'

/**
 * Aturan monitoring HRD (B0 §4, §6, §9), murni dan dipakai kedua proses: api (validasi, identitas, halaman tabel)
 * dan monitoring (roster, KPI, tren). Port apps/web/src/api/mock/monitoring.ts dan lib/attendance/metrics.ts di atas
 * classifyDay B4. Waktu selalu `asOf` dari api; modul ini tidak membaca jam sendiri.
 */

// ---- DTO B0 §6, sama dengan apps/web/src/types/dashboard.ts ----------------------------------------------------

export interface MonitoringEmployee {
  readonly id: string
  readonly nik: string
  readonly name: string
  readonly division: Division
  readonly avatarUrl: string | null
}
export interface MonitoringRow { readonly employee: MonitoringEmployee; readonly day: AttendanceDay }
/** Koordinat presisi hanya untuk detail HRD; tidak pernah ada di list, ringkasan, ekspor atau log. */
export interface AttendanceLocation {
  readonly latitude: number
  readonly longitude: number
  readonly accuracyMeters: number
  readonly capturedAt: string
}
export interface MonitoringDetailData {
  readonly employee: MonitoringEmployee
  readonly record: AttendanceRecord
  readonly location: AttendanceLocation | null
  readonly photoAvailable: boolean
}
export interface TrendPoint { readonly date: string; readonly onTime: number; readonly late: number }
export interface DayCounts {
  readonly eligible: number
  readonly checkedIn: number
  readonly onTime: number
  readonly late: number
  readonly pending: number
  readonly noRecord: number
  readonly closedWithoutRecord: number
  readonly punctualityPct: number | null
}
/** Urutan key sama dengan mock: scope, asOf, metrik, trend, availableFrom. divisionId hanya bila dikirim. */
export type DashboardSummary = { readonly date: string; readonly divisionId?: string; readonly asOf: string } & DayCounts
  & { readonly trend: readonly TrendPoint[]; readonly availableFrom: string }
export interface EmployeeAttendanceSummary {
  readonly employeeId: string
  readonly month: string
  readonly checkedIn: number
  readonly onTime: number
  readonly late: number
  readonly punctualityPct: number | null
}

// ---- Roster dari proses monitoring (tanpa nama/avatar: tabel users bukan milik akun SELECT-only) ---------------

export type RosterEmployee = Omit<MonitoringEmployee, 'name' | 'avatarUrl'>
export interface RosterRow { readonly employee: RosterEmployee; readonly day: AttendanceDay }
/** Karyawan pada rentang tanggal, termasuk soft delete: eligibleFrom dan interval aktif yang beririsan (B3). */
export interface RosterMember extends RosterEmployee {
  readonly eligibleFrom: string
  readonly periods: readonly ActivePeriod[]
}
export interface Roster {
  readonly members: readonly RosterMember[]
  /** Record per recordKey(employeeId, tanggal). */
  readonly records: ReadonlyMap<string, AttendanceRecord>
}
export const recordKey = (employeeId: string, date: string): string => `${employeeId}|${date}`

// ---- Error (B0 §10; pesan sama dengan mock) ---------------------------------------------------------------------

const DATE_MESSAGE = 'Gunakan format YYYY-MM-DD.'
const RANGE_MESSAGE = 'Tanggal di luar rentang data monitoring.'
const DIVISION_MESSAGE = 'Divisi tidak ditemukan.'

export const dateOutOfRange = (): ApiException =>
  new ApiException(422, { code: 'DATE_OUT_OF_RANGE', message: RANGE_MESSAGE, fields: { date: [RANGE_MESSAGE] } })
export const unknownDivision = (): ApiException =>
  new ApiException(422, { code: 'INVALID_DIVISION', message: DIVISION_MESSAGE, fields: { divisionId: [DIVISION_MESSAGE] } })
export const attendanceNotFound = (): ApiException =>
  new ApiException(404, { code: 'ATTENDANCE_NOT_FOUND', message: 'Data absensi tidak ditemukan.' })
export const photoNotFound = (): ApiException =>
  new ApiException(404, { code: 'PHOTO_NOT_FOUND', message: 'Foto bukti tidak tersedia.' })
export const monitoringUnavailable = (): ApiException =>
  new ApiException(503, { code: 'MONITORING_UNAVAILABLE', message: 'Layanan monitoring sedang tidak menjawab. Coba lagi nanti.' })

// ---- Query (B0 §4–5 #17–18) -------------------------------------------------------------------------------------

const LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

/** Tanggal kalender nyata 'YYYY-MM-DD': 2026-02-30 dan 2026-13-01 ditolak. */
export function isLocalDate(value: unknown): value is string {
  const match = typeof value === 'string' ? LOCAL_DATE.exec(value) : null
  if (!match) return false
  const date = new Date(0)
  date.setUTCFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return date.toISOString().slice(0, 10) === value
}

/** ID divisi kanonik (tanpa nol di depan), sehingga filter SQL dan filter roster memakai nilai yang sama. */
export const isDivisionId = (value: string): boolean => /^[1-9]\d{0,4}$/.test(value)

export interface MonitoringScope { readonly date: string; readonly divisionId?: string }
export type MonitoringSort = 'name' | 'nik' | 'checkedInAt'
export interface MonitoringQuery extends MonitoringScope {
  readonly page: number
  readonly pageSize: number
  readonly search: string
  readonly status?: AttendanceStatus
  readonly sortBy: MonitoringSort
  readonly direction: 'asc' | 'desc'
}

const STATUSES: readonly string[] = ['HADIR', 'TERLAMBAT', 'BELUM_ABSEN', 'TANPA_CATATAN'] satisfies AttendanceStatus[]
const SORTS: readonly string[] = ['name', 'nik', 'checkedInAt'] satisfies MonitoringSort[]

/** Pembaca query string Express (string, atau array bila key diulang → 422) dengan field error terkumpul. */
function reader(query: Readonly<Record<string, unknown>>, dateRequired: boolean) {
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
  const date = text('date', DATE_MESSAGE)
  if (!fields.date && (date === undefined ? dateRequired : !isLocalDate(date))) fields.date = [DATE_MESSAGE]
  const divisionId = text('divisionId', 'Divisi tidak valid.')
  if (divisionId !== undefined && (divisionId.length < 1 || divisionId.length > 40)) fields.divisionId = ['Divisi tidak valid.']
  /** Field tanggal salah → INVALID_DATE (seperti mock), field lain → VALIDATION_ERROR. */
  const done = (message: string): void => {
    if (fields.date) throw new ApiException(422, { code: 'INVALID_DATE', message, fields })
    if (Object.keys(fields).length) throw new ApiException(422, { code: 'VALIDATION_ERROR', message, fields })
  }
  return { fields, text, integer, done, date, divisionId }
}

/** Summary: `date` opsional (tanpa date = hari ini WIB dari asOf), `divisionId` opsional. Key lain diabaikan. */
export function parseSummaryQuery(query: Readonly<Record<string, unknown>> = {}): { readonly date?: string; readonly divisionId?: string } {
  const read = reader(query, false)
  read.done('Tanggal atau divisi tidak valid.')
  return { ...(read.date !== undefined && { date: read.date }), ...(read.divisionId !== undefined && { divisionId: read.divisionId }) }
}

/** List: date wajib, page 1–1000, pageSize 1–100, search ≤ 100, status, sortBy + direction berpasangan. */
export function parseMonitoringQuery(query: Readonly<Record<string, unknown>> = {}): MonitoringQuery {
  const read = reader(query, true)
  const page = read.integer('page', 1000, 1)
  const pageSize = read.integer('pageSize', 100, 10)
  const search = read.text('search', 'Pencarian maksimal 100 karakter.') ?? ''
  if (search.length > 100) read.fields.search = ['Pencarian maksimal 100 karakter.']
  const status = read.text('status', 'Status tidak valid.')
  if (status !== undefined && !STATUSES.includes(status)) read.fields.status = ['Status tidak valid.']
  const sortBy = read.text('sortBy', 'sortBy harus name, nik atau checkedInAt.')
  const direction = read.text('direction', 'direction harus asc atau desc.')
  if (sortBy !== undefined && !SORTS.includes(sortBy)) read.fields.sortBy = ['sortBy harus name, nik atau checkedInAt.']
  if (direction !== undefined && direction !== 'asc' && direction !== 'desc') read.fields.direction = ['direction harus asc atau desc.']
  if ((sortBy === undefined) !== (direction === undefined) && !read.fields.sortBy && !read.fields.direction) {
    read.fields[sortBy === undefined ? 'sortBy' : 'direction'] = ['sortBy dan direction harus dikirim berpasangan.']
  }
  read.done('Filter monitoring tidak valid.')
  return {
    date: read.date as string,
    ...(read.divisionId !== undefined && { divisionId: read.divisionId }),
    page, pageSize, search,
    ...(status !== undefined && { status: status as AttendanceStatus }),
    // Default B0 §5: jam absen terbaru lebih dulu.
    sortBy: (sortBy ?? 'checkedInAt') as MonitoringSort,
    direction: (direction ?? 'desc') as 'asc' | 'desc',
  }
}

/** `asOf` payload TCP harus ISO UTC dari Date.toISOString() api. */
export function parseAsOf(value: unknown): Date {
  const asOf = new Date(typeof value === 'string' ? value : Number.NaN)
  if (Number.isNaN(asOf.getTime()) || asOf.toISOString() !== value) {
    throw new ApiException(422, { code: 'VALIDATION_ERROR', message: 'Waktu server tidak valid.', fields: { asOf: ['Waktu server tidak valid.'] } })
  }
  return asOf
}

// ---- Rentang, roster, KPI dan tren ------------------------------------------------------------------------------

/** availableFrom = MIN(employees.eligible_from), tidak melewati hari ini; tanpa karyawan = hari ini. */
export function availableFrom(firstEligible: string | null, today: string): string {
  return firstEligible !== null && firstEligible < today ? firstEligible : today
}

/** Rentang sah B0 §9: availableFrom ≤ date ≤ hari ini WIB. */
export function assertDateInRange(date: string, from: string, today: string): void {
  if (date < from || date > today) throw dateOutOfRange()
}

/**
 * Roster tanggal D: anggota eligible pada D (termasuk soft delete) dengan klasifikasi B4. LIBUR, FUTURE dan
 * INELIGIBLE tidak masuk penyebut dan bukan baris; RECORDED, UNRECORDED dan CLOSED_TODAY menjadi baris.
 */
export function rosterRows(roster: Roster, scope: MonitoringScope, asOf: Date): RosterRow[] {
  const rows: RosterRow[] = []
  for (const member of roster.members) {
    if (scope.divisionId !== undefined && member.division.id !== scope.divisionId) continue
    const day = classifyDay({
      date: scope.date, now: asOf,
      eligible: isEligible(scope.date, member.eligibleFrom, member.periods),
      record: roster.records.get(recordKey(member.id, scope.date)) ?? null,
    })
    if (isHistoryDay(day)) rows.push({ employee: { id: member.id, nik: member.nik, division: member.division }, day })
  }
  return rows
}

/**
 * metrics.ts count: checkedIn = onTime (HADIR) + late (TERLAMBAT); pending hanya BELUM_ABSEN (hari ini sebelum
 * 17:00 WIB); TANPA_CATATAN → noRecord; CLOSED_TODAY → closedWithoutRecord; eligible = jumlah keempatnya.
 */
export function countDays(days: readonly AttendanceDay[]): DayCounts {
  let onTime = 0, late = 0, pending = 0, noRecord = 0, closedWithoutRecord = 0
  for (const day of days) {
    if (day.kind === 'RECORDED') {
      if (day.record.status === 'HADIR') onTime++
      else late++
    } else if (day.kind === 'UNRECORDED') {
      if (day.status === 'BELUM_ABSEN') pending++
      else noRecord++
    } else if (day.kind === 'CLOSED_TODAY') closedWithoutRecord++
  }
  const checkedIn = onTime + late
  return {
    eligible: checkedIn + pending + noRecord + closedWithoutRecord,
    checkedIn, onTime, late, pending, noRecord, closedWithoutRecord,
    punctualityPct: checkedIn ? 100 * onTime / checkedIn : null,
  }
}

const TREND_DAYS = 7

/** Maksimal 7 hari kerja Senin–Jumat yang berakhir di `date`, terlama dahulu, tidak sebelum availableFrom. */
export function trendDates(date: string, from: string): string[] {
  const dates: string[] = []
  for (let day = date; dates.length < TREND_DAYS && day >= from; day = addDays(day, -1)) {
    if (isWorkday(day)) dates.unshift(day)
  }
  return dates
}

/** KPI dan tren dari roster penuh scope (date, divisionId), sebelum search, status, sort dan pagination tabel. */
export function dashboardSummary(roster: Roster, scope: MonitoringScope, asOf: Date, from: string): DashboardSummary {
  const counts = (date: string): DayCounts => countDays(rosterRows(roster, { ...scope, date }, asOf).map(row => row.day))
  const trend = trendDates(scope.date, from).map(date => {
    const { onTime, late } = counts(date)
    return { date, onTime, late }
  })
  return {
    date: scope.date,
    ...(scope.divisionId !== undefined && { divisionId: scope.divisionId }),
    asOf: asOf.toISOString(),
    ...counts(scope.date),
    trend,
    availableFrom: from,
  }
}

// ---- Tabel monitoring (api, sesudah nama dari helper B3) ---------------------------------------------------------

const checkedInMs = (row: MonitoringRow): number | null => (row.day.kind === 'RECORDED' ? Date.parse(row.day.record.checkedInAt) : null)

/**
 * Status → search (nama, NIK) → sort → paginate atas seluruh roster scope (B0 §4). checkedInAt: baris tanpa jam
 * selalu terakhir di kedua arah. Nama/NIK memakai collator numerik B0. Tie-breaker NIK lalu id, sehingga halaman
 * 10 + 7 dan permintaan ekspor lintas halaman tidak tumpang tindih.
 */
export function monitoringPage(rows: readonly MonitoringRow[], query: MonitoringQuery): Page<MonitoringRow> {
  const search = query.search.trim().toLocaleLowerCase('id-ID')
  const sign = query.direction === 'asc' ? 1 : -1
  const order = (a: MonitoringRow, b: MonitoringRow): number => {
    if (query.sortBy !== 'checkedInAt') return sign * collator.compare(a.employee[query.sortBy], b.employee[query.sortBy])
    const left = checkedInMs(a)
    const right = checkedInMs(b)
    if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1
    return sign * (left - right)
  }
  const matches = rows
    .filter(row => (!query.status || dayStatus(row.day) === query.status)
      && (!search || [row.employee.name, row.employee.nik].some(value => value.toLocaleLowerCase('id-ID').includes(search))))
    .sort((a, b) => order(a, b) || collator.compare(a.employee.nik, b.employee.nik) || compareIds(a.employee.id, b.employee.id))
  return paginate(matches, query.page, query.pageSize)
}

// ---- Error TCP (B0 §2) -------------------------------------------------------------------------------------------

/** Balasan error Monitoring: { status, code, message, fields? }. */
interface RemoteError {
  readonly status: number
  readonly code: string
  readonly message: string
  readonly fields?: Readonly<Record<string, readonly string[]>>
}

function isRemoteError(value: unknown): value is RemoteError {
  if (typeof value !== 'object' || value === null) return false
  const { status, code, message, fields } = value as Record<string, unknown>
  const validFields = fields === undefined || (typeof fields === 'object' && fields !== null && !Array.isArray(fields)
    && Object.values(fields).every(list => Array.isArray(list) && list.every(item => typeof item === 'string')))
  return Number.isInteger(status) && typeof code === 'string' && typeof message === 'string' && validFields
}

/**
 * Kegagalan ClientProxy.send → error HTTP. Error 4xx dari Monitoring diteruskan apa adanya. Kegagalan transport
 * (koneksi ditolak atau putus, timeout 3 detik) → 503 MONITORING_UNAVAILABLE, tanpa fallback atau angka nol.
 * Balasan gagal lain dari Monitoring → error biasa, yang menjadi 500 INTERNAL_ERROR di ApiExceptionFilter.
 */
export function remoteFailure(error: unknown): Error {
  if (error instanceof Error) return monitoringUnavailable()
  if (isRemoteError(error) && error.status >= 400 && error.status < 500) {
    return new ApiException(error.status, { code: error.code, message: error.message, ...(error.fields && { fields: error.fields }) })
  }
  return Object.assign(new Error('Monitoring gagal memproses permintaan.'), { code: 'MONITORING_FAILED' })
}
