import test from 'node:test'
import assert from 'node:assert/strict'
import { selectAdapter } from '../src/api/select-adapter'
import { createHttpClient } from '../src/api/http'
import { createMockClient } from '../src/api/mock'
import { ApiError, normalizeError } from '../src/api/errors'
import { abortableDelay, createTransport } from '../src/api/mock/transport'
import { admin } from '../src/api/mock/seed'
import type { User } from '../src/types'

test('invalid API modes reject clearly before either adapter loads', async () => {
  let calls = 0
  const loader = async () => { calls++; return createHttpClient('https://api.example') }
  for (const mode of [undefined, '', 'MOCK', 'invalid']) {
    await assert.rejects(selectAdapter({ mode, dev: true }, { mock: loader, http: loader }), { code: 'INVALID_API_MODE', status: 422 })
  }
  assert.equal(calls, 0)
})
test('HTTP requires valid base URL and never loads mock, even if HTTP fails', async () => {
  let mockCalls = 0
  const mock = async () => { mockCalls++; throw new Error('Fixture must not load') }
  // B6A: auth goes to the server (here a guest without session cookie), never to the mock.
  const guest = async () => new Response(JSON.stringify({ code: 'UNAUTHENTICATED', message: 'Silakan masuk terlebih dahulu.' }), { status: 401 })
  const http = async (url: string) => createHttpClient(url, { fetch: guest })
  for (const baseUrl of [undefined, '', '/api', 'file:///tmp', 'https://user:password@api.example']) {
    await assert.rejects(selectAdapter({ mode: 'http', baseUrl, dev: true }, { mock, http }), { code: 'INVALID_API_BASE_URL' })
  }
  const client = await selectAdapter({ mode: 'http', baseUrl: 'https://api.example', dev: true }, { mock, http })
  await assert.rejects(client.auth.me(), { status: 401, code: 'UNAUTHENTICATED' })
  // The S4 master stays a skeleton over HTTP: it fails explicitly instead of borrowing the mock.
  for (const pending of [() => client.employees.list({ page: 1, pageSize: 10 }), () => client.monitoring.employeeSummary('EMP-001', '2026-12')]) {
    await assert.rejects(pending(), { status: 501, code: 'NOT_IMPLEMENTED' })
  }
  await assert.rejects(selectAdapter({ mode: 'http', baseUrl: 'https://api.example', dev: true }, { mock, http: async () => { throw new Error('HTTP failed') } }), /HTTP failed/)
  assert.equal(mockCalls, 0)
  assert.equal(client.demo, undefined)
})
test('mock demo capabilities are absent in production; no fabricated successful login', async () => {
  const production = createMockClient({ dev: false })
  assert.equal(production.demo, undefined)
  const development = createMockClient({ dev: true })
  assert.ok(development.demo)
  await assert.rejects(development.auth.me(), { status: 401 })
  await assert.rejects(development.monitoring.photo('anything'), { status: 401 })
  // S1 implements demo.login (deferred with 501 in S0): it must create a real adapter
  // session that auth.me confirms. S3B implements HRD monitoring, so an unknown record is a 404
  // there; S4 implements the master and Detail Karyawan, so no mock endpoint answers 501 any more.
  const user = await development.demo.login('ADMIN_HRD')
  assert.equal(user.role, 'ADMIN_HRD')
  assert.deepEqual(await development.auth.me(), user)
  await assert.rejects(development.monitoring.photo('anything'), { code: 'ATTENDANCE_NOT_FOUND', status: 404 })
  const summary = await development.monitoring.employeeSummary('EMP-001', '2026-12')
  assert.deepEqual([summary.employeeId, summary.month], ['EMP-001', '2026-12'])
  await assert.rejects(development.employees.detail('anything'), { code: 'EMPLOYEE_NOT_FOUND', status: 404 })
})
test('abortable latency honors cancellation before and during delay', async () => {
  const controller = new AbortController()
  const pending = abortableDelay(500, controller.signal)
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  await assert.rejects(abortableDelay(500, controller.signal), { name: 'AbortError' })
  await abortableDelay(0)
})
test('transport latency spans 300–700ms; failure defaults off', async () => {
  for (const [random, expected] of [[0, 300], [0.999999, 700]] as const) {
    const transport = createTransport({ session: () => admin, random: () => random,
      delay: async duration => { assert.equal(duration, expected) } })
    assert.equal(await transport.request(() => 'ok', { role: 'ADMIN_HRD' }), 'ok')
  }
})
test('auth and role checks occur before failure and are rechecked after latency', async () => {
  let session: User | null = null, delayed = false
  const transport = createTransport({ session: () => session, random: () => 0,
    delay: async () => { delayed = true; session = null } })
  transport.setFailureEnabled(true)
  await assert.rejects(transport.request(() => 'no'), { status: 401 })
  assert.equal(delayed, false)
  session = admin
  await assert.rejects(transport.request(() => 'no', { role: 'EMPLOYEE' }), { status: 403 })
  assert.equal(delayed, false)
  await assert.rejects(transport.request(() => 'no', { role: 'ADMIN_HRD' }), { status: 401 })
  assert.equal(delayed, true)
})
test('failure toggle precedes mutation, has 20% threshold, excludes logout', async () => {
  let random = 0, mutated = false
  const transport = createTransport({ session: () => admin, random: () => random, delay: async () => {} })
  transport.setFailureEnabled(true)
  await assert.rejects(transport.request(() => { mutated = true }), { status: 500 })
  assert.equal(mutated, false)
  random = 0.2
  await transport.request(() => { mutated = true })
  assert.equal(mutated, true)
  random = 0
  await transport.request(() => {}, { guest: true, failureExempt: true })
})
test('abort is preserved and unknown errors normalize to network error', () => {
  const abort = new DOMException('Aborted', 'AbortError')
  assert.equal(normalizeError(abort), abort)
  const known = new ApiError(403, 'FORBIDDEN', 'Tidak diizinkan.')
  assert.equal(normalizeError(known), known)
  assert.equal((normalizeError(new TypeError('fetch')) as ApiError).status, 0)
})
