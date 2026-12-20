// S4: Master Karyawan over the mock adapter. A few deterministic checks of the risky rules:
// duplicates on create and edit, the employeeId relation behind history, account switches and
// soft delete with login, access control, and profile photos kept apart from evidence.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveObjectURL } from 'node:buffer'
import { crc32, deflateSync } from 'node:zlib'
import { createMockClient } from '../src/api/mock'
import { mockCredentials } from '../src/api/mock/auth'
import type { StoragePort } from '../src/api/mock/store'
import { ApiError } from '../src/api/errors'
import { instantMs } from '../src/lib/date-time/wib'
import type { AttendanceDay, CreateEmployeeInput, EmployeeFilter, HistoryFilter, Page } from '../src/types'

class MemoryStorage implements StoragePort {
  values = new Map<string, string>()
  getItem(key: string) { return this.values.get(key) ?? null }
  setItem(key: string, value: string) { this.values.set(key, value) }
}

const TODAY = '2026-12-18'
const MONTH = '2026-12'

// DEV mock on the ON_TIME preset (Friday 2026-12-18 07:30 WIB, frozen), no latency or failure.
function client() {
  return createMockClient({
    dev: true, storage: new MemoryStorage(), random: () => 0.5, delay: () => Promise.resolve(),
    clockSources: { wallNow: () => instantMs('2026-12-18T07:30:00+07:00'), monotonicNow: () => 0 },
  })
}
async function hrd() {
  const api = client()
  await api.demo!.login('ADMIN_HRD')
  return api
}

async function apiError(promise: Promise<unknown>, status: number, code: string): Promise<ApiError> {
  const error = await promise.then(() => assert.fail('expected a rejection'), (reason: unknown) => reason)
  assert.ok(error instanceof ApiError, String(error))
  assert.equal(error.status, status)
  assert.equal(error.code, code)
  return error
}
async function conflict(promise: Promise<unknown>, fields: string[]) {
  const error = await apiError(promise, 409, 'EMPLOYEE_CONFLICT')
  assert.deepEqual(Object.keys(error.fields ?? {}).sort(), fields)
}

const all = (filter: Partial<EmployeeFilter> = {}): EmployeeFilter => ({ page: 1, pageSize: 100, ...filter })
const month = (filter: Partial<HistoryFilter> = {}): HistoryFilter => ({ month: MONTH, page: 1, pageSize: 100, ...filter })
const records = (page: Page<AttendanceDay>) => page.items.filter(day => day.kind === 'RECORDED')
const synthetic = (input: Partial<CreateEmployeeInput> = {}): CreateEmployeeInput => ({
  nik: ' emp-901 ', name: '  Dian   Uji  ', email: ' Dian.Uji@DEXA.example ', divisionId: 'QA', active: true, ...input,
})

// A 1 × 1 PNG; the pixel value makes two files differ.
function png(red = 0xe1): Uint8Array {
  const be32 = (value: number) => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]
  const chunk = (type: string, data: Uint8Array) => {
    const body = Uint8Array.from([...Array.from(type, char => char.charCodeAt(0)), ...data])
    return [...be32(data.length), ...body, ...be32(crc32(body))]
  }
  return Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', Uint8Array.from([...be32(1), ...be32(1), 8, 2, 0, 0, 0])),
    ...chunk('IDAT', deflateSync(Uint8Array.from([0, red, 0x1d, 0x48]))), ...chunk('IEND', new Uint8Array())])
}

describe('master karyawan', () => {
  test('create normalises input and lists it first; duplicate NIK or email is 409, also on edit', async () => {
    const api = await hrd()
    const created = await api.employees.create(synthetic())
    assert.deepEqual([created.nik, created.name, created.email, created.division.code], ['EMP-901', 'Dian Uji', 'dian.uji@dexa.example', 'QA'])
    assert.deepEqual([created.active, created.eligibleFrom, created.deletedAt, created.avatarUrl], [true, TODAY, null, null])
    const page = await api.employees.list({ page: 1, pageSize: 10 })
    assert.deepEqual([page.items[0]?.id, page.totalItems, page.items.length], [created.id, 18, 10])
    // The whole dataset is checked, case-insensitively, the HRD account included.
    await conflict(api.employees.create(synthetic({ email: 'lain@dexa.example' })), ['nik'])
    await conflict(api.employees.create(synthetic({ nik: 'EMP-902', email: 'NADIA.PUTRI@dexa.example' })), ['email'])
    await conflict(api.employees.create(synthetic({ nik: 'EMP-902', email: 'ratna.wulandari@dexa.example' })), ['email'])
    await conflict(api.employees.create(synthetic({ email: 'arya.pratama@dexa.example' })), ['email', 'nik'])
    await apiError(api.employees.create(synthetic({ nik: 'EMP-902', email: 'dian@perusahaan.co.id' })), 422, 'VALIDATION_ERROR')
    await apiError(api.employees.create(synthetic({ nik: 'EMP-902', email: 'lain@dexa.example', divisionId: 'XX' })), 422, 'INVALID_DIVISION')
    const invalid = await apiError(api.employees.create(synthetic({ name: '   ', nik: 'EMP 902' })), 422, 'VALIDATION_ERROR')
    assert.deepEqual(Object.keys(invalid.fields ?? {}).sort(), ['name', 'nik'])
    // Saving its own NIK and email again is not a duplicate; another employee's NIK is.
    const same = await api.employees.update(created.id, { nik: 'emp-901', email: 'DIAN.UJI@dexa.example', name: 'Dian Uji Coba' })
    assert.deepEqual([same.nik, same.email, same.name], ['EMP-901', 'dian.uji@dexa.example', 'Dian Uji Coba'])
    await conflict(api.employees.update(created.id, { nik: 'emp-002' }), ['nik'])
    await apiError(api.employees.update(created.id, {}), 422, 'VALIDATION_ERROR')
    assert.equal((await api.employees.list(all())).totalItems, 18)
  })

  test('a new NIK or division keeps the history (employeeId) and shows in Monitoring at once', async () => {
    const api = await hrd()
    const history = await api.monitoring.employeeHistory('EMP-002', month())
    const summary = await api.monitoring.employeeSummary('EMP-002', MONTH)
    assert.ok(summary.checkedIn > 0 && records(history).length === summary.checkedIn)
    const updated = await api.employees.update('EMP-002', { nik: 'emp-102', divisionId: 'HR' })
    assert.deepEqual([updated.id, updated.nik, updated.division.id], ['EMP-002', 'EMP-102', 'HR'])
    assert.deepEqual(await api.monitoring.employeeHistory('EMP-002', month()), history)
    assert.deepEqual(await api.monitoring.employeeSummary('EMP-002', MONTH), summary)
    const hr = await api.monitoring.list({ date: TODAY, divisionId: 'HR', page: 1, pageSize: 100 })
    assert.equal(hr.items.find(row => row.employee.id === 'EMP-002')?.employee.nik, 'EMP-102')
    assert.equal((await api.monitoring.summary({ divisionId: 'IT' })).eligible, 3)
    // A table filter never changes the month summary.
    const late = await api.monitoring.employeeHistory('EMP-002', month({ status: 'TERLAMBAT' }))
    assert.equal(late.totalItems, summary.late)
    await apiError(api.monitoring.employeeSummary('EMP-002', '2026-13'), 422, 'INVALID_MONTH')
    await apiError(api.monitoring.employeeHistory('tidak-ada', month()), 404, 'EMPLOYEE_NOT_FOUND')
  })

  test('deactivate, reactivate and soft delete: tabs, login, roster and history', async () => {
    const api = await hrd()
    const created = await api.employees.create(synthetic())
    const credentials = { email: created.email, password: mockCredentials.employee.password }
    const asEmployee = async (expected: 'ok' | 'refused') => {
      await api.auth.logout()
      if (expected === 'ok') assert.equal((await api.auth.login(credentials)).id, created.id)
      else await apiError(api.auth.login(credentials), 401, 'INVALID_CREDENTIALS')
      await api.auth.logout()
      await api.demo!.login('ADMIN_HRD')
    }
    await asEmployee('ok')
    await api.employees.update(created.id, { active: false })
    assert.deepEqual((await api.employees.list(all({ active: false }))).items.map(row => row.id), [created.id])
    assert.equal((await api.employees.list(all({ active: true }))).totalItems, 17)
    await asEmployee('refused')
    await api.employees.update(created.id, { active: true })
    await asEmployee('ok')

    // Tiara (EMP-017) has past records and none today.
    const before = await api.monitoring.employeeHistory('EMP-017', month())
    await api.employees.softDelete('EMP-017')
    assert.equal((await api.employees.list(all({ search: 'emp-017' }))).totalItems, 0)
    assert.ok((await api.employees.detail('EMP-017')).deletedAt)
    assert.deepEqual(records(await api.monitoring.employeeHistory('EMP-017', month())), records(before))
    assert.equal((await api.monitoring.list({ date: '2026-12-17', search: 'EMP-017', page: 1, pageSize: 10 })).totalItems, 1)
    assert.equal((await api.monitoring.list({ date: TODAY, search: 'EMP-017', page: 1, pageSize: 10 })).totalItems, 0)
    await apiError(api.employees.update('EMP-017', { name: 'Tiara' }), 404, 'EMPLOYEE_NOT_FOUND')
    await apiError(api.employees.softDelete('EMP-017'), 404, 'EMPLOYEE_NOT_FOUND')
    await api.auth.logout()
    await apiError(api.auth.login({ email: 'tiara.kusuma@dexa.example', password: mockCredentials.employee.password }), 401, 'INVALID_CREDENTIALS')
  })

  test('employees and guests are refused before any lookup; nothing changes', async () => {
    const api = client()
    const calls = [
      () => api.employees.list(all()), () => api.employees.detail('EMP-002'), () => api.employees.create(synthetic()),
      () => api.employees.update('EMP-002', { name: 'X' }), () => api.employees.softDelete('EMP-002'),
      () => api.monitoring.employeeHistory('EMP-002', month()), () => api.monitoring.employeeSummary('EMP-002', MONTH),
    ]
    for (const call of calls) await apiError(call(), 401, 'UNAUTHENTICATED')
    await api.demo!.login('EMPLOYEE')
    for (const call of calls) await apiError(call(), 403, 'FORBIDDEN')
    await api.auth.logout()
    await api.demo!.login('ADMIN_HRD')
    assert.deepEqual([(await api.employees.detail('EMP-002')).name, (await api.employees.list(all())).totalItems], ['Arya Pratama', 17])
  })

  test('profile photos are validated, kept on edit and stored apart from attendance evidence', async () => {
    const api = client()
    await api.demo!.login('EMPLOYEE')
    const evidence = new File([png(0x10)], 'bukti.png', { type: 'image/png' })
    const location = { latitude: -6.2, longitude: 106.8, accuracyMeters: 12, capturedAt: '2026-12-18T07:29:50+07:00' }
    const record = await api.attendance.submit({ photo: evidence, location, idempotencyKey: 'employees-test-key-0001' })
    await api.auth.logout()
    await api.demo!.login('ADMIN_HRD')

    await apiError(api.employees.create(synthetic({ profilePhoto: new File(['bukan gambar'], 'foto.png', { type: 'image/png' }) })), 422, 'INVALID_PHOTO')
    assert.equal((await api.employees.list(all())).totalItems, 17, 'a rejected photo creates nothing')
    const created = await api.employees.create(synthetic({ profilePhoto: new File([png()], 'foto.png', { type: 'image/png' }) }))
    assert.match(created.avatarUrl ?? '', /^blob:/)
    assert.equal((await api.employees.update(created.id, { name: 'Dian Baru' })).avatarUrl, created.avatarUrl)

    const profile = new File([png(0x20)], 'profil.png', { type: 'image/png' })
    const nadia = await api.employees.update('EMP-001', { profilePhoto: profile })
    const stored = resolveObjectURL(nadia.avatarUrl ?? '')
    assert.ok(stored)
    assert.deepEqual(new Uint8Array(await stored.arrayBuffer()), new Uint8Array(await profile.arrayBuffer()))
    const proof = await api.monitoring.photo(record.id)
    assert.deepEqual(new Uint8Array(await proof.arrayBuffer()), new Uint8Array(await evidence.arrayBuffer()))
  })
})
