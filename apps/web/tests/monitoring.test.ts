// S3B: HRD monitoring over the mock adapter. A few deterministic checks for what earlier slices
// did not cover: global vs table filters, export across pages, past-date and after-close rows,
// zero denominators, missing evidence and access to the photo.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { crc32, deflateSync } from 'node:zlib'
import { createMockClient } from '../src/api/mock'
import type { StoragePort } from '../src/api/mock/store'
import { ApiError } from '../src/api/errors'
import { formatPercent } from '../src/lib/date-time/format'
import { instantMs } from '../src/lib/date-time/wib'
import { monitoringCsv, monitoringCsvName } from '../src/features/monitoring/csv'
import {
  MONITORING_EXPORT_PAGE_SIZE, MONITORING_PAGE_SIZE, monitoringFilter, readMonitoringParams,
} from '../src/features/monitoring/monitoring-params'
import type { AttendanceStatus, DemoScenario, MonitoringFilter, MonitoringRow } from '../src/types'

class MemoryStorage implements StoragePort {
  values = new Map<string, string>()
  getItem(key: string) { return this.values.get(key) ?? null }
  setItem(key: string, value: string) { this.values.set(key, value) }
}

const TODAY = '2026-12-18'

// DEV mock on a frozen preset clock (Friday 2026-12-18), no latency and no simulated failure.
async function client(scenario: DemoScenario = 'LATE') {
  const api = createMockClient({
    dev: true, storage: new MemoryStorage(), random: () => 0.5, delay: () => Promise.resolve(),
    clockSources: { wallNow: () => instantMs('2026-12-18T07:30:00+07:00'), monotonicNow: () => 0 },
  })
  if (scenario !== 'ON_TIME') await api.demo!.setScenario(scenario)
  return api
}
async function hrd(scenario: DemoScenario = 'LATE') {
  const api = await client(scenario)
  await api.demo!.login('ADMIN_HRD')
  return api
}

async function apiError(promise: Promise<unknown>, status: number, code: string) {
  const error = await promise.then(() => assert.fail('expected a rejection'), (reason: unknown) => reason)
  assert.ok(error instanceof ApiError, String(error))
  assert.equal(error.status, status)
  assert.equal(error.code, code)
}

const all = (change: Partial<MonitoringFilter> = {}): MonitoringFilter => ({ date: TODAY, page: 1, pageSize: 100, ...change })
const time = (row: MonitoringRow) => (row.day.kind === 'RECORDED' ? row.day.record.checkedInAt.slice(11, 16) : null)
const counts = ({ eligible, checkedIn, onTime, late, pending, noRecord, closedWithoutRecord }: Record<string, unknown>) =>
  ({ eligible, checkedIn, onTime, late, pending, noRecord, closedWithoutRecord })

function png(): Uint8Array {
  const be32 = (value: number) => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]
  const chunk = (type: string, data: Uint8Array) => {
    const body = Uint8Array.from([...Array.from(type, char => char.charCodeAt(0)), ...data])
    return [...be32(data.length), ...body, ...be32(crc32(body))]
  }
  return Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', Uint8Array.from([...be32(1), ...be32(1), 8, 2, 0, 0, 0])),
    ...chunk('IDAT', deflateSync(Uint8Array.from([0, 0xe1, 0x1d, 0x48]))), ...chunk('IEND', new Uint8Array())])
}

describe('monitoring summary and list', () => {
  test('summary reconciles the whole roster and takes today from the server clock', async () => {
    const api = await hrd('LATE')
    const summary = await api.monitoring.summary({})
    assert.equal(summary.date, TODAY)
    assert.equal(summary.availableFrom, '2026-12-05')
    assert.deepEqual(counts({ ...summary }), { eligible: 17, checkedIn: 12, onTime: 10, late: 2, pending: 5, noRecord: 0, closedWithoutRecord: 0 })
    assert.equal(formatPercent(summary.punctualityPct), '83,3%')
    // Seven working days up to the selected date, oldest first; weekends are skipped.
    assert.deepEqual(summary.trend.map(point => point.date),
      ['2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', TODAY])
    assert.deepEqual(summary.trend.at(-1), { date: TODAY, onTime: 10, late: 2 })
    assert.deepEqual(await api.monitoring.summary({ date: TODAY }), summary, 'an explicit today equals the default')
  })

  test('date and division are global; search, status, order and page only change the table', async () => {
    const api = await hrd('LATE')
    const before = await api.monitoring.summary({})
    const it = await api.monitoring.summary({ divisionId: 'IT' })
    assert.equal(it.eligible, 4)
    assert.notDeepEqual(it.trend, before.trend)
    const itRows = await api.monitoring.list(all({ divisionId: 'IT' }))
    assert.equal(itRows.totalItems, 4)
    assert.ok(itRows.items.every(row => row.employee.division.id === 'IT'))

    assert.deepEqual((await api.monitoring.list(all({ search: '  emp-001 ' }))).items.map(row => row.employee.nik), ['EMP-001'])
    assert.equal((await api.monitoring.list(all({ search: 'NADIA' }))).totalItems, 1)
    const status = async (value: AttendanceStatus) => (await api.monitoring.list(all({ status: value }))).totalItems
    assert.deepEqual([await status('HADIR'), await status('TERLAMBAT'), await status('BELUM_ABSEN'), await status('TANPA_CATATAN')], [10, 2, 5, 0])
    assert.deepEqual(await api.monitoring.summary({}), before, 'table filters never reach the summary')

    // Absen terbaru / terawal: empty times last in both directions, NIK breaks ties.
    const newest = (await api.monitoring.list(all())).items
    assert.deepEqual(newest.slice(0, 3).map(row => [row.employee.nik, time(row)]), [['EMP-012', '08:10'], ['EMP-013', '08:10'], ['EMP-002', '07:00']])
    assert.deepEqual(newest.slice(-5).map(row => [row.employee.nik, time(row)]),
      [['EMP-001', null], ['EMP-014', null], ['EMP-015', null], ['EMP-016', null], ['EMP-017', null]])
    const oldest = (await api.monitoring.list(all({ sort: { field: 'checkedInAt', direction: 'asc' } }))).items
    assert.deepEqual(oldest.slice(0, 2).map(row => row.employee.nik), ['EMP-002', 'EMP-003'])
    assert.deepEqual(oldest.slice(10, 12).map(row => time(row)), ['08:10', '08:10'])
    assert.ok(oldest.slice(-5).every(row => time(row) === null))
  })

  test('export collects every filtered page in table order, without evidence', async () => {
    const api = await hrd('LATE')
    const params = readMonitoringParams(new URLSearchParams('sort=terawal&page=2'))
    const filter = monitoringFilter(TODAY, undefined, params)
    assert.deepEqual([filter.page, filter.pageSize, filter.sort], [2, MONITORING_PAGE_SIZE, { field: 'checkedInAt', direction: 'asc' }])
    const first = await api.monitoring.list({ ...filter, page: 1 })
    const second = await api.monitoring.list(filter)
    assert.deepEqual([first.items.length, second.items.length, second.totalItems], [10, 7, 17])
    const everything = await api.monitoring.list(monitoringFilter(TODAY, undefined, params, 1, MONITORING_EXPORT_PAGE_SIZE))
    assert.deepEqual([...first.items, ...second.items].map(row => row.employee.id), everything.items.map(row => row.employee.id))

    const text = monitoringCsv(everything.items)
    const lines = text.replace(/^\uFEFF/, '').trimEnd().split('\r\n')
    assert.equal(lines.length, 18)
    assert.equal(lines[0], '"Tanggal","NIK","Nama","Divisi","Waktu absen (WIB)","Status","Terlambat (menit)","Lokasi"')
    assert.equal(lines[1], '"2026-12-18","EMP-002","Arya Pratama","IT","07:00","Hadir","0",""')
    assert.ok(lines.at(-1)?.includes('"Belum absen"'))
    assert.ok(!/latitude|longitude|blob:|data:image|base64/i.test(text))
    assert.equal(monitoringCsvName(TODAY, { code: 'IT' }), 'Monitoring-2026-12-18-IT.csv')

    // Unknown URL values fall back to the defaults instead of reaching the API.
    assert.deepEqual(readMonitoringParams(new URLSearchParams('date=2026-02-30&division=../x&status=IZIN&sort=x&page=0')),
      { date: null, division: null, search: '', status: '', sort: 'terbaru', page: 1 })
  })

  test('a past workday shows Tidak ada catatan; from 17.00 empty rows are closed, never pending', async () => {
    const api = await hrd('LATE')
    const past = await api.monitoring.summary({ date: '2026-12-17' })
    assert.deepEqual(counts({ ...past }), { eligible: 17, checkedIn: 14, onTime: 10, late: 4, pending: 0, noRecord: 3, closedWithoutRecord: 0 })
    assert.equal((await api.monitoring.list(all({ date: '2026-12-17', status: 'TANPA_CATATAN' }))).totalItems, 3)
    assert.equal((await api.monitoring.list(all({ date: '2026-12-17', status: 'BELUM_ABSEN' }))).totalItems, 0)

    const closed = await hrd('CLOSED')
    const summary = await closed.monitoring.summary({})
    assert.deepEqual(counts({ ...summary }), { eligible: 17, checkedIn: 12, onTime: 10, late: 2, pending: 0, noRecord: 0, closedWithoutRecord: 5 })
    const rows = await closed.monitoring.list(all())
    assert.equal(rows.totalItems, 17, 'closed rows stay visible under Semua')
    assert.equal(rows.items.filter(row => row.day.kind === 'CLOSED_TODAY').length, 5)
    assert.equal((await closed.monitoring.list(all({ status: 'BELUM_ABSEN' }))).totalItems, 0)
  })

  test('zero denominators: a weekend has no roster, before opening punctuality is a dash', async () => {
    const weekend = await hrd('WEEKEND')
    const saturday = await weekend.monitoring.summary({})
    assert.equal(saturday.date, '2026-12-19')
    assert.deepEqual([saturday.eligible, saturday.checkedIn, saturday.punctualityPct], [0, 0, null])
    assert.equal(formatPercent(saturday.punctualityPct), '—')
    assert.equal(saturday.trend.length, 7)
    assert.equal(saturday.trend.at(-1)?.date, TODAY)
    assert.equal((await weekend.monitoring.list(all({ date: saturday.date }))).totalItems, 0)

    const early = await hrd('BEFORE_OPEN')
    const morning = await early.monitoring.summary({})
    assert.deepEqual([morning.eligible, morning.checkedIn, morning.pending, morning.punctualityPct], [17, 0, 17, null])
    // The first seeded week has fewer than seven working days before it: no invented points.
    assert.deepEqual((await early.monitoring.summary({ date: '2026-12-09' })).trend.map(point => point.date),
      ['2026-12-07', '2026-12-08', '2026-12-09'])
  })

  test('scope validation: range, date format, division and page size', async () => {
    const api = await hrd('LATE')
    await apiError(api.monitoring.summary({ date: '2026-12-04' }), 422, 'DATE_OUT_OF_RANGE')
    await apiError(api.monitoring.summary({ date: '2026-12-19' }), 422, 'DATE_OUT_OF_RANGE')
    await apiError(api.monitoring.summary({ date: '2026-02-30' }), 422, 'INVALID_DATE')
    await apiError(api.monitoring.list(all({ divisionId: 'XX' })), 422, 'INVALID_DIVISION')
    await apiError(api.monitoring.list(all({ pageSize: 101 })), 422, 'VALIDATION_ERROR')
    assert.deepEqual((await api.employees.divisions()).map(division => division.code), ['IT', 'HR', 'FINANCE', 'OPERATIONS', 'QA', 'RND'])
  })
})

describe('monitoring evidence and access', () => {
  test('HRD reads the submitted photo; seeds have none; employees and guests are refused', async () => {
    const api = await client('ON_TIME')
    await api.demo!.login('EMPLOYEE')
    const photo = new File([png()], 'bukti.png', { type: 'image/png' })
    const location = { latitude: -6.2, longitude: 106.8, accuracyMeters: 12, capturedAt: '2026-12-18T07:29:50+07:00' }
    const record = await api.attendance.submit({ photo, location, idempotencyKey: 'monitoring-test-key-0001' })
    for (const call of [() => api.monitoring.summary({}), () => api.monitoring.list(all()), () => api.monitoring.detail(record.id),
      () => api.monitoring.photo(record.id), () => api.employees.divisions()]) {
      await apiError(call(), 403, 'FORBIDDEN')
    }
    const receipt = JSON.stringify(await api.attendance.receipt(record.id))
    assert.ok(!/latitude|longitude|photo|blob:/i.test(receipt), 'the employee receipt is metadata only')
    await api.auth.logout()
    await apiError(api.monitoring.photo(record.id), 401, 'UNAUTHENTICATED')

    await api.demo!.login('ADMIN_HRD')
    const found = await api.monitoring.list(all({ search: 'EMP-001' }))
    assert.equal(found.totalItems, 1)
    assert.equal(found.items[0]?.day.kind === 'RECORDED' && found.items[0].day.record.id, record.id)
    const summary = await api.monitoring.summary({})
    assert.deepEqual([summary.checkedIn, summary.onTime, summary.pending], [11, 11, 6])
    const detail = await api.monitoring.detail(record.id)
    assert.deepEqual([detail.photoAvailable, detail.location, detail.record], [true, location, record])
    const blob = await api.monitoring.photo(record.id)
    assert.equal(blob.type, 'image/png')
    assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), new Uint8Array(await photo.arrayBuffer()))

    const seed = await api.monitoring.detail('EMP-002:2026-12-18')
    assert.deepEqual([seed.photoAvailable, seed.location], [false, null])
    await apiError(api.monitoring.photo('EMP-002:2026-12-18'), 404, 'PHOTO_NOT_FOUND')
    await apiError(api.monitoring.detail('tidak-ada'), 404, 'ATTENDANCE_NOT_FOUND')
  })
})
