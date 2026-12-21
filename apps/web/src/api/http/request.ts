import type { LoginInput, RequestOptions, User } from '../../types'
import { ApiError, normalizeError } from '../errors'

// Small fetch transport for the B1–B5 REST API (contract §3, §4, §10). The browser keeps the
// HttpOnly session cookie (credentials 'include'); the CSRF token of that session lives in this
// closure only, never in storage, a URL or a log. Every request remembers the session revision it
// started under: a login, logout or account change in between turns its late response into an
// AbortError, so a slow response can never bring an old session or its data back.

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>
export interface RequestSpec {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  path: string
  // undefined is omitted; false and 0 are real values and are sent.
  query?: Readonly<Record<string, string | number | boolean | undefined>>
  json?: unknown
  form?: FormData
  headers?: Readonly<Record<string, string>>
  signal?: AbortSignal
}

const CSRF_HEADER = 'X-CSRF-Token'

const isAbort = (error: unknown) => error instanceof Error && error.name === 'AbortError'
const superseded = () => new DOMException('Sesi berubah sebelum respons diterima.', 'AbortError')
const switched = () => new ApiError(401, 'SESSION_CHANGED', 'Sesi berganti ke akun lain. Muat ulang halaman.')

function fieldsOf(value: unknown): Record<string, string[]> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const fields: Record<string, string[]> = {}
  for (const [field, messages] of Object.entries(value)) {
    const list = Array.isArray(messages) ? messages.filter((message): message is string => typeof message === 'string') : []
    if (list.length) fields[field] = list
  }
  return Object.keys(fields).length ? fields : undefined
}

// ErrorBody { code, message, fields? } becomes an ApiError with the same status. Anything else
// (an HTML error page, an empty body) gets a neutral code and message instead of raw output.
async function failure(response: Response): Promise<ApiError> {
  let body: unknown
  try { body = await response.json() } catch (error) { if (isAbort(error)) throw error }
  const value = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>
  const server = response.status >= 500
  const code = typeof value.code === 'string' && value.code ? value.code : server ? 'INTERNAL_ERROR' : 'HTTP_ERROR'
  const message = typeof value.message === 'string' && value.message ? value.message
    : server ? 'Terjadi kesalahan pada server. Coba lagi nanti.' : 'Permintaan tidak dapat diproses.'
  return new ApiError(response.status, code, message, fieldsOf(value.fields))
}

export function createHttpSession(baseUrl: string, fetcher: FetchLike) {
  // Paths start with '/' and never carry the prefix: …/api + /auth/me, with or without a trailing slash.
  const base = baseUrl.replace(/\/+$/, '')
  let csrf: string | null = null
  let identity: string | null = null
  let revision = 0
  // The cookie was found on another account (signed in from another tab) that the app has not read
  // through auth.me yet: until it does, nothing is sent as that account.
  let unseenSwitch = false

  function url(path: string, query: RequestSpec['query']): string {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(query ?? {})) if (value !== undefined) params.append(key, String(value))
    const search = params.toString()
    return `${base}${path}${search ? `?${search}` : ''}`
  }

  async function send(spec: RequestSpec, ticket: number): Promise<Response> {
    const headers = new Headers(spec.headers)
    let body: BodyInit | undefined
    // JSON declares its type; FormData leaves Content-Type and the boundary to the browser.
    if (spec.form) body = spec.form
    else if (spec.json !== undefined) {
      headers.set('Content-Type', 'application/json')
      body = JSON.stringify(spec.json)
    }
    let response: Response
    try {
      response = await fetcher(url(spec.path, spec.query), {
        method: spec.method ?? 'GET', credentials: 'include', headers, body, signal: spec.signal,
      })
    } catch (error) { throw normalizeError(error) }
    if (ticket !== revision) throw superseded()
    if (!response.ok) throw await failure(response)
    return response
  }

  // JSON by default; 204 has no body (soft delete) and the evidence photo is read as a Blob.
  async function read<T>(response: Response, ticket: number, as: 'json' | 'blob' = 'json'): Promise<T> {
    let data: T
    try {
      data = response.status === 204 ? undefined as T : await (as === 'blob' ? response.blob() : response.json()) as T
    } catch (error) {
      if (isAbort(error)) throw error
      throw new ApiError(502, 'INVALID_RESPONSE', 'Respons server tidak dapat dibaca.')
    }
    if (ticket !== revision) throw superseded()
    return data
  }

  // Login and me name the account of the cookie session and carry its CSRF token (contract §3).
  function adopt(response: Response, user: User): void {
    const next = `${user.role}:${user.id}`
    if (identity !== null && identity !== next) revision++
    identity = next
    csrf = response.headers.get(CSRF_HEADER)
  }
  function forget(): void {
    revision++
    identity = null
    csrf = null
    unseenSwitch = false
  }

  async function me(opt?: RequestOptions): Promise<User> {
    const ticket = revision
    try {
      const response = await send({ path: '/auth/me', signal: opt?.signal }, ticket)
      const user = await read<User>(response, ticket)
      adopt(response, user)
      return user
    } catch (error) {
      if (error instanceof ApiError && error.status === 401 && ticket === revision) forget()
      throw error
    }
  }

  // Authenticated mutation (logout and multipart included) with the session's CSRF token. Without
  // a token yet, me restores it first. A rejected token is refreshed once through me and the error
  // is returned to the UI's own retry: the action is never re-sent here. If me names another
  // account, the old action is dropped as a session change (401), and so is every later request
  // until the app reads that account through auth.me (its token is never used for the old UI).
  async function authenticated(spec: RequestSpec, fixed?: number): Promise<{ response: Response; ticket: number }> {
    if (unseenSwitch) throw switched()
    if (csrf === null) await me({ signal: spec.signal })
    const ticket = fixed ?? revision
    const before = identity
    try {
      const headers = { ...spec.headers, ...(csrf === null ? {} : { [CSRF_HEADER]: csrf }) }
      return { response: await send({ ...spec, headers }, ticket), ticket }
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 403 && error.code === 'CSRF_TOKEN_INVALID')) throw error
      await me({ signal: spec.signal })
      if (identity !== before) {
        unseenSwitch = true
        throw switched()
      }
      throw error
    }
  }

  return {
    auth: {
      async login(input: LoginInput, opt?: RequestOptions): Promise<User> {
        const ticket = ++revision
        // Email normalized as B2 does (trim, lowercase); the password is sent exactly as typed.
        const response = await send({
          method: 'POST', path: '/auth/login', signal: opt?.signal,
          json: { email: input.email.trim().toLowerCase(), password: input.password },
        }, ticket)
        const user = await read<User>(response, ticket)
        adopt(response, user)
        unseenSwitch = false
        return user
      },
      // The app's own read of the session (readSession): from here on it shows this account.
      async me(opt?: RequestOptions): Promise<User> {
        const user = await me(opt)
        unseenSwitch = false
        return user
      },
      async logout(opt?: RequestOptions): Promise<void> {
        const ticket = ++revision
        try {
          // 204 without a body: nothing is parsed.
          await authenticated({ method: 'POST', path: '/auth/logout', signal: opt?.signal }, ticket)
        } catch (error) {
          // Unreachable server or 5xx: the session still exists, so this is no successful logout.
          if (error instanceof ApiError && error.status === 401) forget()
          throw error
        }
        forget()
      },
    },
    async get<T>(path: string, query?: RequestSpec['query'], opt?: RequestOptions): Promise<T> {
      if (unseenSwitch) throw switched()
      const ticket = revision
      return read<T>(await send({ path, query, signal: opt?.signal }, ticket), ticket)
    },
    // Binary GET (HRD evidence photo): an error answer is still parsed as ErrorBody by send().
    async blob(path: string, opt?: RequestOptions): Promise<Blob> {
      if (unseenSwitch) throw switched()
      const ticket = revision
      return read<Blob>(await send({ path, signal: opt?.signal }, ticket), ticket, 'blob')
    },
    async mutate<T>(spec: RequestSpec): Promise<T> {
      const { response, ticket } = await authenticated(spec)
      return read<T>(response, ticket)
    },
  }
}
