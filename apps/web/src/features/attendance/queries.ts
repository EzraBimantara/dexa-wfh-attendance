import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { domainKey } from '../../api/query-keys'
import type { AttendanceLocation, AttendanceState, HistoryFilter, Instant, Month, User } from '../../types'
import { useAuth } from '../auth/auth-context'
import { anchorFrom, liveMs, nextBoundaryMs } from './clock-sync'
import { createKeyManager, settleSubmit } from './submit-flow'
import type { SubmitOutcome } from './submit-flow'

const MODE = import.meta.env.VITE_API_MODE ?? ''
// One inert key per hook, so disabled queries never share a cache entry or queryFn.
const disabled = (name: string) => ['domain', MODE, 'disabled', name] as const

// Keys carry mode, role and user id (query-keys.ts). The scenario slot stays null: every
// scenario switch or reset clears all domain queries through the session controller.
// No key ever contains a File, coordinates or other evidence.
export const attendanceKeys = {
  root: (user: User) => domainKey(MODE, null, user, 'attendance'),
  state: (user: User) => domainKey(MODE, null, user, 'attendance', 'state'),
  calendar: (user: User, month: Month) => domainKey(MODE, null, user, 'attendance', 'calendar', month),
  receipt: (user: User, id: string) => domainKey(MODE, null, user, 'attendance', 'receipt', id),
  history: (user: User, filter: HistoryFilter) => domainKey(MODE, null, user, 'attendance', 'history', filter),
  self: (user: User) => domainKey(MODE, null, user, 'employees', 'self'),
}

// Submit changes state, calendar, history and receipts, and the HRD monitoring views.
export function invalidateAfterSubmit(client: QueryClient): Promise<void> {
  return client.invalidateQueries({ predicate: query => query.queryKey[0] === 'domain' &&
    (query.queryKey.includes('attendance') || query.queryKey.includes('monitoring')) })
}

function useEmployee(): { api: ReturnType<typeof useAuth>['api']; user: User | null } {
  const { api, user } = useAuth()
  return { api, user: user?.role === 'EMPLOYEE' ? user : null }
}

export function useAttendanceState() {
  const { api, user } = useEmployee()
  return useQuery({
    queryKey: user ? attendanceKeys.state(user) : disabled('state'),
    queryFn: ({ signal }) => api.attendance.state({ signal }),
    enabled: !!user,
    staleTime: 15_000,
    // The live clock anchors serverNow when it arrives; a cached answer from an earlier mount
    // would anchor late, so every mount, focus and reconnect re-syncs with the server clock.
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  })
}

export function useAttendanceCalendar(month: Month | null) {
  const { api, user } = useEmployee()
  return useQuery({
    queryKey: user && month ? attendanceKeys.calendar(user, month) : disabled('calendar'),
    queryFn: ({ signal }) => api.attendance.calendar(month as Month, { signal }),
    enabled: !!user && !!month,
    staleTime: 30_000,
  })
}

export function useAttendanceReceipt(id: string | null) {
  const { api, user } = useEmployee()
  return useQuery({
    queryKey: user && id ? attendanceKeys.receipt(user, id) : disabled('receipt'),
    queryFn: ({ signal }) => api.attendance.receipt(id as string, { signal }),
    enabled: !!user && !!id,
    staleTime: 30_000,
  })
}

// One page of own history. While a filter, sort or page of the same month loads, the previous
// rows stay visible (aria-busy); a different month never shows the old month's rows.
export function useAttendanceHistory(filter: HistoryFilter | null) {
  const { api, user } = useEmployee()
  return useQuery({
    queryKey: user && filter ? attendanceKeys.history(user, filter) : disabled('history'),
    queryFn: ({ signal }) => api.attendance.history(filter as HistoryFilter, { signal }),
    enabled: !!user && !!filter,
    staleTime: 30_000,
    placeholderData: (previous, previousQuery) =>
      (previousQuery?.queryKey.at(-1) as HistoryFilter | undefined)?.month === filter?.month ? previous : undefined,
  })
}

export function useSelfEmployee() {
  const { api, user } = useEmployee()
  return useQuery({
    queryKey: user ? attendanceKeys.self(user) : disabled('self'),
    queryFn: ({ signal }) => api.employees.self({ signal }),
    enabled: !!user,
    staleTime: 60_000,
  })
}

// Live server time in epoch ms (or null before the first sync). It re-renders once per
// displayed second, aligned to the second boundary of the server clock.
export function useServerClock(serverNow: Instant | undefined): number | null {
  const anchor = useMemo(() => (serverNow ? anchorFrom(serverNow, performance.now()) : null), [serverNow])
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!anchor) return
    let timer = 0
    const schedule = () => {
      const now = liveMs(anchor, performance.now())
      timer = window.setTimeout(() => { setTick(value => value + 1); schedule() }, 1000 - (now % 1000) + 5)
    }
    schedule()
    return () => window.clearTimeout(timer)
  }, [anchor])
  return anchor ? liveMs(anchor, performance.now()) : null
}

// Refetches attendance data right after 06:00:00, 08:00:01, 17:00:00 and WIB midnight, so
// the server confirms what the live display already predicts from rules.ts.
// The live clock re-renders every second, so the first render at or after a boundary detects
// the crossing and refetches (a timer keyed on the boundary would be cleared by that render).
export function useBoundaryRefresh(nowMs: number | null): void {
  const client = useQueryClient()
  const { user } = useEmployee()
  const pending = useRef<number | null>(null)
  useEffect(() => {
    if (nowMs === null || !user) { pending.current = null; return }
    if (pending.current !== null && nowMs >= pending.current) {
      void client.invalidateQueries({ queryKey: attendanceKeys.root(user) })
    }
    if (pending.current === null || nowMs >= pending.current) pending.current = nextBoundaryMs(nowMs)
  }, [nowMs, client, user])
}

// Submits through the ApiClient directly (not useMutation) so neither the File nor the
// coordinates ever enter the Query or Mutation cache. One attempt at a time.
export function useAttendanceSubmit() {
  const { api, user, retry, onSessionEnd } = useAuth()
  const client = useQueryClient()
  const [keys] = useState(() => createKeyManager())
  const inflight = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)

  // Logout, account or scenario changes abort an attempt still in flight.
  useEffect(() => onSessionEnd(() => { inflight.current?.abort(); keys.clear() }), [onSessionEnd, keys])
  useEffect(() => () => { inflight.current?.abort() }, [])

  const submit = useCallback(async (photo: File, location: AttendanceLocation): Promise<SubmitOutcome | null> => {
    if (inflight.current || !user || user.role !== 'EMPLOYEE') return null
    const controller = new AbortController()
    inflight.current = controller
    setBusy(true)
    try {
      const idempotencyKey = keys.keyFor(photo, location)
      const outcome = await settleSubmit(
        () => api.attendance.submit({ photo, location, idempotencyKey }, { signal: controller.signal }),
        () => client.fetchQuery({
          queryKey: attendanceKeys.state(user),
          queryFn: ({ signal }) => api.attendance.state({ signal }),
          staleTime: 0,
        }),
      )
      if (controller.signal.aborted) return { kind: 'aborted' }
      if (outcome.kind === 'success' || outcome.kind === 'existing' || outcome.kind === 'conflict') keys.clear()
      if (outcome.kind === 'success' || outcome.kind === 'existing') {
        // Show the committed record right away, even if the refetch below fails. serverNow is
        // kept, so the live clock keeps its anchor.
        const { record } = outcome
        client.setQueryData<AttendanceState>(attendanceKeys.state(user), previous => previous && previous.date === record.date
          ? { serverNow: previous.serverNow, date: previous.date, state: 'SUDAH_ABSEN', canSubmit: false, record } : previous)
        await invalidateAfterSubmit(client)
      }
      if (outcome.kind === 'closed') await client.invalidateQueries({ queryKey: attendanceKeys.root(user) })
      if (outcome.kind === 'unauthenticated') retry()
      return outcome
    } finally {
      if (inflight.current === controller) inflight.current = null
      setBusy(false)
    }
  }, [api, client, keys, retry, user])

  const reset = useCallback(() => keys.clear(), [keys])
  return { submit, busy, reset }
}
