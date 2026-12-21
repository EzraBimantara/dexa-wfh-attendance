import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BadRequestException, NotFoundException, type ExecutionContext } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { AuthGuard, OptionalSession, Public, Roles } from '../src/auth/auth.guard'
import { revokeUserSessions } from '../src/auth/auth.service'
import {
  activeUser, csrfMatches, csrfToken, issueSessionToken, parseCredentials, parseSessionToken, sessionTokenHash, sessionUser,
  type AuthContext, type SessionRow, type User,
} from '../src/auth/session'
import { ApiException, errorResponse, isApiPath } from '../src/common/errors'
import type { HttpRequest } from '../src/common/http'

const NOW = new Date('2026-12-21T02:00:00.000Z')
const SECRET = 'z'.repeat(32)
const ORIGIN = 'http://127.0.0.1:5173'
const FOREIGN = 'http://evil.example'
const NADIA_USER: User = { id: '2', name: 'Nadia Putri', email: 'nadia.putri@dexa.example', avatarUrl: null, role: 'EMPLOYEE', employeeId: '1' }
const RATNA_USER: User = { id: '18', name: 'Ratna Wulandari', email: 'ratna.wulandari@dexa.example', avatarUrl: null, role: 'ADMIN_HRD', employeeId: null }

test('login: email dinormalisasi, password apa adanya; body invalid ditolak dan field asing diabaikan', () => {
  assert.deepEqual(
    parseCredentials({ email: '  Nadia.Putri@Dexa.Example ', password: ' sandi  spasi ', role: 'ADMIN_HRD', userId: '1', employeeId: '9' }),
    { email: 'nadia.putri@dexa.example', password: ' sandi  spasi ' },
  )
  const invalid = [null, 'teks', [], {}, { email: 'a@b.c' }, { email: 1, password: 'x' }, { email: 'a@b.c', password: '' },
    { email: 'a@b.c', password: 'x'.repeat(129) }, { email: 'tanpa-at', password: 'x' }, { email: `${'a'.repeat(250)}@b.cd`, password: 'x' }]
  for (const body of invalid) assert.equal(parseCredentials(body), null, JSON.stringify(body))
  assert.ok(parseCredentials({ email: 'a@b.c', password: 'x'.repeat(128) }))
})

test('token sesi 32 byte base64url, DB hanya SHA-256, CSRF HMAC stabil per sesi dan terikat sesi', () => {
  const [a, b] = [issueSessionToken(), issueSessionToken()]
  assert.match(a.cookie, /^[A-Za-z0-9_-]{43}$/)
  assert.deepEqual(parseSessionToken(a.cookie), a.token)
  assert.notEqual(a.cookie, b.cookie)
  for (const value of [undefined, '', 'rusak', `${a.cookie}x`, `${a.cookie.slice(0, -1)}!`, `${'A'.repeat(42)}B`]) {
    assert.equal(parseSessionToken(value), null, String(value))
  }
  const hash = sessionTokenHash(a.token)
  assert.match(hash, /^[0-9a-f]{64}$/)
  assert.ok(!hash.includes(a.cookie))
  const csrf = csrfToken(SECRET, a.token)
  assert.equal(csrf, csrfToken(SECRET, a.token))
  assert.notEqual(csrf, csrfToken(SECRET, b.token))
  assert.notEqual(csrf, csrfToken('y'.repeat(32), a.token))
  assert.ok(csrfMatches(SECRET, a.token, csrf))
  for (const provided of [undefined, '', 'salah', csrfToken(SECRET, b.token), [csrf], `${csrf} `]) {
    assert.equal(csrfMatches(SECRET, a.token, provided), false)
  }
})

const BASE = 'http://127.0.0.1:3000/api'

function sessionRow(overrides: Partial<SessionRow> = {}): SessionRow {
  return {
    id: '2', role: 'EMPLOYEE', email: NADIA_USER.email, name: NADIA_USER.name, isActive: 1, employeeId: '1', employeeDeletedAt: null,
    hasAvatar: 0, employeeUpdatedAt: new Date('2026-12-20T03:00:00.123Z'),
    expiresAt: new Date(NOW.getTime() + 60_000), revokedAt: null, ...overrides,
  }
}

test('sesi: hanya sesi tersimpan, belum dicabut, belum kedaluwarsa dan milik akun aktif yang menghasilkan User', () => {
  assert.deepEqual(sessionUser(sessionRow(), NOW, BASE), NADIA_USER)
  const hrd = sessionRow({ id: '18', role: 'ADMIN_HRD', email: RATNA_USER.email, name: RATNA_USER.name, employeeId: null,
    hasAvatar: null, employeeUpdatedAt: null })
  assert.deepEqual(sessionUser(hrd, NOW, BASE), RATNA_USER)
  // avatarUrl B0 §6 (bukan lagi selalu null): employees.id dan updated_at ms; BIGINT expression bisa berupa string '1'.
  for (const hasAvatar of [1, '1']) {
    assert.equal(sessionUser(sessionRow({ hasAvatar }), NOW, BASE)?.avatarUrl, `${BASE}/employees/1/avatar?v=1797735600123`)
  }
  const rejected: Record<string, SessionRow | undefined> = {
    'tidak ada': undefined,
    dicabut: sessionRow({ revokedAt: new Date(NOW.getTime() - 1) }),
    'kedaluwarsa tepat sekarang': sessionRow({ expiresAt: NOW }),
    kedaluwarsa: sessionRow({ expiresAt: new Date(NOW.getTime() - 1) }),
    'akun nonaktif': sessionRow({ isActive: 0 }),
    'karyawan soft delete': sessionRow({ employeeDeletedAt: new Date(NOW.getTime() - 1) }),
    'EMPLOYEE tanpa baris employees': sessionRow({ employeeId: null }),
    'role tidak dikenal': sessionRow({ role: 'ROOT' }),
  }
  for (const [label, row] of Object.entries(rejected)) assert.equal(sessionUser(row, NOW, BASE), null, label)
  assert.equal(activeUser({ ...sessionRow(), isActive: true }, BASE)?.role, 'EMPLOYEE')
})

// Controller khusus test: tidak didaftarkan di aplikasi, hanya membawa metadata route.
class Routes {
  @Public() login(): void {}
  @OptionalSession() logout(): void {}
  me(): void {}
  @Roles('ADMIN_HRD') hrdOnly(): void {}
  @Roles('EMPLOYEE') employeeOnly(): void {}
}

const NADIA = issueSessionToken()
const RATNA = issueSessionToken()
const ACCOUNTS = new Map<string, User>([[NADIA.cookie, NADIA_USER], [RATNA.cookie, RATNA_USER]])
// Mock repository: hanya token terdaftar yang lolos. Alasan penolakan lain diuji lewat sessionUser di atas.
const repository = {
  async authenticate(token: Buffer): Promise<AuthContext | null> {
    const user = ACCOUNTS.get(token.toString('base64url'))
    return user ? { user, token, tokenHash: sessionTokenHash(token) } : null
  },
}
const guard = new AuthGuard(new Reflector(), repository, { nodeEnv: 'development', webOrigin: ORIGIN, csrfSecret: SECRET })
const cookieOf = (session: { cookie: string }): string => `theme=gelap; dexa_session=${session.cookie}`

async function run(handler: keyof Routes, method: string, headers: Record<string, string> = {}) {
  const request = { method, path: `/api/${handler}`, headers, is: () => null } as unknown as HttpRequest
  const cleared: string[] = []
  const response = { clearCookie: (name: string) => cleared.push(name) }
  const context = {
    getHandler: () => Routes.prototype[handler],
    getClass: () => Routes,
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
  } as unknown as ExecutionContext
  let outcome: string
  try {
    outcome = (await guard.canActivate(context)) ? 'ok' : 'false'
  } catch (error) {
    outcome = error instanceof ApiException ? `${error.getStatus()} ${error.body.code}` : `error ${String(error)}`
  }
  return { outcome, request, cleared }
}

test('guard: Origin mutasi, sesi wajib atau opsional, CSRF terikat sesi, cookie invalid dihapus', async () => {
  const nadiaCsrf = csrfToken(SECRET, NADIA.token)
  const cases: [string, Promise<{ outcome: string }>, string][] = [
    ['login tanpa Origin', run('login', 'POST'), '403 CSRF_TOKEN_INVALID'],
    ['login origin asing', run('login', 'POST', { origin: FOREIGN }), '403 CSRF_TOKEN_INVALID'],
    ['login origin sah tanpa sesi', run('login', 'POST', { origin: ORIGIN }), 'ok'],
    ['me tanpa cookie', run('me', 'GET'), '401 UNAUTHENTICATED'],
    ['me cookie rusak', run('me', 'GET', { cookie: 'dexa_session=rusak' }), '401 UNAUTHENTICATED'],
    ['me token tidak dikenal', run('me', 'GET', { cookie: cookieOf(issueSessionToken()) }), '401 UNAUTHENTICATED'],
    ['GET tidak memeriksa Origin', run('me', 'GET', { cookie: cookieOf(NADIA), origin: FOREIGN }), 'ok'],
    ['logout tanpa sesi', run('logout', 'POST', { origin: ORIGIN }), 'ok'],
    ['logout tanpa token CSRF', run('logout', 'POST', { origin: ORIGIN, cookie: cookieOf(NADIA) }), '403 CSRF_TOKEN_INVALID'],
    ['logout token salah', run('logout', 'POST', { origin: ORIGIN, cookie: cookieOf(NADIA), 'x-csrf-token': 'salah' }), '403 CSRF_TOKEN_INVALID'],
    ['logout token sesi lain', run('logout', 'POST', { origin: ORIGIN, cookie: cookieOf(NADIA), 'x-csrf-token': csrfToken(SECRET, RATNA.token) }), '403 CSRF_TOKEN_INVALID'],
    ['logout origin asing walau token benar', run('logout', 'POST', { origin: FOREIGN, cookie: cookieOf(NADIA), 'x-csrf-token': nadiaCsrf }), '403 CSRF_TOKEN_INVALID'],
    ['logout token benar', run('logout', 'POST', { origin: ORIGIN, cookie: cookieOf(NADIA), 'x-csrf-token': nadiaCsrf }), 'ok'],
  ]
  for (const [label, result, expected] of cases) assert.equal((await result).outcome, expected, label)

  assert.deepEqual((await run('me', 'GET')).cleared, [], 'tanpa cookie, tidak ada Set-Cookie')
  assert.deepEqual((await run('me', 'GET', { cookie: 'dexa_session=rusak' })).cleared, ['dexa_session'])
  assert.deepEqual((await run('me', 'GET', { cookie: cookieOf(NADIA) })).request.auth?.user, NADIA_USER)
  const anonymousLogout = await run('logout', 'POST', { origin: ORIGIN, cookie: 'dexa_session=rusak' })
  assert.equal(anonymousLogout.request.auth, null)
  assert.deepEqual(anonymousLogout.cleared, [], 'logout menghapus cookie sendiri')
})

test('RBAC: role dari sesi DB menentukan akses route ber-@Roles; tanpa sesi tetap 401', async () => {
  const outcome = async (handler: keyof Routes, session?: { cookie: string }) =>
    (await run(handler, 'GET', session ? { cookie: cookieOf(session) } : {})).outcome
  assert.equal(await outcome('hrdOnly', RATNA), 'ok')
  assert.equal(await outcome('hrdOnly', NADIA), '403 FORBIDDEN')
  assert.equal(await outcome('employeeOnly', NADIA), 'ok')
  assert.equal(await outcome('employeeOnly', RATNA), '403 FORBIDDEN')
  assert.equal(await outcome('hrdOnly'), '401 UNAUTHENTICATED')
  assert.equal(await outcome('me', NADIA), 'ok')
  assert.equal(await outcome('me', RATNA), 'ok')
})

test('error: ErrorBody B0 tanpa detail internal; body rusak 422, kecuali login 401 generik', () => {
  const me = { method: 'GET', path: '/api/auth/me' }
  const custom = new ApiException(403, { code: 'FORBIDDEN', message: 'Akses ditolak.' })
  assert.deepEqual(errorResponse(custom, me), { status: 403, body: { code: 'FORBIDDEN', message: 'Akses ditolak.' } })
  assert.deepEqual(errorResponse(new NotFoundException('Cannot GET /api/x'), { method: 'GET', path: '/api/x' }),
    { status: 404, body: { code: 'NOT_FOUND', message: 'Resource tidak ditemukan.' } })
  assert.deepEqual(errorResponse(new BadRequestException('Unexpected token'), { method: 'POST', path: '/api/auth/logout' }),
    { status: 422, body: { code: 'VALIDATION_ERROR', message: 'Data yang dikirim tidak valid.' } })
  for (const path of ['/api/auth/login', '/API/auth/login/']) {
    const { status, body } = errorResponse(new BadRequestException('Unexpected token'), { method: 'POST', path })
    assert.deepEqual([status, body.code], [401, 'INVALID_CREDENTIALS'])
  }
  const tooLarge = Object.assign(new Error('request entity too large'), { status: 413, expose: true })
  assert.equal(errorResponse(tooLarge, { method: 'POST', path: '/api/auth/login' }).status, 401)
  const database = Object.assign(new Error("Duplicate entry 'rahasia'"), { code: 'ER_DUP_ENTRY', sql: 'INSERT …' })
  assert.deepEqual(errorResponse(database, me),
    { status: 500, body: { code: 'INTERNAL_ERROR', message: 'Terjadi kesalahan pada server. Coba lagi nanti.' } })
  assert.ok(isApiPath('/api/auth/me') && isApiPath('/api') && !isApiPath('/health') && !isApiPath('/apix'))
})

test('revokeUserSessions mencabut semua sesi aktif user lewat manager transaksi pemanggil', async () => {
  const calls: unknown[][] = []
  await revokeUserSessions({ query: async (sql: string, parameters?: unknown[]) => calls.push([sql, parameters]) }, '2', NOW)
  assert.deepEqual(calls, [['UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [NOW, '2']]])
})
