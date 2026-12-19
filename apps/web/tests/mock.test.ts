import test from 'node:test'
import assert from 'node:assert/strict'
import { createSeed, admin } from '../src/api/mock/seed'
import { createClock } from '../src/api/mock/clock'
import { MockStore, STORAGE_KEY, isEligible } from '../src/api/mock/store'
import type { StorageNotice, StoragePort } from '../src/api/mock/store'
import { scenarios } from '../src/api/mock/schema'
import { instantMs, isWorkday, wibParts } from '../src/lib/date-time/wib'

const now = '2026-12-18T08:12:00+07:00'
class MemoryStorage implements StoragePort {
  values = new Map<string, string>()
  writes = 0
  getItem(key: string) { return this.values.get(key) ?? null }
  setItem(key: string, value: string) { this.writes++; this.values.set(key, value) }
}
test('deterministic 17-employee roster in 6 divisions, separate HRD, Nadia empty today', () => {
  const seed = createSeed('LATE', now)
  assert.deepEqual(seed, createSeed('LATE', now))
  assert.equal(seed.employees.length, 17)
  assert.deepEqual(seed.divisions.map(division => seed.employees.filter(employee => employee.divisionId === division.id).length), [4, 2, 3, 4, 2, 2])
  assert.equal(admin.name, 'Ratna Wulandari')
  assert.equal(admin.role, 'ADMIN_HRD')
  assert.equal(admin.employeeId, null)
  assert.equal(seed.employees[0]?.name, 'Nadia Putri')
  assert.equal(seed.employees[0]?.division.code, 'IT')
  assert.equal(seed.records.some(record => record.employeeId === 'EMP-001' && record.date === seed.seedThrough), false)
  assert.equal(seed.seedFrom, '2026-12-05')
  assert.equal(seed.seedThrough, '2026-12-18')
})
for (const scenario of scenarios) {
  test(`seed ${scenario}: 14 calendar dates, no future/weekend records`, () => {
    const clock = createClock(scenario, { wallNow: () => instantMs(now), monotonicNow: () => 0 })
    const seed = createSeed(scenario, clock.now())
    for (const record of seed.records) {
      assert.ok(isWorkday(record.date))
      assert.ok(record.date >= seed.seedFrom && record.date <= seed.seedThrough)
      assert.ok(instantMs(record.checkedInAt) <= instantMs(clock.now()))
      assert.ok(record.status === 'HADIR' || record.status === 'TERLAMBAT')
    }
    assert.equal(new Set(seed.records.map(record => `${record.employeeId}:${record.date}`)).size, seed.records.length)
  })
}
test('all preset clock anchors use WIB and advance by injected monotonic time', () => {
  let elapsed = 0
  const expected = ['05:30:00', '07:30:00', '08:12:00', '17:30:00', '07:30:00']
  scenarios.filter(scenario => scenario !== 'REAL').forEach((scenario, index) => {
    const clock = createClock(scenario, { wallNow: () => 0, monotonicNow: () => elapsed })
    assert.equal(wibParts(clock.now()).time, expected[index])
    assert.equal(wibParts(clock.now()).date, scenario === 'WEEKEND' ? '2026-12-19' : '2026-12-18')
    const start = instantMs(clock.now())
    elapsed += 1000
    assert.equal(instantMs(clock.now()), start + 1000)
  })
})
test('REAL samples wall time once, then uses monotonic elapsed time', () => {
  let elapsed = 0, wall = instantMs(now)
  const clock = createClock('REAL', { wallNow: () => wall, monotonicNow: () => elapsed })
  wall += 86400000
  elapsed += 1500
  assert.equal(instantMs(clock.now()), instantMs(now) + 1500)
})
test('bootstrap twice and storage reload are idempotent; scenarios are isolated', () => {
  const storage = new MemoryStorage()
  const store = new MockStore(storage)
  const first = store.bootstrap('LATE', now)
  assert.equal(store.bootstrap('LATE', now), first)
  assert.equal(storage.writes, 1)
  const closed = store.bootstrap('CLOSED', '2026-12-18T17:30:00+07:00')
  assert.notEqual(closed, first)
  assert.deepEqual(new MockStore(storage).bootstrap('LATE', now), first)
  store.photos.set('LATE', new Map([['evidence', new Blob(['late'])]]))
  store.photos.set('CLOSED', new Map([['evidence', new Blob(['closed'])]]))
  store.reset('CLOSED', '2026-12-18T17:30:00+07:00')
  assert.equal(store.photos.has('CLOSED'), false)
  assert.equal(store.photos.get('LATE')?.size, 1)
  assert.deepEqual(store.bootstrap('LATE', now), first)
  assert.deepEqual([...storage.values.keys()], [STORAGE_KEY])
})
test('session, evidence, GPS and extra fields never enter persisted data', () => {
  const storage = new MemoryStorage()
  const store = new MockStore(storage)
  const data = store.bootstrap('LATE', now)
  store.session = admin
  store.photos.set('LATE', new Map([['evidence', new Blob(['private-evidence'])]]))
  store.locations.set('LATE', new Map([['evidence', { latitude: -6.123456, longitude: 106.123456, accuracyMeters: 3, capturedAt: now }]]))
  const polluted = { ...data, session: admin, token: 'secret-token', password: 'secret-password', photo: 'data:image/jpeg;base64,SECRET', latitude: -6.123456,
    employees: data.employees.map(employee => ({ ...employee, password: 'private', token: 'private' })),
    records: data.records.map(record => ({ ...record, photoUrl: 'data:private', longitude: 106.123456 })) }
  store.save(polluted)
  const serialized = storage.getItem(STORAGE_KEY)!
  for (const forbidden of ['session', 'token', 'password', 'photo', 'base64', 'latitude', 'longitude', 'accuracyMeters', 'private-evidence']) assert.equal(serialized.includes(forbidden), false)
  const loaded = new MockStore(storage)
  assert.equal(loaded.session, null)
  assert.equal(loaded.photos.size, 0)
  assert.equal(loaded.locations.size, 0)
  assert.deepEqual(loaded.bootstrap('LATE', now), data)
})
test('storage absent, read denied and write denied all preserve in-memory bootstrap', () => {
  for (const storage of [undefined, { getItem() { throw new Error('denied') }, setItem() {} },
    { getItem() { return null }, setItem() { throw new Error('quota') } }]) {
    const notices: StorageNotice[] = []
    const store = new MockStore(storage, notice => notices.push(notice))
    const first = store.bootstrap('LATE', now)
    assert.equal(store.bootstrap('LATE', now), first)
    assert.ok(notices.includes('MEMORY_ONLY'))
  }
})
test('invalid/version-mismatched storage is not trusted', () => {
  for (const raw of ['not json', '{"version":99,"scenarios":{}}']) {
    const storage = new MemoryStorage()
    storage.setItem(STORAGE_KEY, raw)
    const notices: StorageNotice[] = []
    const store = new MockStore(storage, notice => notices.push(notice))
    assert.equal(store.bootstrap('LATE', now).version, 1)
    assert.equal(notices.length, 1)
  }
})
test('historical eligibility uses intervals rather than current active state', () => {
  const data = createSeed('LATE', now)
  const employee = data.employees[0]!
  employee.active = false
  employee.deletedAt = now
  data.activeIntervals[0]!.to = '2026-12-18'
  assert.equal(isEligible(data, employee.id, '2026-12-17'), true)
  assert.equal(isEligible(data, employee.id, '2026-12-18'), false)
  assert.equal(isEligible(data, employee.id, '2026-12-04'), false)
})
