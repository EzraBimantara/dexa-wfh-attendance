import type { QueryClient } from '@tanstack/react-query'
import type { ApiClient } from '../../api/client'
import { ApiError } from '../../api/errors'
import { authKey, clearUserQueries } from '../../api/query-keys'
import type { LoginInput, Role, User } from '../../types'

// Framework-free session logic so it can be tested with node:test.

export type SessionIssue = 'forbidden' | 'network' | 'unavailable' | 'error'
export type LoginFailure = 'credentials' | 'network' | 'unavailable'

export function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

export function sessionIssue(error: unknown): SessionIssue {
  if (error instanceof ApiError) {
    if (error.status === 403) return 'forbidden'
    if (error.status === 501) return 'unavailable'
    if (error.status === 0 || error.status >= 500) return 'network'
  }
  return 'error'
}

// null means "nothing to report" (cancelled request).
export function loginFailure(error: unknown): LoginFailure | null {
  if (isAbort(error)) return null
  if (error instanceof ApiError) {
    if (error.status === 501) return 'unavailable'
    if (error.status === 0 || error.status >= 500) return 'network'
  } else return 'network'
  return 'credentials'
}

// 401 is the only "guest" answer. Any other failure stays an error so a broken backend
// never looks like a signed-out user. A changed or missing account (e.g. a cookie session that
// ended or was replaced in another tab) first ends the local session resources (onEnd: camera,
// previews, dialogs, in-flight actions), then drops user caches.
export async function readSession(
  api: ApiClient, client: QueryClient, mode: string, signal?: AbortSignal, onEnd?: () => void,
): Promise<User | null> {
  const previous = client.getQueryData<User | null>(authKey(mode))
  let next: User | null
  try { next = await api.auth.me({ signal }) } catch (error) {
    if (!(error instanceof ApiError && error.status === 401)) throw error
    next = null
  }
  if (previous && (!next || next.id !== previous.id || next.role !== previous.role)) {
    onEnd?.()
    await clearUserQueries(client)
  }
  return next
}

export interface SessionController {
  readonly busy: boolean
  // Each action resolves null/false when ignored because another transition is running.
  login(input: LoginInput): Promise<User | null>
  demoLogin(role: Role): Promise<User | null>
  logout(onSignedOut?: () => void): Promise<boolean>
  changeDemo(action: () => Promise<void> | void): Promise<boolean>
  // Features register per-session cleanup (object URLs, streams); run on every sign-in/out.
  onSessionEnd(cleanup: () => void): () => void
  // Runs those cleanups when auth/me finds the session ended or replaced (readSession onEnd).
  endLocalSession(): void
}

export function createSessionController(options: {
  api: ApiClient; client: QueryClient; mode: string; demoAvailable: boolean
  onBusyChange?: (busy: boolean) => void
}): SessionController {
  const { api, client } = options
  const key = authKey(options.mode)
  const cleanups = new Set<() => void>()
  let running = false

  async function exclusive<T>(task: () => Promise<T>): Promise<T | null> {
    if (running) return null
    running = true
    options.onBusyChange?.(true)
    try { return await task() } finally {
      running = false
      options.onBusyChange?.(false)
    }
  }
  function endLocalSession() {
    for (const cleanup of [...cleanups]) {
      try { cleanup() } catch { /* A failing cleanup must never block a session change. */ }
    }
  }
  async function enter(request: () => Promise<User>): Promise<User> {
    await client.cancelQueries()
    const user = await request()
    endLocalSession()
    await clearUserQueries(client)
    // The role always comes from the session response, never from the URL or the button.
    client.setQueryData(key, user)
    return user
  }
  function demo() {
    if (!options.demoAvailable || !api.demo) throw new ApiError(403, 'DEMO_UNAVAILABLE', 'Mode demo tidak tersedia.')
    return api.demo
  }

  return {
    get busy() { return running },
    login: input => exclusive(() => enter(() => api.auth.login(input))),
    demoLogin: role => exclusive(async () => {
      const controls = demo()
      return enter(() => controls.login(role))
    }),
    logout: async onSignedOut => (await exclusive(async () => {
      await client.cancelQueries()
      try { await api.auth.logout() } catch (error) {
        // A server that no longer knows the session has already signed us out.
        if (!(error instanceof ApiError && error.status === 401)) throw error
      }
      endLocalSession()
      await clearUserQueries(client)
      // Same tick: the next render sees no user AND the /login location, so private
      // guards never run with stale data and no returnTo is recorded.
      client.setQueryData(key, null)
      onSignedOut?.()
      return true
    })) ?? false,
    changeDemo: async action => (await exclusive(async () => {
      demo()
      // A scenario switch or reset replaces the dataset: per-session UI resources (camera
      // streams, preview URLs, an open attendance dialog holding evidence) end with it.
      endLocalSession()
      await clearUserQueries(client)
      await action()
      await clearUserQueries(client)
      await client.invalidateQueries({ queryKey: key })
      return true
    })) ?? false,
    onSessionEnd: cleanup => {
      cleanups.add(cleanup)
      return () => { cleanups.delete(cleanup) }
    },
    endLocalSession,
  }
}
