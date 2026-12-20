import { useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { domainKey } from '../../api/query-keys'
import { instantMs } from '../../lib/date-time/wib'
import type { Instant, MonitoringFilter, MonitoringSummaryQuery, User } from '../../types'
import { useAuth } from '../auth/auth-context'
import { nextBoundaryMs } from '../attendance/clock-sync'

const MODE = import.meta.env.VITE_API_MODE ?? ''
// One inert key per hook, so disabled queries never share a cache entry or queryFn.
const disabled = (name: string) => ['domain', MODE, 'disabled', 'monitoring', name] as const

// Keys carry mode, role and user id (query-keys.ts); a login, logout or scenario switch clears
// them all, so another account or scenario never sees these results. No key holds evidence.
export const monitoringKeys = {
  root: (user: User) => domainKey(MODE, null, user, 'monitoring'),
  summary: (user: User, scope: MonitoringSummaryQuery) => domainKey(MODE, null, user, 'monitoring', 'summary', scope),
  list: (user: User, filter: MonitoringFilter) => domainKey(MODE, null, user, 'monitoring', 'list', filter),
  detail: (user: User, id: string) => domainKey(MODE, null, user, 'monitoring', 'detail', id),
  photo: (user: User, id: string) => domainKey(MODE, null, user, 'monitoring', 'photo', id),
  divisions: (user: User) => domainKey(MODE, null, user, 'employees', 'divisions'),
}

function useHrd(): { api: ReturnType<typeof useAuth>['api']; user: User | null } {
  const { api, user } = useAuth()
  return { api, user: user?.role === 'ADMIN_HRD' ? user : null }
}

export function useDivisions() {
  const { api, user } = useHrd()
  return useQuery({
    queryKey: user ? monitoringKeys.divisions(user) : disabled('divisions'),
    queryFn: ({ signal }) => api.employees.divisions({ signal }),
    enabled: !!user,
    staleTime: 10 * 60_000,
  })
}

// Summary of one scope (date, division). A new scope never shows the previous scope's numbers.
export function useMonitoringSummary(scope: MonitoringSummaryQuery | null) {
  const { api, user } = useHrd()
  return useQuery({
    queryKey: user && scope ? monitoringKeys.summary(user, scope) : disabled('summary'),
    queryFn: ({ signal }) => api.monitoring.summary(scope as MonitoringSummaryQuery, { signal }),
    enabled: !!user && !!scope,
    staleTime: 30_000,
  })
}

// One page of the table. While search, status, order or page change within the same date and
// division, the previous rows stay visible (aria-busy); a new scope starts from a skeleton.
export function useMonitoringList(filter: MonitoringFilter | null) {
  const { api, user } = useHrd()
  return useQuery({
    queryKey: user && filter ? monitoringKeys.list(user, filter) : disabled('list'),
    queryFn: ({ signal }) => api.monitoring.list(filter as MonitoringFilter, { signal }),
    enabled: !!user && !!filter,
    staleTime: 30_000,
    placeholderData: (previous, previousQuery) => {
      const last = previousQuery?.queryKey.at(-1) as MonitoringFilter | undefined
      return last && filter && last.date === filter.date && last.divisionId === filter.divisionId ? previous : undefined
    },
  })
}

// Detail metadata includes raw GPS for HRD; gcTime 0 releases it once the modal closes.
export function useMonitoringDetail(id: string | null) {
  const { api, user } = useHrd()
  return useQuery({
    queryKey: user && id ? monitoringKeys.detail(user, id) : disabled('detail'),
    queryFn: ({ signal }) => api.monitoring.detail(id as string, { signal }),
    enabled: !!user && !!id,
    staleTime: 30_000,
    gcTime: 0,
  })
}

// The evidence Blob: fetched only while a detail is open and the server reports a photo, never
// kept after the modal closes (gcTime 0) and never written to storage.
export function useMonitoringPhoto(id: string | null, available: boolean) {
  const { api, user } = useHrd()
  return useQuery({
    queryKey: user && id ? monitoringKeys.photo(user, id) : disabled('photo'),
    queryFn: ({ signal }) => api.monitoring.photo(id as string, { signal }),
    enabled: !!user && !!id && available,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  })
}

// Refetches the monitoring views right after 06:00:00, 08:00:01, 17:00:00 and WIB midnight
// (measured from the server's asOf), so pending rows close and the default date moves on.
export function useMonitoringBoundaryRefresh(asOf: Instant | undefined): void {
  const client = useQueryClient()
  const { user } = useHrd()
  useEffect(() => {
    if (!asOf || !user) return
    const now = instantMs(asOf)
    const timer = window.setTimeout(() => {
      void client.invalidateQueries({ queryKey: monitoringKeys.root(user) })
    }, nextBoundaryMs(now) - now + 250)
    return () => window.clearTimeout(timer)
  }, [asOf, client, user])
}
