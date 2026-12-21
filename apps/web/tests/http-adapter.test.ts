import test from 'node:test'
import assert from 'node:assert/strict'
import { createHttpClient } from '../src/api/http'
import type { FetchLike } from '../src/api/http/request'
import { ApiError } from '../src/api/errors'
import { createKeyManager, settleSubmit, submitMessages } from '../src/features/attendance/submit-flow'
import type { AttendanceLocation, AttendanceRecord, Employee, User } from '../src/types'

// B6A HTTP adapter against an in-memory fetch: routes, cookie credentials, CSRF memory, ErrorBody,
// multipart payloads and session isolation. No network and no mock adapter are involved.

const BASE = 'http://127.0.0.1:3000/api/'
const nadia: User = { id: '11', name: 'Nadia Putri', email: 'nadia.putri@dexa.example', avatarUrl: null, role: 'EMPLOYEE', employeeId: '1' }
const budi: User = { id: '12', name: 'Budi Hartono', email: 'budi.hartono@dexa.example', avatarUrl: null, role: 'EMPLOYEE', employeeId: '2' }
const ratna: User = { id: '1', name: 'Ratna Wulandari', email: 'ratna.wulandari@dexa.example', avatarUrl: null, role: 'ADMIN_HRD', employeeId: null }
const self = { id: '1', nik: 'EMP-001', name: 'Nadia Putri', avatarUrl: 'http://127.0.0.1:3000/api/employees/1/avatar?v=2' } as unknown as Employee
const record: AttendanceRecord = {
  id: '136', employeeId: '1', date: '2026-12-21', checkedInAt: '2026-12-21T00:45:10.000Z',
  locationLabel: 'Akurasi ±18 m', status: 'HADIR', lateMinutes: 0,
}
const location: AttendanceLocation = { latitude: 0, longitude: -0.5, accuracyMeters: 0, capturedAt: '2026-12-21T00:44:58.000Z' }
const photo = () => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'bukti.jpg', { type: 'image/jpeg' })

interface Call { url: URL; method: string; headers: Headers; init: RequestInit }
function server(routes: Record<string, (call: Call) => Response | Promise<Response>>) {
  const calls: Call[] = []
  const fetch: FetchLike = async (input, init) => {
    const call = { url: new URL(input), method: init.method ?? 'GET', headers: new Headers(init.headers), init }
    calls.push(call)
    const route = routes[`${call.method} ${call.url.pathname}`]
    if (!route) throw new Error(`Rute tidak terduga: ${call.method} ${call.url.pathname}`)
    return route(call)
  }
  const to = (method: string, path: string) => calls.filter(call => call.method === method && call.url.pathname === path)
  return { calls, fetch, to }
}
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })
const signIn = (user: User, token: string) => () => json(200, user, { 'X-CSRF-Token': token })
const credentials = { email: nadia.email, password: 'sandi-uji' }

function parts(body: unknown): Record<string, string> {
  assert.ok(body instanceof FormData)
  const result: Record<string, string> = {}
  for (const [name, value] of body.entries()) result[name] = typeof value === 'string' ? value : `file:${value.name}:${value.size}:${value.type}`
  return result
}

test('HTTP adapter maps the ten Karyawan operations onto the B1–B5 routes with cookie credentials', async () => {
  const api = server({
    'POST /api/auth/login': signIn(nadia, 'csrf-nadia'),
    'GET /api/auth/me': signIn(nadia, 'csrf-nadia'),
    'GET /api/employees/me': () => json(200, self),
    'GET /api/attendance/state': () => json(200, { state: 'DITUTUP' }),
    'GET /api/attendance/calendar': () => json(200, []),
    'GET /api/attendance/history': () => json(200, { items: [], page: 2, pageSize: 8, totalItems: 0 }),
    'GET /api/attendance/a%2Fb/receipt': () => json(200, record),
  })
  const client = createHttpClient(BASE, { fetch: api.fetch })
  // B2 normalizes the email; the password is sent exactly as typed. The user comes from the server.
  assert.deepEqual(await client.auth.login({ email: '  Nadia.Putri@DEXA.example ', password: ' Sandi Spasi ' }), nadia)
  const login = api.to('POST', '/api/auth/login')[0]
  assert.equal(login?.url.href, 'http://127.0.0.1:3000/api/auth/login')
  assert.equal(login?.headers.get('Content-Type'), 'application/json')
  assert.deepEqual(JSON.parse(String(login?.init.body)), { email: 'nadia.putri@dexa.example', password: ' Sandi Spasi ' })
  assert.deepEqual(await client.auth.me(), nadia)
  assert.deepEqual(await client.employees.self(), self)
  await client.attendance.state()
  await client.attendance.calendar('2026-12')
  await client.attendance.history({ month: '2026-12', page: 2, pageSize: 8, status: 'TERLAMBAT', sort: { field: 'lateMinutes', direction: 'desc' } })
  assert.deepEqual(await client.attendance.receipt('a/b'), record)
  assert.equal(api.to('GET', '/api/attendance/calendar')[0]?.url.search, '?month=2026-12')
  // sort → sortBy + direction; an unset search is omitted, never sent as "undefined".
  assert.equal(api.to('GET', '/api/attendance/history')[0]?.url.search,
    '?month=2026-12&page=2&pageSize=8&status=TERLAMBAT&sortBy=lateMinutes&direction=desc')
  for (const call of api.calls) {
    assert.equal(call.init.credentials, 'include')
    assert.ok(call.url.pathname.startsWith('/api/') && !call.url.pathname.startsWith('/api/api/'), call.url.pathname)
    if (call.method !== 'GET') continue
    assert.equal(call.init.body, undefined)
    assert.equal(call.headers.get('Content-Type'), null)
    assert.equal(call.headers.get('X-CSRF-Token'), null)
  }
  // Without a trailing slash the prefix stays single as well.
  await createHttpClient('http://127.0.0.1:3000/api', { fetch: api.fetch }).attendance.state()
  assert.equal(api.calls.at(-1)?.url.href, 'http://127.0.0.1:3000/api/attendance/state')
  assert.throws(() => createHttpClient('http://127.0.0.1:3000/api?x=1'), { code: 'INVALID_API_BASE_URL' })
  // The B6B operations stay explicit 501s and never reach the network.
  const before = api.calls.length
  await assert.rejects(client.monitoring.summary({}), { status: 501, code: 'NOT_IMPLEMENTED' })
  await assert.rejects(client.employees.list({ page: 1, pageSize: 10 }), { status: 501, code: 'NOT_IMPLEMENTED' })
  assert.equal(api.calls.length, before)
  assert.equal(client.demo, undefined)
})

test('logout sends the CSRF token, accepts 204 without a body and only then forgets the session', async () => {
  let logouts = 0
  const api = server({
    'POST /api/auth/login': signIn(nadia, 'csrf-nadia'),
    'POST /api/auth/logout': () => {
      logouts++
      if (logouts === 1) throw new TypeError('Failed to fetch')
      return new Response(null, { status: 204 })
    },
    'GET /api/auth/me': () => json(401, { code: 'UNAUTHENTICATED', message: 'Silakan masuk terlebih dahulu.' }),
  })
  const client = createHttpClient(BASE, { fetch: api.fetch })
  await client.auth.login(credentials)
  // An unreachable server is no successful logout; the token stays for the retry.
  await assert.rejects(client.auth.logout(), { status: 0, code: 'NETWORK_ERROR' })
  assert.equal(await client.auth.logout(), undefined)
  assert.deepEqual(api.to('POST', '/api/auth/logout').map(call => call.headers.get('X-CSRF-Token')), ['csrf-nadia', 'csrf-nadia'])
  // Signed out: the next private action has no token, so me runs first and answers 401.
  await assert.rejects(client.employees.updateOwnPhoto(photo()), { status: 401, code: 'UNAUTHENTICATED' })
  assert.equal(api.to('GET', '/api/auth/me').length, 1)
  assert.equal(api.to('PUT', '/api/employees/me/photo').length, 0)
})

test('ErrorBody, non-JSON failures, network failures and aborts keep the ApiError contract', async () => {
  const api = server({
    'GET /api/attendance/history': () => json(422, { code: 'INVALID_MONTH', message: 'Bulan tidak valid.', fields: { month: ['Gunakan format YYYY-MM.'] } }),
    'GET /api/attendance/state': () => new Response('<html>Bad gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } }),
    'GET /api/attendance/calendar': () => { throw new TypeError('Failed to fetch') },
    'GET /api/attendance/7/receipt': () => json(403, { code: 'FORBIDDEN', message: 'Anda tidak memiliki akses ke fitur ini.' }),
    'GET /api/employees/me': call => new Promise<Response>((_, reject) => {
      const abort = () => reject(new DOMException('Request dibatalkan.', 'AbortError'))
      if (call.init.signal?.aborted) abort()
      else call.init.signal?.addEventListener('abort', abort)
    }),
  })
  const client = createHttpClient(BASE, { fetch: api.fetch })
  const invalid = await client.attendance.history({ month: '2026-13', page: 1, pageSize: 8 }).catch((error: unknown) => error)
  assert.ok(invalid instanceof ApiError)
  assert.deepEqual([invalid.status, invalid.code, invalid.message, invalid.fields], [422, 'INVALID_MONTH', 'Bulan tidak valid.', { month: ['Gunakan format YYYY-MM.'] }])
  await assert.rejects(client.attendance.state(), { status: 502, code: 'INTERNAL_ERROR', message: 'Terjadi kesalahan pada server. Coba lagi nanti.' })
  await assert.rejects(client.attendance.calendar('2026-12'), { status: 0, code: 'NETWORK_ERROR' })
  await assert.rejects(client.attendance.receipt('7'), { status: 403, code: 'FORBIDDEN' })
  const controller = new AbortController()
  const pending = client.employees.self({ signal: controller.signal })
  controller.abort()
  const aborted = await pending.catch((error: unknown) => error)
  assert.ok(aborted instanceof Error && aborted.name === 'AbortError' && !(aborted instanceof ApiError), 'abort stays silent, not an ApiError')
})

test('a rejected CSRF token is refreshed once through me and never re-sent automatically', async () => {
  const api = server({
    'POST /api/auth/login': signIn(nadia, 'csrf-old'),
    'GET /api/auth/me': () => json(200, nadia, { 'X-CSRF-Token': 'csrf-new' }),
    'PUT /api/employees/me/photo': call => call.headers.get('X-CSRF-Token') === 'csrf-new' ? json(200, self)
      : json(403, { code: 'CSRF_TOKEN_INVALID', message: 'Permintaan tidak dapat diverifikasi. Muat ulang halaman lalu coba lagi.' }),
    'POST /api/attendance': () => json(403, { code: 'CSRF_TOKEN_INVALID', message: 'Permintaan tidak dapat diverifikasi.' }),
  })
  const client = createHttpClient(BASE, { fetch: api.fetch })
  await client.auth.login(credentials)
  await assert.rejects(client.employees.updateOwnPhoto(photo()), { status: 403, code: 'CSRF_TOKEN_INVALID' })
  assert.equal(api.to('GET', '/api/auth/me').length, 1)
  assert.equal(api.to('PUT', '/api/employees/me/photo').length, 1, 'no automatic resend')
  // The UI's own retry then carries the refreshed token.
  assert.deepEqual(await client.employees.updateOwnPhoto(photo()), self)
  assert.deepEqual(api.to('PUT', '/api/employees/me/photo').map(call => call.headers.get('X-CSRF-Token')), ['csrf-old', 'csrf-new'])
  assert.equal(api.to('GET', '/api/auth/me').length, 1)
  // In the attendance dialog the same rejection is the existing explicit retry, not "forbidden".
  const settled = await settleSubmit(() => client.attendance.submit({ photo: photo(), location, idempotencyKey: 'kunci-uji-0123456789' }), async () => null)
  assert.equal(settled.kind, 'retry')
  assert.equal(api.to('POST', '/api/attendance').length, 1, 'no automatic resend')

  // Another account took over the cookie: the old action is dropped as a session change.
  const switched = server({
    'POST /api/auth/login': signIn(nadia, 'csrf-nadia'),
    'GET /api/auth/me': () => json(200, budi, { 'X-CSRF-Token': 'csrf-budi' }),
    'POST /api/attendance': () => json(403, { code: 'CSRF_TOKEN_INVALID', message: 'Permintaan tidak dapat diverifikasi.' }),
    'GET /api/employees/me': () => json(200, self),
  })
  const other = createHttpClient(BASE, { fetch: switched.fetch })
  await other.auth.login(credentials)
  await assert.rejects(other.attendance.submit({ photo: photo(), location, idempotencyKey: 'kunci-uji-0123456789' }), { status: 401, code: 'SESSION_CHANGED' })
  assert.equal(switched.to('POST', '/api/attendance').length, 1)
  // Until the app reads that account through auth.me, nothing is sent as it (no cookie or token use).
  await assert.rejects(other.attendance.submit({ photo: photo(), location, idempotencyKey: 'kunci-uji-0123456789' }), { status: 401, code: 'SESSION_CHANGED' })
  await assert.rejects(other.employees.self(), { status: 401, code: 'SESSION_CHANGED' })
  assert.equal(switched.to('POST', '/api/attendance').length, 1)
  assert.equal(switched.to('GET', '/api/employees/me').length, 0)
  assert.deepEqual(await other.auth.me(), budi)
  assert.deepEqual(await other.employees.self(), self)
})

test('submit and profile photo send multipart payloads and map field errors to the form fields', async () => {
  const api = server({
    'POST /api/auth/login': signIn(nadia, 'csrf-nadia'),
    'POST /api/attendance': () => json(422, { code: 'VALIDATION_ERROR', message: 'Data absensi belum valid.', fields: {
      latitude: ['Latitude tidak valid.'], capturedAt: ['Waktu lokasi tidak valid.'], 'Idempotency-Key': ['Idempotency key tidak valid.'], photo: ['Foto wajib diisi.'],
    } }),
    'PUT /api/employees/me/photo': () => json(413, { code: 'PHOTO_TOO_LARGE', message: 'Ukuran foto profil maksimal 2 MB.', fields: { profilePhoto: ['Ukuran foto profil maksimal 2 MB.'] } }),
  })
  const client = createHttpClient(BASE, { fetch: api.fetch })
  await client.auth.login(credentials)
  const rejected = await client.attendance.submit({ photo: photo(), location, idempotencyKey: 'kunci-uji-0123456789' }).catch((error: unknown) => error)
  assert.ok(rejected instanceof ApiError)
  assert.deepEqual(rejected.fields, {
    'location.latitude': ['Latitude tidak valid.'], 'location.capturedAt': ['Waktu lokasi tidak valid.'],
    idempotencyKey: ['Idempotency key tidak valid.'], photo: ['Foto wajib diisi.'],
  })
  const submit = api.to('POST', '/api/attendance')[0]
  // FormData: the browser sets multipart Content-Type and boundary. Zero is a valid coordinate.
  assert.equal(submit?.headers.get('Content-Type'), null)
  assert.equal(submit?.headers.get('Idempotency-Key'), 'kunci-uji-0123456789')
  assert.equal(submit?.headers.get('X-CSRF-Token'), 'csrf-nadia')
  assert.deepEqual(parts(submit?.init.body), {
    photo: 'file:bukti.jpg:4:image/jpeg', latitude: '0', longitude: '-0.5', accuracyMeters: '0', capturedAt: location.capturedAt,
  })
  // Through the S2 submit flow the mapped fields reach the location and photo messages.
  const outcome = await settleSubmit(() => client.attendance.submit({ photo: photo(), location, idempotencyKey: 'kunci-uji-0123456789' }), async () => null)
  assert.deepEqual(outcome, { kind: 'invalid', message: submitMessages.invalid, fields: { location: 'Latitude tidak valid.', photo: 'Foto wajib diisi.' } })

  await assert.rejects(client.employees.updateOwnPhoto(photo()), (error: unknown) => {
    assert.ok(error instanceof ApiError)
    assert.deepEqual([error.status, error.code, error.message, error.fields], [413, 'PHOTO_TOO_LARGE', 'Ukuran foto profil maksimal 2 MB.', { photo: ['Ukuran foto profil maksimal 2 MB.'] }])
    return true
  })
  const upload = api.to('PUT', '/api/employees/me/photo')[0]
  assert.equal(upload?.headers.get('Content-Type'), null)
  assert.equal(upload?.headers.get('X-CSRF-Token'), 'csrf-nadia')
  assert.deepEqual(parts(upload?.init.body), { profilePhoto: 'file:bukti.jpg:4:image/jpeg' })
})

test('a lost submit response is resynced first; the explicit retry repeats key and payload', async () => {
  let posts = 0
  const api = server({
    'POST /api/auth/login': signIn(nadia, 'csrf-nadia'),
    'POST /api/attendance': () => {
      posts++
      if (posts === 1) throw new TypeError('Failed to fetch')
      // A replay answers 201 with the original record; the header is metadata only.
      return json(201, record, { 'Idempotency-Replayed': 'true' })
    },
    'GET /api/attendance/state': () => json(200, { serverNow: '2026-12-21T00:46:00.000Z', date: '2026-12-21', state: 'TEPAT_WAKTU', canSubmit: true, cutoffAt: '2026-12-21T01:00:00.000Z' }),
  })
  const client = createHttpClient(BASE, { fetch: api.fetch })
  await client.auth.login(credentials)
  const keys = createKeyManager()
  const evidence = photo()
  const attempt = () => settleSubmit(
    () => client.attendance.submit({ photo: evidence, location, idempotencyKey: keys.keyFor(evidence, location) }),
    () => client.attendance.state(),
  )
  assert.deepEqual(await attempt(), { kind: 'retry', message: submitMessages.retry })
  assert.equal(api.to('GET', '/api/attendance/state').length, 1, 'state is checked before a retry is offered')
  assert.deepEqual(await attempt(), { kind: 'success', record, recovered: false })
  const [first, second] = api.to('POST', '/api/attendance')
  assert.ok(first && second)
  assert.equal(first.headers.get('Idempotency-Key'), second.headers.get('Idempotency-Key'))
  assert.deepEqual(parts(first.init.body), parts(second.init.body))
  // A refreshed location (a new object) gets a new key.
  assert.notEqual(keys.keyFor(evidence, { ...location }), first.headers.get('Idempotency-Key'))
})

test('late responses of an older session never reach the newer one', async () => {
  let releaseMe: ((response: Response) => void) | undefined
  let releaseState: ((response: Response) => void) | undefined
  const api = server({
    'GET /api/auth/me': () => new Promise<Response>(resolve => { releaseMe = resolve }),
    'POST /api/auth/login': signIn(ratna, 'csrf-ratna'),
    'GET /api/attendance/state': () => new Promise<Response>(resolve => { releaseState = resolve }),
    'POST /api/auth/logout': () => new Response(null, { status: 204 }),
  })
  const client = createHttpClient(BASE, { fetch: api.fetch })
  // A reload me still in flight when another login completes: the late answer is dropped.
  const lateMe = client.auth.me()
  assert.deepEqual(await client.auth.login({ email: ratna.email, password: 'sandi-uji' }), ratna)
  releaseMe?.(json(200, nadia, { 'X-CSRF-Token': 'csrf-nadia' }))
  await assert.rejects(lateMe, { name: 'AbortError' })
  // A request of the session that is logged out meanwhile is dropped as well.
  const lateState = client.attendance.state()
  await client.auth.logout()
  releaseState?.(json(200, { state: 'DITUTUP' }))
  await assert.rejects(lateState, { name: 'AbortError' })
  // The late me did not replace the token of the newer session.
  assert.deepEqual(api.to('POST', '/api/auth/logout').map(call => call.headers.get('X-CSRF-Token')), ['csrf-ratna'])
})
