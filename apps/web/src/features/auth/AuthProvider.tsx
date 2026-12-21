import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ApiClient } from '../../api/client'
import { authKey } from '../../api/query-keys'
import { AuthContext } from './auth-context'
import type { AuthContextValue, SessionStatus } from './auth-context'
import { createSessionController, readSession, sessionIssue } from './session'

export function AuthProvider({ api, children }: { api: ApiClient; children: ReactNode }) {
  const client = useQueryClient()
  const mode = import.meta.env.VITE_API_MODE ?? ''
  // Quick login and the demo panel exist only for DEV + mock, never in production or HTTP.
  const demoAvailable = import.meta.env.DEV && mode === 'mock' && !!api.demo
  const [busy, setBusy] = useState(false)
  const [controller] = useState(() => createSessionController({ api, client, mode, demoAvailable, onBusyChange: setBusy }))
  const session = useQuery({
    queryKey: authKey(mode),
    queryFn: ({ signal }) => readSession(api, client, mode, signal, controller.endLocalSession),
    staleTime: 5 * 60 * 1000,
  })
  const { data, error, isPending, isFetching, refetch } = session
  const status: SessionStatus = isPending ? 'pending' : data ? 'authenticated' : data === null ? 'guest' : 'error'
  const value = useMemo<AuthContextValue>(() => ({
    api, status, busy, demoAvailable,
    checking: isFetching,
    user: data ?? null,
    issue: error ? sessionIssue(error) : null,
    retry: () => { void refetch() },
    login: controller.login,
    demoLogin: controller.demoLogin,
    logout: controller.logout,
    changeDemo: controller.changeDemo,
    onSessionEnd: controller.onSessionEnd,
  }), [api, status, busy, demoAvailable, isFetching, data, error, refetch, controller])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
