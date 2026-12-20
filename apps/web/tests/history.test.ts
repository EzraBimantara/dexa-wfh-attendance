// S3A: Riwayat (attendance.history, recap, CSV) and the own profile photo (employees.updateOwnPhoto).
// A few high-value checks only: filter/sort before pagination, the recap without records, the
// export across pages and its escaping, the 2 MB photo limit and account isolation.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { crc32, deflateSync } from 'node:zlib'
import { createMockClient } from '../src/api/mock'
import { mockCredentials } from '../src/api/mock/auth'
import { STORAGE_KEY } from '../src/api/mock/store'
import type { StoragePort } from '../src/api/mock/store'
import { ApiError } from '../src/api/errors'
import { HISTORY_PAGE_SIZE, queryHistory, totalLateMinutes } from '../src/lib/attendance/history'
import { attendanceMetrics } from '../src/lib/attendance/metrics'
import { formatPercent } from '../src/lib/date-time/format'
import { instantMs } from '../src/lib/date-time/wib'
import { PROFILE_PHOTO_MAX_BYTES } from '../src/lib/files/evidence'
import { csvCell, csvFileName, historyCsv } from '../src/features/employee-history/csv'
import { historyFilter, readHistoryParams } from '../src/features/employee-history/history-params'
import type { AttendanceDay, AttendanceRecord, HistoryFilter, Instant, LocalDate } from '../src/types'

class MemoryStorage implements StoragePort {
  values = new Map<string, string>()
  getItem(key: string) { return this.values.get(key) ?? null }
  setItem(key: string, value: string) { this.values.set(key, value) }
}

// DEV mock, ON_TIME preset (Friday 2026-12-18 07:30 WIB), no latency and no simulated failure.
async function signedIn(as: 'nadia' | 'fajar' = 'nadia') {
  const storage = new MemoryStorage()
  const api = createMockClient({
    dev: true, storage, random: () => 0.5, delay: () => Promise.resolve(),
    clockSources: { wallNow: () => instantMs('2026-12-18T07:30:00+07:00'), monotonicNow: () => 0 },
  })
  if (as === 'nadia') await api.demo!.login('EMPLOYEE')
  else await api.auth.login({ email: 'fajar.hidayat@dexa.example', password: mockCredentials.employee.password })
  return { api, storage }
}

async function apiError(promise: Promise<unknown>, status: number, code: string) {
  const error = await promise.then(() => assert.fail('expected a rejection'), (reason: unknown) => reason)
  assert.ok(error instanceof ApiError, String(error))
  assert.equal(error.status, status)
  assert.equal(error.code, code)
}

function record(date: LocalDate, time: string, lateMinutes: number, locationLabel: string | null = 'Lokasi perangkat'): AttendanceRecord {
  const base = { id: `EMP-001:${date}`, employeeId: 'EMP-001', date, checkedInAt: `${date}T${time}+07:00` as Instant, locationLabel }
  return lateMinutes ? { ...base, status: 'TERLAMBAT', lateMinutes } : { ...base, status: 'HADIR', lateMinutes: 0 }
}
const recorded = (date: LocalDate, time: string, late: number, label?: string | null): AttendanceDay =>
  ({ date, kind: 'RECORDED', record: record(date, time, late, label) })
const missing = (date: LocalDate): AttendanceDay => ({ date, kind: 'UNRECORDED', status: 'TANPA_CATATAN' })

// 1–12 Dec 2026 working days (weekends are LIBUR and never rows).
const DAYS: AttendanceDay[] = [
  recorded('2026-12-01', '07:40:00', 0), recorded('2026-12-02', '08:20:00', 20), missing('2026-12-03'),
  recorded('2026-12-04', '08:05:00', 5), { date: '2026-12-05', kind: 'LIBUR' }, { date: '2026-12-06', kind: 'LIBUR' },
  recorded('2026-12-07', '08:20:00', 20), recorded('2026-12-08', '07:55:00', 0), missing('2026-12-09'),
  recorded('2026-12-10', '09:00:00', 60), recorded('2026-12-11', '07:30:00', 0),
]
const filter = (change: Partial<HistoryFilter> = {}): HistoryFilter => ({ month: '2026-12', page: 1, pageSize: HISTORY_PAGE_SIZE, ...change })

describe('history query: filter, then sort, then paginate', () => {
  test('status filter and "Paling terlambat" apply to the whole month before the page is cut', () => {
    const late = filter({ status: 'TERLAMBAT', sort: { field: 'lateMinutes', direction: 'desc' }, pageSize: 2 })
    const first = queryHistory(DAYS, late)
    const second = queryHistory(DAYS, { ...late, page: 2 })
    assert.equal(first.totalItems, 4)
    // Ties (20 minutes on 2 and 7 Dec) fall back to the newest date.
    assert.deepEqual([...first.items, ...second.items].map(day => day.date), ['2026-12-10', '2026-12-07', '2026-12-02', '2026-12-04'])
    assert.equal(queryHistory(DAYS, { ...late, page: 9 }).page, 2, 'a page past the end is clamped')
  })

  test('rows are eligible working days only; search matches date, status, time and location', () => {
    assert.equal(queryHistory(DAYS, filter({ pageSize: 100 })).totalItems, 9)
    assert.deepEqual(queryHistory(DAYS, filter({ search: '10/12/2026' })).items.map(day => day.date), ['2026-12-10'])
    assert.equal(queryHistory(DAYS, filter({ search: 'tidak ada catatan' })).totalItems, 2)
    assert.deepEqual(queryHistory(DAYS, filter({ search: '07:30' })).items.map(day => day.date), ['2026-12-11'])
    assert.equal(queryHistory(DAYS, filter({ search: 'lokasi perangkat' })).totalItems, 7)
  })

  test('a month without any record: zeros, an em dash for punctuality and no invented rows', () => {
    const empty = DAYS.map(day => (day.kind === 'RECORDED' ? missing(day.date) : day))
    const breakdown = attendanceMetrics.monthlyBreakdown('EMP-001', '2026-12', empty)
    assert.equal(breakdown.checkedIn, 0)
    assert.equal(breakdown.noRecord, 9)
    assert.equal(breakdown.punctualityPct, null)
    assert.equal(formatPercent(breakdown.punctualityPct), '—')
    assert.equal(totalLateMinutes(empty), 0)
    assert.equal(queryHistory(empty, filter({ status: 'HADIR' })).totalItems, 0)
  })

  test('URL params: unknown values fall back to defaults; a filter keeps the month', () => {
    const params = readHistoryParams(new URLSearchParams('month=2026-13&status=ALPHA&sort=x&page=-2&q=%20abc%20'))
    assert.deepEqual(params, { month: null, search: 'abc', status: '', sort: 'terbaru', page: 1 })
    const late = readHistoryParams(new URLSearchParams('status=TERLAMBAT&sort=terlambat&page=2'))
    assert.deepEqual(historyFilter('2026-12', late), {
      month: '2026-12', page: 2, pageSize: HISTORY_PAGE_SIZE, status: 'TERLAMBAT', sort: { field: 'lateMinutes', direction: 'desc' },
    })
  })
})

describe('CSV export', () => {
  test('UTF-8 BOM, CRLF, every cell quoted, formulas neutralised, no photo column', () => {
    const csv = historyCsv([recorded('2026-12-02', '08:20:00', 20, '=HYPERLINK("x")'), missing('2026-12-03')])
    assert.ok(csv.startsWith('\uFEFF"Tanggal","Jam masuk (WIB)","Lokasi","Status","Terlambat (menit)"\r\n'))
    assert.ok(csv.includes('"2026-12-02","08:20","\'=HYPERLINK(""x"")","Terlambat 20 menit","20"\r\n'))
    assert.ok(csv.endsWith('"2026-12-03","","","Tidak ada catatan",""\r\n'))
    assert.ok(!/foto|photo/i.test(csv))
    for (const risky of ['+1', '-1', '@a', '\tx']) assert.ok(csvCell(risky).startsWith('"\''), risky)
    assert.equal(csvFileName('DX/2026 001', '2026-12'), 'Riwayat-DX_2026_001-2026-12.csv')
  })

  test('the export request returns every filtered row in sort order, across table pages', async () => {
    const { api } = await signedIn()
    const params = readHistoryParams(new URLSearchParams('sort=terlama'))
    const all = await api.attendance.history(historyFilter('2026-12', params, 1, 100))
    assert.ok(all.totalItems > HISTORY_PAGE_SIZE, 'the seed spans more than one table page')
    const pages = []
    for (let page = 1; (page - 1) * HISTORY_PAGE_SIZE < all.totalItems; page++) {
      pages.push(...(await api.attendance.history(historyFilter('2026-12', params, page))).items)
    }
    assert.deepEqual(all.items.map(day => day.date), pages.map(day => day.date))
    assert.deepEqual(all.items.map(day => day.date), [...all.items.map(day => day.date)].sort())
    assert.equal(historyCsv(all.items).trimEnd().split('\r\n').length, all.totalItems + 1)
    await apiError(api.attendance.history({ month: '2026-13', page: 1, pageSize: 8 }), 422, 'INVALID_MONTH')
    await apiError(api.attendance.history({ month: '2026-12', page: 1, pageSize: 101 }), 422, 'VALIDATION_ERROR')
  })
})

// A complete 1×1 RGB PNG; `pad` appends bytes after IEND to reach a given size.
function png(pad = 0): Uint8Array {
  const be32 = (value: number) => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]
  const chunk = (type: string, data: Uint8Array) => {
    const body = Uint8Array.from([...Array.from(type, char => char.charCodeAt(0)), ...data])
    return [...be32(data.length), ...body, ...be32(crc32(body))]
  }
  const bytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', Uint8Array.from([...be32(1), ...be32(1), 8, 2, 0, 0, 0])),
    ...chunk('IDAT', deflateSync(Uint8Array.from([0, 0xe1, 0x1d, 0x48]))), ...chunk('IEND', new Uint8Array())])
  const out = new Uint8Array(bytes.length + pad)
  out.set(bytes)
  return out
}

describe('employees.updateOwnPhoto', () => {
  test('2 MB limit (413), content check (422), then a valid photo reaches self and the session only', async () => {
    const { api, storage } = await signedIn()
    const big = png(PROFILE_PHOTO_MAX_BYTES)
    await apiError(api.employees.updateOwnPhoto(new File([big], 'besar.png', { type: 'image/png' })), 413, 'PHOTO_TOO_LARGE')
    await apiError(api.employees.updateOwnPhoto(new File(['bukan gambar'], 'foto.png', { type: 'image/png' })), 422, 'INVALID_PHOTO')
    assert.equal((await api.employees.self()).avatarUrl, null, 'a rejected photo changes nothing')

    const saved = await api.employees.updateOwnPhoto(new File([png()], 'foto.png', { type: 'image/png' }))
    assert.match(saved.avatarUrl ?? '', /^blob:/)
    assert.equal((await api.employees.self()).avatarUrl, saved.avatarUrl)
    assert.equal((await api.auth.me()).avatarUrl, saved.avatarUrl, 'the session identity follows without a new login')
    const persisted = storage.getItem(STORAGE_KEY) ?? ''
    assert.ok(!persisted.includes('blob:') && !persisted.includes('base64'), 'nothing of the photo reaches localStorage')
  })

  test('account isolation: another employee sees neither the photo nor the other history', async () => {
    const nadia = await signedIn()
    await nadia.api.employees.updateOwnPhoto(new File([png()], 'foto.png', { type: 'image/png' }))
    const fajar = await signedIn('fajar')
    assert.equal((await fajar.api.employees.self()).avatarUrl, null)
    const rows = await fajar.api.attendance.history(filter({ pageSize: 100 }))
    assert.ok(rows.items.every(day => day.kind !== 'RECORDED' || day.record.employeeId === 'EMP-014'))
    await nadia.api.auth.logout()
    await nadia.api.auth.login({ email: 'fajar.hidayat@dexa.example', password: mockCredentials.employee.password })
    assert.equal((await nadia.api.employees.self()).avatarUrl, null, 'same tab, other account: no photo carried over')
    await nadia.api.demo!.login('ADMIN_HRD')
    await apiError(nadia.api.employees.updateOwnPhoto(new File([png()], 'foto.png', { type: 'image/png' })), 403, 'FORBIDDEN')
  })
})
