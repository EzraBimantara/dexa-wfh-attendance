import test from 'node:test'
import assert from 'node:assert/strict'
import { createMockClient } from '../src/api/mock'
import { mockCredentials } from '../src/api/mock/auth'
import { createSeed } from '../src/api/mock/seed'
import { STORAGE_KEY } from '../src/api/mock/store'
import type { StoragePort } from '../src/api/mock/store'
import type { Dataset } from '../src/api/mock/schema'
import { createHttpClient } from '../src/api/http'
import { instantMs } from '../src/lib/date-time/wib'
import type { DemoScenario } from '../src/types'

const anchors = { ON_TIME: '2026-12-18T07:30:00+07:00', LATE: '2026-12-18T08:12:00+07:00' } as const
const clockSources = { wallNow: () => instantMs(anchors.ON_TIME), monotonicNow: () => 0 }
const instant = async () => {}
const employee = mockCredentials.employee
const hrd = mockCredentials.admin

class MemoryStorage implements StoragePort {
  values = new Map<string, string>()
  writes = 0
  getItem(key: string) { return this.values.get(key) ?? null }
  setItem(key: string, value: string) { this.writes++; this.values.set(key, value) }
}
function storageWith(datasets: Partial<Record<DemoScenario, Dataset>>) {
  const storage = new MemoryStorage()
  storage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, scenarios: datasets }))
  return storage
}
function client(options: { dev?: boolean; storage?: StoragePort; random?: () => number; delay?: () => Promise<void> } = {}) {
  return createMockClient({ dev: options.dev ?? true, storage: options.storage, clockSources,
    random: options.random ?? (() => 0.5), delay: options.delay ?? instant })
}
// Holds every latency until released, to interleave requests deterministically.
function gate() {
  const queue: (() => void)[] = []
  return { delay: () => new Promise<void>(resolve => queue.push(resolve)), release() { queue.shift()?.() }, get size() { return queue.length } }
}

test('login returns the session user from the fixture; me reflects it; logout clears it', async () => {
  const api = client()
  await assert.rejects(api.auth.me(), { status: 401, code: 'UNAUTHENTICATED' })
  const nadia = await api.auth.login(employee)
  assert.equal(nadia.name, 'Nadia Putri')
  assert.equal(nadia.role, 'EMPLOYEE')
  assert.equal(nadia.employeeId, 'EMP-001')
  assert.deepEqual(await api.auth.me(), nadia)
  await api.auth.logout()
  await assert.rejects(api.auth.me(), { status: 401 })
  const ratna = await api.auth.login(hrd)
  assert.equal(ratna.name, 'Ratna Wulandari')
  assert.equal(ratna.role, 'ADMIN_HRD')
  assert.equal(ratna.employeeId, null)
  assert.deepEqual(await api.auth.me(), ratna)
})

test('email is trimmed and case-insensitive; password is not trimmed', async () => {
  const api = client()
  const user = await api.auth.login({ email: `  ${employee.email.toUpperCase()} `, password: employee.password })
  assert.equal(user.email, employee.email)
  await api.auth.logout()
  for (const password of [` ${employee.password}`, `${employee.password} `, employee.password.toLowerCase()]) {
    await assert.rejects(api.auth.login({ email: employee.email, password }), { status: 401, code: 'INVALID_CREDENTIALS' })
  }
  await assert.rejects(api.auth.me(), { status: 401 })
})

test('wrong password, unknown, malformed and cross-role credentials share one generic 401', async () => {
  const api = client()
  const attempts = [
    { email: employee.email, password: 'salah' },
    { email: 'tidak.ada@dexa.example', password: employee.password },
    { email: hrd.email, password: employee.password },
    { email: employee.email, password: hrd.password },
    { email: 'bukan-email', password: employee.password },
    { email: '', password: '' },
  ]
  const messages = new Set<string>()
  for (const input of attempts) {
    await assert.rejects(api.auth.login(input), (error: Error & { status?: number; code?: string }) => {
      assert.equal(error.status, 401)
      assert.equal(error.code, 'INVALID_CREDENTIALS')
      messages.add(error.message)
      return true
    })
  }
  assert.equal(messages.size, 1)
  await assert.rejects(api.auth.me(), { status: 401 })
})

test('inactive and soft-deleted employees cannot log in, including quick login', async () => {
  const now = anchors.ON_TIME
  const inactive = createSeed('ON_TIME', now)
  inactive.employees[0]!.active = false
  const deleted = createSeed('ON_TIME', now)
  deleted.employees[0]!.deletedAt = now
  for (const dataset of [inactive, deleted]) {
    const api = client({ storage: storageWith({ ON_TIME: dataset }) })
    await assert.rejects(api.auth.login(employee), { status: 401, code: 'INVALID_CREDENTIALS' })
    await assert.rejects(api.demo!.login('EMPLOYEE'), { status: 401, code: 'INVALID_CREDENTIALS' })
    await assert.rejects(api.auth.me(), { status: 401 })
    // Other accounts in the same dataset are unaffected.
    assert.equal((await api.auth.login({ email: 'arya.pratama@dexa.example', password: employee.password })).name, 'Arya Pratama')
  }
})

test('an active session ends when the account is inactive in the scenario switched to', async () => {
  const late = createSeed('LATE', anchors.LATE)
  late.employees[0]!.active = false
  late.employees[0]!.deletedAt = anchors.LATE
  const api = client({ storage: storageWith({ LATE: late }) })
  await api.auth.login(employee)
  await api.demo!.setScenario('LATE')
  await assert.rejects(api.auth.me(), { status: 401 })
  await api.demo!.setScenario('ON_TIME')
  await assert.rejects(api.auth.me(), { status: 401 }, 'a dropped session is not resurrected')
})

test('demo quick login uses Nadia Putri and Ratna Wulandari and creates a real session', async () => {
  const api = client()
  const nadia = await api.demo!.login('EMPLOYEE')
  assert.equal(nadia.name, 'Nadia Putri')
  assert.deepEqual(await api.auth.me(), nadia)
  const ratna = await api.demo!.login('ADMIN_HRD')
  assert.equal(ratna.name, 'Ratna Wulandari')
  assert.equal(ratna.role, 'ADMIN_HRD')
  assert.deepEqual(await api.auth.me(), ratna)
  await assert.rejects(api.demo!.login('SUPERADMIN' as never), { status: 422, code: 'INVALID_ROLE' })
  assert.deepEqual(await api.auth.me(), ratna)
})

test('demo capabilities exist only in DEV mock; production mock still supports manual login; HTTP never fakes success', async () => {
  const production = client({ dev: false })
  assert.equal(production.demo, undefined)
  assert.equal((await production.auth.login(hrd)).role, 'ADMIN_HRD')
  // B6A: HTTP login is decided by the server (here rejected credentials); no demo, no fake session.
  const rejected = async () => new Response(JSON.stringify({ code: 'INVALID_CREDENTIALS', message: 'Email atau kata sandi tidak sesuai.' }), { status: 401 })
  const http = createHttpClient('https://api.example', { fetch: rejected })
  assert.equal(http.demo, undefined)
  await assert.rejects(http.auth.login(employee), { status: 401, code: 'INVALID_CREDENTIALS' })
  await assert.rejects(http.auth.me(), { status: 401 })
})

test('simulated failure rejects login before any session change; logout and demo controls are exempt', async () => {
  const api = client({ random: () => 0 })
  api.demo!.setFailureEnabled(true)
  await assert.rejects(api.auth.login(employee), { status: 500, code: 'SIMULATED_FAILURE' })
  assert.equal((await api.demo!.state()).failureEnabled, true)
  const user = await api.demo!.login('EMPLOYEE')
  await assert.rejects(api.auth.me(), { status: 500 })
  await api.auth.logout()
  api.demo!.setFailureEnabled(false)
  await assert.rejects(api.auth.me(), { status: 401 })
  assert.equal(user.name, 'Nadia Putri')
  assert.throws(() => api.demo!.setFailureEnabled('yes' as never), { status: 422 })
})

test('aborted login never creates a session', async () => {
  const api = client()
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(api.auth.login(employee, { signal: controller.signal }), { name: 'AbortError' })
  await assert.rejects(api.auth.me(), { status: 401 })
})

test('logout during an in-flight login wins; the stale login is discarded', async () => {
  const hold = gate()
  const api = client({ delay: hold.delay })
  const login = api.auth.login(employee)
  const logout = api.auth.logout()
  assert.equal(hold.size, 2)
  hold.release()
  hold.release()
  await assert.rejects(login, { name: 'AbortError' })
  await logout
  const me = api.auth.me()
  hold.release()
  await assert.rejects(me, { status: 401 })
})

test('a newer quick login supersedes an older one (no stale role)', async () => {
  const hold = gate()
  const api = client({ delay: hold.delay })
  const first = api.demo!.login('EMPLOYEE')
  const second = api.demo!.login('ADMIN_HRD')
  hold.release()
  hold.release()
  await assert.rejects(first, { name: 'AbortError' })
  assert.equal((await second).role, 'ADMIN_HRD')
  const me = api.auth.me()
  hold.release()
  assert.equal((await me).role, 'ADMIN_HRD')
})

test('demo state reports scenario, serverNow and failure flag; scenario and reset keep an active session', async () => {
  const storage = new MemoryStorage()
  const api = client({ storage })
  const initial = await api.demo!.state()
  assert.equal(initial.scenario, 'ON_TIME')
  assert.equal(initial.serverNow, new Date(instantMs(anchors.ON_TIME)).toISOString())
  assert.equal(initial.failureEnabled, false)
  const nadia = await api.demo!.login('EMPLOYEE')
  await api.demo!.setScenario('LATE')
  assert.equal((await api.demo!.state()).scenario, 'LATE')
  assert.deepEqual(await api.auth.me(), nadia)
  await api.demo!.reset()
  assert.equal((await api.demo!.state()).scenario, 'LATE')
  assert.deepEqual(await api.auth.me(), nadia)
  await assert.rejects(api.demo!.setScenario('TOMORROW' as never), { status: 422 })
})

test('switching roles in one tab keeps the dataset and the active scenario', async () => {
  const storage = new MemoryStorage()
  const api = client({ storage })
  await api.demo!.setScenario('LATE')
  const before = storage.getItem(STORAGE_KEY)
  const writes = storage.writes
  await api.demo!.login('EMPLOYEE')
  await api.auth.logout()
  await api.demo!.login('ADMIN_HRD')
  await api.auth.logout()
  await api.auth.login(employee)
  assert.equal((await api.demo!.state()).scenario, 'LATE')
  assert.equal(storage.getItem(STORAGE_KEY), before)
  assert.equal(storage.writes, writes)
})

test('credentials, tokens and the session never reach persisted storage', async () => {
  const storage = new MemoryStorage()
  const api = client({ storage })
  await api.auth.login(employee)
  await api.auth.logout()
  await api.auth.login(hrd)
  await api.demo!.setScenario('LATE')
  await api.demo!.reset()
  const serialized = [...storage.values.values()].join('\n')
  for (const forbidden of [employee.password, hrd.password, '"session"', '"password"', '"token"', 'ADMIN_HRD']) {
    assert.equal(serialized.includes(forbidden), false, forbidden)
  }
})
