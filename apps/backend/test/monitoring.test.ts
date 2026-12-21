import { Logger } from '@nestjs/common'
import { RpcException, type ClientProxy } from '@nestjs/microservices'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { TimeoutError, of, throwError, type Observable } from 'rxjs'
import type { DataSource } from 'typeorm'
import {
  classifyDay, isEligible, monthDates, parseHistoryQuery, queryHistory, type AttendanceRecord,
} from '../src/attendance/attendance-rules'
import { ApiException, errorResponse } from '../src/common/errors'
import { atWib, lateMinutes } from '../src/common/wib'
import { employeeNotFound } from '../src/employees/employee-rules'
import type { EmployeesService } from '../src/employees/employees.service'
import { MonitoringClientService } from '../src/monitoring/monitoring-client.service'
import {
  assertDateInRange, availableFrom, countDays, dashboardSummary, isLocalDate, monitoringPage, parseMonitoringQuery,
  parseSummaryQuery, recordKey, remoteFailure, rosterRows,
  type MonitoringRow, type Roster, type RosterMember, type RosterRow,
} from '../src/monitoring/monitoring-rules'
import { MonitoringController } from '../src/monitoring/monitoring.module'
import { MonitoringService } from '../src/monitoring/monitoring.service'

// Log error disengaja (500) tidak perlu tampil di output test.
Logger.overrideLogger(false)

type Rejection = { status: number; code: string; message: string; fields?: Readonly<Record<string, readonly string[]>> }

function rejection(run: () => unknown): Rejection {
  try {
    run()
  } catch (error) {
    assert.ok(error instanceof ApiException, String(error))
    return { status: error.getStatus(), code: error.body.code, message: error.body.message, ...(error.body.fields && { fields: error.body.fields }) }
  }
  assert.fail('tidak ditolak')
}

async function rejected(run: () => Promise<unknown>): Promise<Rejection> {
  try {
    await run()
  } catch (error) {
    assert.ok(error instanceof ApiException, String(error))
    return { status: error.getStatus(), code: error.body.code, message: error.body.message, ...(error.body.fields && { fields: error.body.fields }) }
  }
  assert.fail('tidak ditolak')
}

// ---- Fixture sintetis: 17 karyawan eligible, 3 divisi, Senin 2026-12-21 --------------------------------------------

const D = '2026-12-21'
const FROM = '2026-11-02'
const divisions = [
  { id: '1', code: 'ENG', name: 'Engineering' }, { id: '2', code: 'FIN', name: 'Finance' }, { id: '3', code: 'OPS', name: 'Operations' },
] as const
const names = ['Ayu', 'Bima', 'Citra', 'Dewi', 'Eko', 'Fajar', 'Gita', 'Hadi', 'Indah', 'Joko', 'Kartika', 'Lukman', 'Maya', 'Nanda', 'Oki', 'Putri', 'Rina']
// 1–10 tepat waktu (9 dan 10 jam sama → tie-breaker NIK), 11 dan 12 terlambat, 13–17 belum absen.
const times = ['07:01:00', '07:02:00', '07:03:00', '07:04:00', '07:05:00', '07:06:00', '07:07:00', '07:08:00', '07:30:00', '07:30:00', '08:05:00', '08:20:30']

function member(n: number, overrides: Partial<RosterMember> = {}): RosterMember {
  return {
    id: String(n), nik: `EMP-${n}`, division: divisions[(n - 1) % 3] as RosterMember['division'],
    eligibleFrom: FROM, periods: [{ activeFrom: FROM, activeTo: null }], ...overrides,
  }
}

function record(n: number, date: string, time: string): AttendanceRecord {
  const at = atWib(date, time)
  const late = lateMinutes(at)
  const base = { id: `${date.replaceAll('-', '')}${String(n).padStart(2, '0')}`, employeeId: String(n), date, checkedInAt: at.toISOString(), locationLabel: 'Lokasi perangkat' }
  return late ? { ...base, status: 'TERLAMBAT', lateMinutes: late } : { ...base, status: 'HADIR', lateMinutes: 0 }
}

function roster(members: readonly RosterMember[], records: readonly AttendanceRecord[]): Roster {
  return { members, records: new Map(records.map(item => [recordKey(item.employeeId, item.date), item])) }
}

const members = Array.from({ length: 17 }, (_, index) => member(index + 1))
const todayRecords = times.map((time, index) => record(index + 1, D, time))
// Jumat 12-18: 3 tepat waktu + 1 terlambat; 12-17 hari nol; 11-30 dan 12-01 untuk tren lintas bulan.
const pastRecords = [
  record(1, '2026-12-18', '07:10:00'), record(2, '2026-12-18', '07:20:00'), record(3, '2026-12-18', '07:40:00'), record(4, '2026-12-18', '08:15:00'),
  record(5, '2026-11-30', '07:00:00'), record(6, '2026-11-30', '07:50:00'), record(7, '2026-12-01', '09:00:00'),
]
const fixture = roster(members, [...todayRecords, ...pastRecords])
const beforeClose = atWib(D, '10:00:00')

function named(rows: readonly RosterRow[]): MonitoringRow[] {
  return rows.map(row => ({ employee: { ...row.employee, name: names[Number(row.employee.id) - 1] as string, avatarUrl: null }, day: row.day }))
}

// ---- KPI ----------------------------------------------------------------------------------------------------------

test('KPI hari ini sebelum 17:00: 17 eligible, 12 absen (10 + 2), 5 pending, ketepatan 83,3%', () => {
  const summary = dashboardSummary(fixture, { date: D }, beforeClose, FROM)
  assert.deepEqual(Object.keys(summary), [
    'date', 'asOf', 'eligible', 'checkedIn', 'onTime', 'late', 'pending', 'noRecord', 'closedWithoutRecord', 'punctualityPct', 'trend', 'availableFrom',
  ])
  assert.deepEqual({ ...summary, trend: undefined }, {
    date: D, asOf: beforeClose.toISOString(), eligible: 17, checkedIn: 12, onTime: 10, late: 2, pending: 5, noRecord: 0,
    closedWithoutRecord: 0, punctualityPct: 100 * 10 / 12, trend: undefined, availableFrom: FROM,
  })
  assert.equal(summary.punctualityPct?.toFixed(1), '83.3')
  assert.equal(summary.eligible, summary.checkedIn + summary.pending + summary.noRecord + summary.closedWithoutRecord)
  // 16:59:59 masih pending; 17:00:00 tutup: pending 0, closedWithoutRecord 5, tetap 17 eligible.
  assert.equal(dashboardSummary(fixture, { date: D }, atWib(D, '16:59:59'), FROM).pending, 5)
  const closed = dashboardSummary(fixture, { date: D }, atWib(D, '17:00:00'), FROM)
  assert.deepEqual([closed.eligible, closed.checkedIn, closed.pending, closed.noRecord, closed.closedWithoutRecord], [17, 12, 0, 0, 5])
  // Tanggal lampau: tanpa record → TANPA_CATATAN (noRecord), tidak pernah pending.
  const past = dashboardSummary(fixture, { date: D }, atWib('2026-12-22', '09:00:00'), FROM)
  assert.deepEqual([past.eligible, past.checkedIn, past.pending, past.noRecord, past.closedWithoutRecord], [17, 12, 0, 5, 0])
})

test('record sesudah asOf belum dihitung; penyebut nol → punctualityPct null; akhir pekan tanpa baris', () => {
  const early = dashboardSummary(fixture, { date: D }, atWib(D, '07:05:00'), FROM)
  assert.deepEqual([early.eligible, early.onTime, early.late, early.pending], [17, 5, 0, 12])
  const dawn = dashboardSummary(fixture, { date: D }, atWib(D, '06:30:00'), FROM)
  assert.deepEqual([dawn.checkedIn, dawn.pending, dawn.punctualityPct], [0, 17, null])
  const saturday = dashboardSummary(fixture, { date: '2026-12-19' }, beforeClose, FROM)
  assert.deepEqual([saturday.eligible, saturday.checkedIn, saturday.punctualityPct], [0, 0, null])
  assert.deepEqual(saturday.trend.map(point => point.date), ['2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'])
  assert.equal(rosterRows(fixture, { date: '2026-12-19' }, beforeClose).length, 0)
})

test('eligibility per tanggal: belum bergabung, nonaktif, reaktivasi dan soft delete historis', () => {
  const cohort = [
    member(1),
    member(2, { eligibleFrom: D, periods: [{ activeFrom: D, activeTo: null }] }), // baru bergabung hari ini
    member(3, { periods: [{ activeFrom: FROM, activeTo: '2026-12-15' }] }), // nonaktif/soft delete sejak 12-15
    member(4, { periods: [{ activeFrom: FROM, activeTo: '2026-12-10' }, { activeFrom: '2026-12-17', activeTo: null }] }), // reaktivasi 12-17
  ]
  const data = roster(cohort, [record(3, '2026-12-11', '07:00:00'), record(3, D, '07:00:00')])
  const ids = (date: string, asOf: Date) => rosterRows(data, { date }, asOf).map(row => row.employee.id)
  assert.deepEqual(ids(D, beforeClose), ['1', '2', '4'])
  assert.deepEqual(ids('2026-12-14', beforeClose), ['1', '3'])
  assert.deepEqual(ids('2026-12-11', beforeClose), ['1', '3'])
  // Record pada hari di luar interval aktif tidak menjadi baris dan tidak masuk penyebut.
  assert.equal(dashboardSummary(data, { date: D }, beforeClose, FROM).eligible, 3)
  assert.deepEqual(dashboardSummary(data, { date: '2026-12-11' }, beforeClose, FROM).trend.at(-1), { date: '2026-12-11', onTime: 1, late: 0 })
})

test('tren: maksimal 7 hari kerja terlama dahulu, hari nol ikut, lintas bulan, tidak sebelum availableFrom', () => {
  const summary = dashboardSummary(fixture, { date: D }, beforeClose, FROM)
  assert.deepEqual(summary.trend, [
    { date: '2026-12-11', onTime: 0, late: 0 }, { date: '2026-12-14', onTime: 0, late: 0 }, { date: '2026-12-15', onTime: 0, late: 0 },
    { date: '2026-12-16', onTime: 0, late: 0 }, { date: '2026-12-17', onTime: 0, late: 0 }, { date: '2026-12-18', onTime: 3, late: 1 },
    { date: D, onTime: 10, late: 2 },
  ])
  const crossMonth = dashboardSummary(fixture, { date: '2026-12-02' }, beforeClose, FROM)
  assert.deepEqual(crossMonth.trend, [
    { date: '2026-11-24', onTime: 0, late: 0 }, { date: '2026-11-25', onTime: 0, late: 0 }, { date: '2026-11-26', onTime: 0, late: 0 },
    { date: '2026-11-27', onTime: 0, late: 0 }, { date: '2026-11-30', onTime: 2, late: 0 }, { date: '2026-12-01', onTime: 0, late: 1 },
    { date: '2026-12-02', onTime: 0, late: 0 },
  ])
  const bounded = dashboardSummary(fixture, { date: '2026-12-02' }, beforeClose, '2026-11-27')
  assert.deepEqual(bounded.trend.map(point => point.date), ['2026-11-27', '2026-11-30', '2026-12-01', '2026-12-02'])
  assert.equal(bounded.availableFrom, '2026-11-27')
})

test('divisi global: KPI dan tren per divisi, divisionId di-echo sesudah date', () => {
  const summary = dashboardSummary(fixture, { date: D, divisionId: '2' }, beforeClose, FROM)
  assert.deepEqual(Object.keys(summary).slice(0, 3), ['date', 'divisionId', 'asOf'])
  // Divisi 2 = karyawan 2, 5, 8, 11, 14, 17: tepat waktu 2, 5, 8; terlambat 11; belum absen 14, 17.
  assert.deepEqual([summary.eligible, summary.onTime, summary.late, summary.pending], [6, 3, 1, 2])
  assert.deepEqual(summary.trend.at(-2), { date: '2026-12-18', onTime: 1, late: 0 })
  const empty = dashboardSummary(roster([], []), { date: D, divisionId: '9' }, beforeClose, FROM)
  assert.deepEqual([empty.eligible, empty.punctualityPct], [0, null])
})

// ---- Tabel --------------------------------------------------------------------------------------------------------

test('tabel: default jam terbaru, tanpa jam selalu terakhir, tie NIK lalu id, halaman 10 + 7 dan ekspor 100', () => {
  const rows = named(rosterRows(fixture, { date: D }, beforeClose))
  const ids = (query: Record<string, string>) => monitoringPage(rows, parseMonitoringQuery({ date: D, ...query })).items.map(row => row.employee.id)
  const first = monitoringPage(rows, parseMonitoringQuery({ date: D }))
  assert.deepEqual([first.page, first.pageSize, first.totalItems], [1, 10, 17])
  assert.deepEqual(first.items.map(row => row.employee.id), ['12', '11', '9', '10', '8', '7', '6', '5', '4', '3'])
  assert.deepEqual(ids({ page: '2' }), ['2', '1', '13', '14', '15', '16', '17'])
  assert.deepEqual(ids({ sortBy: 'checkedInAt', direction: 'asc' }), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'])
  assert.deepEqual(ids({ sortBy: 'checkedInAt', direction: 'asc', page: '2' }), ['11', '12', '13', '14', '15', '16', '17'])
  const pages = [...ids({}), ...ids({ page: '2' })]
  assert.equal(new Set(pages).size, 17)
  // Halaman melewati akhir dijepit; ekspor pageSize 100 memuat semua dengan urutan yang sama.
  const clamped = monitoringPage(rows, parseMonitoringQuery({ date: D, page: '5' }))
  assert.equal(clamped.page, 2)
  assert.deepEqual(ids({ pageSize: '100' }), pages)
  // Nama dan NIK memakai collator numerik: EMP-2 sebelum EMP-10.
  assert.deepEqual(ids({ sortBy: 'nik', direction: 'asc', pageSize: '100' }), Array.from({ length: 17 }, (_, index) => String(index + 1)))
  assert.deepEqual(ids({ sortBy: 'name', direction: 'desc', pageSize: '3' }), ['17', '16', '15'])
})

test('filter tabel status/search tidak mengubah KPI; CLOSED_TODAY hanya di "Semua"', () => {
  const summary = dashboardSummary(fixture, { date: D }, beforeClose, FROM)
  const rows = named(rosterRows(fixture, { date: D }, beforeClose))
  const total = (query: Record<string, string>) => monitoringPage(rows, parseMonitoringQuery({ date: D, ...query })).totalItems
  assert.deepEqual([total({ status: 'HADIR' }), total({ status: 'TERLAMBAT' }), total({ status: 'BELUM_ABSEN' }), total({ status: 'TANPA_CATATAN' })], [10, 2, 5, 0])
  assert.equal(total({ search: 'emp-1' }), 9)
  assert.equal(total({ search: '  AYU ' }), 1)
  assert.equal(total({ search: 'tidak-ada' }), 0)
  assert.deepEqual(monitoringPage(rows, parseMonitoringQuery({ date: D, search: 'tidak-ada' })).page, 1)
  // KPI dihitung dari roster yang sama dan tidak ikut filter tabel; summary mengabaikan query tabel.
  assert.deepEqual(dashboardSummary(fixture, { date: D }, beforeClose, FROM), summary)
  assert.deepEqual(parseSummaryQuery({ date: D, status: 'HADIR', search: 'ayu', page: '2', sortBy: 'name', direction: 'asc' }), { date: D })
  const closed = named(rosterRows(fixture, { date: D }, atWib(D, '17:00:00')))
  assert.equal(monitoringPage(closed, parseMonitoringQuery({ date: D, pageSize: '100' })).totalItems, 17)
  assert.equal(monitoringPage(closed, parseMonitoringQuery({ date: D, status: 'BELUM_ABSEN' })).totalItems, 0)
  assert.equal(closed.filter(row => row.day.kind === 'CLOSED_TODAY').length, 5)
})

// ---- Validasi ------------------------------------------------------------------------------------------------------

test('validasi query monitoring: tanggal kalender nyata, rentang, divisi, halaman, status, sort berpasangan', () => {
  assert.ok(isLocalDate('2028-02-29'))
  for (const value of ['2026-02-29', '2026-13-01', '2026-12-32', '2026-1-01', ' 2026-12-21', 20261221]) assert.equal(isLocalDate(value), false, String(value))
  assert.deepEqual(rejection(() => parseMonitoringQuery({})), {
    status: 422, code: 'INVALID_DATE', message: 'Filter monitoring tidak valid.', fields: { date: ['Gunakan format YYYY-MM-DD.'] },
  })
  assert.equal(rejection(() => parseMonitoringQuery({ date: '2026-02-30', status: 'X' })).code, 'INVALID_DATE')
  assert.equal(rejection(() => parseSummaryQuery({ date: [D, D] })).code, 'INVALID_DATE')
  const invalid = (query: Record<string, unknown>) => rejection(() => parseMonitoringQuery({ date: D, ...query }))
  for (const [query, field] of [
    [{ page: '0' }, 'page'], [{ page: '1001' }, 'page'], [{ pageSize: '101' }, 'pageSize'], [{ status: 'LIBUR' }, 'status'],
    [{ search: 'x'.repeat(101) }, 'search'], [{ divisionId: '' }, 'divisionId'], [{ sortBy: 'name' }, 'direction'],
    [{ direction: 'asc' }, 'sortBy'], [{ sortBy: 'lateMinutes', direction: 'asc' }, 'sortBy'], [{ status: ['HADIR', 'TERLAMBAT'] }, 'status'],
  ] as const) {
    const error = invalid(query)
    assert.deepEqual([error.status, error.code, Object.keys(error.fields ?? {})], [422, 'VALIDATION_ERROR', [field]], JSON.stringify(query))
  }
  assert.deepEqual(parseMonitoringQuery({ date: D, divisionId: '3', unknown: 'x' }), {
    date: D, divisionId: '3', page: 1, pageSize: 10, search: '', sortBy: 'checkedInAt', direction: 'desc',
  })
  assert.equal(availableFrom(null, D), D)
  assert.equal(availableFrom('2027-01-01', D), D)
  assertDateInRange(FROM, FROM, D)
  assertDateInRange(D, FROM, D)
  for (const date of ['2026-11-01', '2026-12-22']) {
    assert.deepEqual(rejection(() => assertDateInRange(date, FROM, D)), {
      status: 422, code: 'DATE_OUT_OF_RANGE', message: 'Tanggal di luar rentang data monitoring.', fields: { date: ['Tanggal di luar rentang data monitoring.'] },
    })
  }
})

test('monitoring memvalidasi ulang payload TCP sebelum menyentuh DB', async () => {
  const noDb = { query: () => Promise.reject(new Error('DB tidak boleh dipanggil')) } as unknown as DataSource
  const service = new MonitoringService(noDb)
  const asOf = beforeClose.toISOString()
  assert.equal((await rejected(() => service.summary({ asOf: '2026-12-21' }))).code, 'VALIDATION_ERROR')
  assert.equal((await rejected(() => service.summary(null))).code, 'VALIDATION_ERROR')
  assert.equal((await rejected(() => service.list({ asOf, date: '2026-02-30' }))).code, 'INVALID_DATE')
  assert.equal((await rejected(() => service.detail({ asOf, id: '01' }))).code, 'ATTENDANCE_NOT_FOUND')
  assert.equal((await rejected(() => service.employeeHistory({ asOf, employeeId: 'abc', query: { month: '2026-12' } }))).code, 'EMPLOYEE_NOT_FOUND')
  assert.equal((await rejected(() => service.employeeHistory({ asOf, employeeId: '1', query: { month: '2026-12', sortBy: 'date' } }))).code, 'VALIDATION_ERROR')
  assert.equal((await rejected(() => service.employeeSummary({ asOf, employeeId: '1', month: '2026-13' }))).code, 'INVALID_MONTH')
})

// ---- Ringkasan bulanan S4 -----------------------------------------------------------------------------------------

test('S4: ringkasan bulanan dari klasifikasi B4 yang sama dan tidak berubah oleh filter riwayat', () => {
  const one = member(1)
  const days = monthDates('2026-12').map(date => classifyDay({
    date, now: beforeClose, eligible: isEligible(date, one.eligibleFrom, one.periods), record: fixture.records.get(recordKey('1', date)) ?? null,
  }))
  const counts = countDays(days)
  // Hari kerja 1–21 Desember: 15; record 12-18 (07:10) dan hari ini (07:01), keduanya tepat waktu.
  assert.deepEqual([counts.eligible, counts.checkedIn, counts.onTime, counts.late, counts.noRecord, counts.pending], [15, 2, 2, 0, 13, 0])
  assert.equal(counts.punctualityPct, 100)
  const filtered = queryHistory(days, parseHistoryQuery({ month: '2026-12', status: 'HADIR', page: '2', pageSize: '1' }))
  assert.deepEqual([filtered.totalItems, filtered.items[0]?.date], [2, '2026-12-18'])
  assert.deepEqual(countDays(days), counts)
  // Record detail = record di riwayat dan di roster monitoring (B4/B5 konsisten).
  const today = days.find(day => day.date === D)
  assert.ok(today?.kind === 'RECORDED')
  const row = rosterRows(fixture, { date: D }, beforeClose).find(item => item.employee.id === '1')
  assert.deepEqual(row?.day, today)
})

// ---- Error TCP ----------------------------------------------------------------------------------------------------

test('error TCP: domain diteruskan apa adanya, error lain 500 tanpa detail; transport → 503', async () => {
  const failing = {
    employeeSummary: () => Promise.reject(employeeNotFound()),
    summary: () => Promise.reject(Object.assign(new Error('SELECT rahasia gagal'), { code: 'ER_ACCESS_DENIED_ERROR' })),
  } as unknown as MonitoringService
  const controller = new MonitoringController({} as DataSource, failing)
  const domain = await controller.employeeSummary({}).catch((error: unknown) => error)
  assert.ok(domain instanceof RpcException)
  assert.deepEqual(domain.getError(), { status: 404, code: 'EMPLOYEE_NOT_FOUND', message: 'Karyawan tidak ditemukan.' })
  const internal = await controller.summary({}).catch((error: unknown) => error)
  assert.ok(internal instanceof RpcException)
  assert.deepEqual(internal.getError(), { status: 500, code: 'INTERNAL_ERROR', message: 'Terjadi kesalahan pada server. Coba lagi nanti.' })

  for (const transport of [new Error('connect ECONNREFUSED 127.0.0.1:4001'), new Error('Connection closed'), new TimeoutError()]) {
    const error = remoteFailure(transport)
    assert.ok(error instanceof ApiException)
    assert.deepEqual([error.getStatus(), error.body.code], [503, 'MONITORING_UNAVAILABLE'])
  }
  const passed = remoteFailure({ status: 422, code: 'INVALID_DIVISION', message: 'Divisi tidak ditemukan.', fields: { divisionId: ['Divisi tidak ditemukan.'] } })
  assert.ok(passed instanceof ApiException)
  assert.deepEqual([passed.getStatus(), passed.body], [422, { code: 'INVALID_DIVISION', message: 'Divisi tidak ditemukan.', fields: { divisionId: ['Divisi tidak ditemukan.'] } }])
  for (const remote of [{ status: 500, code: 'INTERNAL_ERROR', message: 'x' }, { status: 'error', message: 'Internal server error' }]) {
    const error = remoteFailure(remote)
    assert.ok(!(error instanceof ApiException))
    assert.deepEqual(errorResponse(error, { method: 'GET', path: '/api/monitoring' }).status, 500)
  }
})

// ---- Api: validasi sebelum TCP, payload, identitas dan foto --------------------------------------------------------

const storageRoots: string[] = []
after(() => Promise.all(storageRoots.map(root => rm(root, { recursive: true, force: true }))))

async function apiService(reply: (pattern: string, message: Record<string, unknown>) => Observable<unknown>) {
  const storageRoot = await mkdtemp(join(tmpdir(), 'dexa-b5-'))
  storageRoots.push(storageRoot)
  const calls: { pattern: string; message: Record<string, unknown> }[] = []
  const client = {
    send: (pattern: string, message: Record<string, unknown>) => {
      calls.push({ pattern, message })
      return reply(pattern, message)
    },
  } as unknown as ClientProxy
  const lookups: string[][] = []
  const employees = {
    identities: (ids: readonly string[]) => {
      lookups.push([...ids])
      return Promise.resolve(new Map(ids.map(id => [id, { name: names[Number(id) - 1] ?? `Nama ${id}`, avatarUrl: null }])))
    },
  } as unknown as EmployeesService
  const service = new MonitoringClientService(client, { now: () => beforeClose, storageRoot }, employees)
  return { service, calls, lookups, storageRoot }
}

test('api: input tidak valid dan ID non-kanonik ditolak tanpa pesan TCP', async () => {
  const { service, calls } = await apiService(() => of({}))
  assert.equal((await rejected(() => service.list({}))).code, 'INVALID_DATE')
  assert.equal((await rejected(() => service.list({ date: D, sortBy: 'name' }))).code, 'VALIDATION_ERROR')
  assert.equal((await rejected(() => service.summary({ date: '2026-02-30' }))).code, 'INVALID_DATE')
  assert.equal((await rejected(() => service.detail('abc'))).code, 'ATTENDANCE_NOT_FOUND')
  assert.equal((await rejected(() => service.evidence('0'))).code, 'ATTENDANCE_NOT_FOUND')
  assert.equal((await rejected(() => service.employeeHistory('x1', { month: '2026-12' }))).code, 'EMPLOYEE_NOT_FOUND')
  assert.equal((await rejected(() => service.employeeHistory('1', {}))).code, 'INVALID_MONTH')
  assert.equal((await rejected(() => service.employeeSummary('1', { month: '2026-13' }))).code, 'INVALID_MONTH')
  assert.equal(calls.length, 0)
})

test('api: payload hanya query tervalidasi + satu asOf; nama dari satu batch identitas; error transport 503', async () => {
  const scope = rosterRows(fixture, { date: D }, beforeClose)
  const { service, calls, lookups } = await apiService(pattern => (pattern === 'monitoring.list' ? of(scope) : of({ ok: true })))
  await service.summary({ date: D, divisionId: '2', status: 'HADIR', search: 'x' })
  await service.employeeHistory('7', { month: '2026-12', status: 'HADIR', sortBy: 'lateMinutes', direction: 'desc' })
  await service.employeeSummary('7', { month: '2026-12', page: '9' })
  const page = await service.list({ date: D, page: '2', search: '' })
  assert.deepEqual(calls, [
    { pattern: 'monitoring.summary', message: { asOf: beforeClose.toISOString(), date: D, divisionId: '2' } },
    { pattern: 'monitoring.employeeHistory', message: { asOf: beforeClose.toISOString(), employeeId: '7', query: {
      month: '2026-12', page: '1', pageSize: '10', search: '', status: 'HADIR', sortBy: 'lateMinutes', direction: 'desc',
    } } },
    { pattern: 'monitoring.employeeSummary', message: { asOf: beforeClose.toISOString(), employeeId: '7', month: '2026-12' } },
    { pattern: 'monitoring.list', message: { asOf: beforeClose.toISOString(), date: D } },
  ])
  assert.deepEqual(lookups, [Array.from({ length: 17 }, (_, index) => String(index + 1))])
  assert.deepEqual(page.items.map(row => [row.employee.id, row.employee.name]), [
    ['2', 'Bima'], ['1', 'Ayu'], ['13', 'Maya'], ['14', 'Nanda'], ['15', 'Oki'], ['16', 'Putri'], ['17', 'Rina'],
  ])

  const down = await apiService(() => throwError(() => new Error('connect ECONNREFUSED 127.0.0.1:4001')))
  assert.deepEqual(await rejected(() => down.service.summary({})), {
    status: 503, code: 'MONITORING_UNAVAILABLE', message: 'Layanan monitoring sedang tidak menjawab. Coba lagi nanti.',
  })
  const remote = await apiService(() => throwError(() => ({ status: 404, code: 'EMPLOYEE_NOT_FOUND', message: 'Karyawan tidak ditemukan.' })))
  assert.equal((await rejected(() => remote.service.employeeSummary('99', { month: '2026-12' }))).code, 'EMPLOYEE_NOT_FOUND')
})

test('api: foto bukti dari storage privat; file hilang → detail 200 photoAvailable=false dan foto 404', async () => {
  const key = 'attendance/2026/12/0b6f7c2e-1f4a-4c3b-9d2e-5a6b7c8d9e0f.jpg'
  const reply = {
    employee: { id: '1', nik: 'EMP-1', division: divisions[0] }, record: todayRecords[0],
    location: { latitude: -6.2, longitude: 106.816666, accuracyMeters: 12, capturedAt: atWib(D, '07:00:50').toISOString() },
    photo: { key, mime: 'image/jpeg' },
  }
  const { service, storageRoot } = await apiService(() => of(reply))
  const missing = await service.detail('101')
  assert.equal(missing.photoAvailable, false)
  assert.deepEqual(missing.employee, { id: '1', nik: 'EMP-1', name: 'Ayu', division: divisions[0], avatarUrl: null })
  assert.ok(!JSON.stringify(missing).includes('attendance/') && !JSON.stringify(missing).includes(storageRoot))
  assert.deepEqual(await rejected(() => service.evidence('101')), { status: 404, code: 'PHOTO_NOT_FOUND', message: 'Foto bukti tidak tersedia.' })

  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9])
  await mkdir(join(storageRoot, 'attendance', '2026', '12'), { recursive: true })
  await writeFile(join(storageRoot, ...key.split('/')), bytes)
  assert.equal((await service.detail('101')).photoAvailable, true)
  const evidence = await service.evidence('101')
  const chunks: Buffer[] = []
  for await (const chunk of evidence.stream) chunks.push(chunk as Buffer)
  assert.deepEqual([evidence.mime, evidence.size, Buffer.concat(chunks).equals(bytes)], ['image/jpeg', bytes.length, true])

  // Key di luar pola bukti B4 tidak pernah dibuka.
  const foreign = await apiService(() => of({ ...reply, photo: { key: '../avatars/x.jpg', mime: 'image/jpeg' } }))
  assert.equal((await foreign.service.detail('101')).photoAvailable, false)
  assert.equal((await rejected(() => foreign.service.evidence('101'))).code, 'PHOTO_NOT_FOUND')
})
