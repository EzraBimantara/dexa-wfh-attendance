import test from 'node:test'
import assert from 'node:assert/strict'
import { QueryClient } from '@tanstack/react-query'
import { createMockClient } from '../src/api/mock'
import { mockCredentials } from '../src/api/mock/auth'
import { ApiError } from '../src/api/errors'
import type { ApiClient } from '../src/api/client'
import { authKey, clearUserQueries, domainKey } from '../src/api/query-keys'
import { createSessionController, loginFailure, readSession, sessionIssue } from '../src/features/auth/session'
import { instantMs } from '../src/lib/date-time/wib'
import type { User } from '../src/types'

const mode = 'mock'
const key = authKey(mode)
const clockSources = { wallNow: () => instantMs('2026-12-18T07:30:00+07:00'), monotonicNow: () => 0 }

function setup(options: { dev?: boolean; demoAvailable?: boolean } = {}) {
  const api = createMockClient({ dev: options.dev ?? true, clockSources, random: () => 0.5, delay: async () => {} })
  const calls = { login: 0, logout: 0, demoLogin: 0, me: 0 }
  // Counting wrapper: proves each transition reaches the adapter exactly once.
  const counted: ApiClient = {
    ...api,
    auth: {
      login: (input, opt) => { calls.login++; return api.auth.login(input, opt) },
      me: opt => { calls.me++; return api.auth.me(opt) },
      logout: opt => { calls.logout++; return api.auth.logout(opt) },
    },
    ...(api.demo ? { demo: { ...api.demo, login: role => { calls.demoLogin++; return api.demo!.login(role) } } } : {}),
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const busy: boolean[] = []
  const controller = createSessionController({ api: counted, client, mode,
    demoAvailable: options.demoAvailable ?? !!api.demo, onBusyChange: value => busy.push(value) })
  return { api: counted, raw: api, client, controller, calls, busy }
}
const domainKeys = (client: QueryClient) => client.getQueryCache().findAll().map(query => query.queryKey).filter(queryKey => queryKey[0] !== 'auth')

test('login writes the session user into the auth query; role comes from the response', async () => {
  const { controller, client, calls, busy } = setup()
  const user = await controller.login(mockCredentials.employee)
  assert.equal(user?.role, 'EMPLOYEE')
  assert.deepEqual(client.getQueryData(key), user)
  assert.equal(calls.login, 1)
  assert.deepEqual(busy, [true, false])
})

test('double submit and double click run one transition; the duplicate resolves null', async () => {
  const { controller, calls } = setup()
  const [first, second] = await Promise.all([controller.login(mockCredentials.employee), controller.login(mockCredentials.employee)])
  assert.equal(first?.name, 'Nadia Putri')
  assert.equal(second, null)
  assert.equal(calls.login, 1)
  const [quick, duplicate] = await Promise.all([controller.demoLogin('ADMIN_HRD'), controller.demoLogin('ADMIN_HRD')])
  assert.equal(quick?.role, 'ADMIN_HRD')
  assert.equal(duplicate, null)
  assert.equal(calls.demoLogin, 1)
})

test('failed login never retries automatically and leaves no session', async () => {
  const { controller, client, calls } = setup()
  await assert.rejects(controller.login({ email: mockCredentials.employee.email, password: 'salah' }), { status: 401 })
  assert.equal(calls.login, 1)
  assert.equal(client.getQueryData(key), undefined)
  assert.equal(controller.busy, false)
})

test('quick login is refused without DEV + mock demo capability', async () => {
  for (const options of [{ dev: false }, { dev: true, demoAvailable: false }]) {
    const { controller, calls, client } = setup(options)
    await assert.rejects(controller.demoLogin('ADMIN_HRD'), { status: 403, code: 'DEMO_UNAVAILABLE' })
    await assert.rejects(controller.changeDemo(() => {}), { status: 403 })
    assert.equal(calls.demoLogin, 0)
    assert.equal(client.getQueryData(key), undefined)
  }
})

test('logout calls auth.logout once, cancels requests, clears caches, then signals in the same state', async () => {
  const { controller, client, calls } = setup()
  const nadia = (await controller.demoLogin('EMPLOYEE'))!
  client.setQueryData(domainKey(mode, 'ON_TIME', nadia, 'attendance', 'state'), { private: true })
  let aborted = false
  const inflight = client.fetchQuery({ queryKey: domainKey(mode, 'ON_TIME', nadia, 'attendance', 'calendar'),
    queryFn: ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => { aborted = true; reject(signal.reason) })) })
  let cleaned = 0
  const unregister = controller.onSessionEnd(() => { cleaned++ })
  let seen: unknown = 'not called'
  const results = await Promise.all([
    controller.logout(() => { seen = client.getQueryData(key) }),
    controller.logout(() => { seen = 'second call must not run' }),
  ])
  await assert.rejects(inflight)
  assert.deepEqual(results, [true, false])
  assert.equal(calls.logout, 1)
  assert.equal(aborted, true)
  assert.equal(seen, null, 'navigation callback runs after the session is cleared')
  assert.deepEqual(domainKeys(client), [])
  assert.equal(cleaned, 1)
  unregister()
  await controller.demoLogin('ADMIN_HRD')
  await controller.logout()
  assert.equal(cleaned, 1, 'unregistered cleanup is not called again')
})

test('switching account never shows the previous user data (cache isolation)', async () => {
  const { controller, client } = setup()
  const nadia = (await controller.demoLogin('EMPLOYEE'))!
  const nadiaKey = domainKey(mode, 'ON_TIME', nadia, 'employees', 'self')
  client.setQueryData(nadiaKey, { name: nadia.name })
  await controller.logout()
  const ratna = (await controller.demoLogin('ADMIN_HRD'))!
  assert.equal(client.getQueryData(nadiaKey), undefined)
  assert.notDeepEqual(domainKey(mode, 'ON_TIME', ratna, 'employees', 'self'), nadiaKey)
  assert.deepEqual(client.getQueryData(key), ratna)
  // A direct sign-in over an existing session also drops the old user's queries.
  client.setQueryData(domainKey(mode, 'ON_TIME', ratna, 'monitoring', 'summary'), { total: 17 })
  await controller.login(mockCredentials.employee)
  assert.deepEqual(domainKeys(client), [])
})

test('logout failure keeps the session; 401 from logout counts as signed out', async () => {
  const { client, raw } = setup()
  const user = await raw.demo!.login('EMPLOYEE')
  const failing = { ...raw, auth: { ...raw.auth, logout: async () => { throw new ApiError(0, 'NETWORK_ERROR', 'offline') } } }
  const controller = createSessionController({ api: failing, client, mode, demoAvailable: true })
  client.setQueryData(key, user)
  let navigated = false
  await assert.rejects(controller.logout(() => { navigated = true }), { status: 0 })
  assert.deepEqual(client.getQueryData(key), user)
  assert.equal(navigated, false)
  const expired = { ...raw, auth: { ...raw.auth, logout: async () => { throw new ApiError(401, 'UNAUTHENTICATED', 'gone') } } }
  const second = createSessionController({ api: expired, client, mode, demoAvailable: true })
  assert.equal(await second.logout(() => { navigated = true }), true)
  assert.equal(client.getQueryData(key), null)
  assert.equal(navigated, true)
})

test('readSession maps 401 to guest, keeps other failures as errors and drops data of a changed account', async () => {
  const { raw, client } = setup()
  assert.equal(await readSession(raw, client, mode), null)
  const nadia = await raw.demo!.login('EMPLOYEE')
  client.setQueryData(key, nadia)
  client.setQueryData(domainKey(mode, 'ON_TIME', nadia, 'x'), 1)
  assert.deepEqual(await readSession(raw, client, mode), nadia)
  assert.equal(domainKeys(client).length, 1, 'same account keeps its cache')
  await raw.demo!.login('ADMIN_HRD')
  assert.equal((await readSession(raw, client, mode))?.role, 'ADMIN_HRD')
  assert.deepEqual(domainKeys(client), [], 'changed account drops cache')
  client.setQueryData(domainKey(mode, 'ON_TIME', nadia, 'y'), 1)
  client.setQueryData(key, await raw.auth.me())
  await raw.auth.logout()
  assert.equal(await readSession(raw, client, mode), null)
  assert.deepEqual(domainKeys(client), [], 'expired session drops cache')
  for (const status of [0, 403, 500, 501]) {
    const broken = { ...raw, auth: { ...raw.auth, me: async () => { throw new ApiError(status, 'X', 'x') } } }
    await assert.rejects(readSession(broken, client, mode), { status })
  }
})

test('readSession ends local session resources only when the account ends or changes', async () => {
  const { raw, client } = setup()
  let ended = 0
  const onEnd = () => { ended++ }
  const nadia = await raw.demo!.login('EMPLOYEE')
  client.setQueryData(key, nadia)
  await readSession(raw, client, mode, undefined, onEnd)
  assert.equal(ended, 0, 'same account keeps camera, previews and dialogs')
  await raw.demo!.login('ADMIN_HRD')
  await readSession(raw, client, mode, undefined, onEnd)
  assert.equal(ended, 1, 'another account replaced the session')
  client.setQueryData(key, await raw.auth.me())
  await raw.auth.logout()
  await readSession(raw, client, mode, undefined, onEnd)
  assert.equal(ended, 2, 'the session ended')
})

test('changeDemo clears domain data, runs the action once and revalidates the session', async () => {
  const { controller, client, raw } = setup()
  const nadia = (await controller.demoLogin('EMPLOYEE'))!
  client.setQueryData(domainKey(mode, 'ON_TIME', nadia, 'attendance', 'state'), { state: 'TEPAT_WAKTU' })
  assert.equal(client.getQueryState(key)?.isInvalidated, false)
  let actions = 0
  assert.equal(await controller.changeDemo(async () => { actions++; await raw.demo!.setScenario('LATE') }), true)
  assert.equal(actions, 1)
  assert.deepEqual(domainKeys(client), [])
  assert.equal(client.getQueryState(key)?.isInvalidated, true, 'auth/me is revalidated after a scenario change')
  assert.equal((await raw.demo!.state()).scenario, 'LATE')
  assert.deepEqual(await raw.auth.me(), nadia, 'scenario switch keeps the session')
})

test('clearUserQueries keeps the session key and drops mutations', async () => {
  const client = new QueryClient()
  const user = { id: 'EMP-001', employeeId: 'EMP-001', role: 'EMPLOYEE', name: 'N', email: 'n@dexa.example', avatarUrl: null } satisfies User
  client.setQueryData(key, user)
  client.setQueryData(domainKey(mode, null, user, 'a'), 1)
  client.getMutationCache().build(client, { mutationFn: async () => 1 })
  await clearUserQueries(client)
  assert.deepEqual(client.getQueryData(key), user)
  assert.deepEqual(domainKeys(client), [])
  assert.equal(client.getMutationCache().getAll().length, 0)
})

test('error classification separates guest, forbidden, unavailable and network', () => {
  assert.equal(sessionIssue(new ApiError(403, 'FORBIDDEN', 'x')), 'forbidden')
  assert.equal(sessionIssue(new ApiError(501, 'NOT_IMPLEMENTED', 'x')), 'unavailable')
  assert.equal(sessionIssue(new ApiError(0, 'NETWORK_ERROR', 'x')), 'network')
  assert.equal(sessionIssue(new ApiError(503, 'X', 'x')), 'network')
  assert.equal(sessionIssue(new ApiError(418, 'X', 'x')), 'error')
  assert.equal(loginFailure(new ApiError(401, 'INVALID_CREDENTIALS', 'x')), 'credentials')
  assert.equal(loginFailure(new ApiError(422, 'X', 'x')), 'credentials')
  assert.equal(loginFailure(new ApiError(500, 'SIMULATED_FAILURE', 'x')), 'network')
  assert.equal(loginFailure(new ApiError(0, 'NETWORK_ERROR', 'x')), 'network')
  assert.equal(loginFailure(new ApiError(501, 'NOT_IMPLEMENTED', 'x')), 'unavailable')
  assert.equal(loginFailure(new TypeError('Failed to fetch')), 'network')
  assert.equal(loginFailure(new DOMException('x', 'AbortError')), null)
})

// ---- S2: a scenario switch or reset ends per-session UI resources (camera, previews, dialog) ----

test('changeDemo runs every onSessionEnd cleanup once, before the action, and still clears domain data and revalidates', async () => {
  const { controller, client, raw } = setup()
  const nadia = (await controller.demoLogin('EMPLOYEE'))!
  client.setQueryData(domainKey(mode, 'ON_TIME', nadia, 'attendance', 'state'), { state: 'TEPAT_WAKTU' })
  assert.equal(client.getQueryState(key)?.isInvalidated, false)
  const log: string[] = []
  controller.onSessionEnd(() => { log.push('camera') })
  controller.onSessionEnd(() => { log.push('failing'); throw new Error('cleanup failed') })
  controller.onSessionEnd(() => { log.push('dialog') })
  const unregister = controller.onSessionEnd(() => { log.push('unregistered') })
  unregister()
  assert.equal(await controller.changeDemo(async () => { log.push('action'); await raw.demo!.setScenario('LATE') }), true)
  assert.deepEqual(log, ['camera', 'failing', 'dialog', 'action'], 'each cleanup once, a failing one does not block, all before the action')
  assert.deepEqual(domainKeys(client), [])
  assert.equal(client.getQueryState(key)?.isInvalidated, true, 'auth/me is revalidated after a scenario change')
  assert.equal((await raw.demo!.state()).scenario, 'LATE')
  assert.deepEqual(await raw.auth.me(), nadia, 'scenario switch keeps the session')
  assert.equal(controller.busy, false)
  // Registrations persist: the next change (a reset) runs each cleanup once more.
  log.length = 0
  assert.equal(await controller.changeDemo(async () => { log.push('reset'); await raw.demo!.reset() }), true)
  assert.deepEqual(log, ['camera', 'failing', 'dialog', 'reset'])
})

test('a concurrent, refused or failing changeDemo never runs cleanups twice or out of order', async () => {
  const { controller, raw } = setup()
  await controller.demoLogin('EMPLOYEE')
  const log: string[] = []
  controller.onSessionEnd(() => { log.push('cleanup') })
  const results = await Promise.all([
    controller.changeDemo(async () => { log.push('first'); await raw.demo!.setScenario('CLOSED') }),
    controller.changeDemo(() => { log.push('second') }),
  ])
  assert.deepEqual(results, [true, false])
  assert.deepEqual(log, ['cleanup', 'first'], 'the ignored duplicate runs neither cleanups nor its action')
  // A failing action still ended the local session first and leaves the controller usable.
  log.length = 0
  await assert.rejects(controller.changeDemo(() => { log.push('broken'); throw new Error('scenario failed') }), /scenario failed/)
  assert.deepEqual(log, ['cleanup', 'broken'])
  assert.equal(controller.busy, false)
  // Without the DEV + mock demo capability nothing ends and nothing runs.
  const refused = setup({ dev: true, demoAvailable: false })
  let cleaned = 0
  refused.controller.onSessionEnd(() => { cleaned++ })
  await assert.rejects(refused.controller.changeDemo(() => { cleaned += 100 }), { status: 403 })
  assert.equal(cleaned, 0)
})
