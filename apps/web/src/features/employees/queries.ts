import { useCallback, useEffect, useRef, useState } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { domainKey } from '../../api/query-keys'
import { HISTORY_EXPORT_PAGE_SIZE } from '../../lib/attendance/history'
import type {
  AttendanceRecord, CreateEmployeeInput, Employee, EmployeeFilter, HistoryFilter, LocalDate, Month,
  MonitoringSummaryQuery, UpdateEmployeeInput, User,
} from '../../types'
import { useAuth } from '../auth/auth-context'
import { monthOf, shiftMonth } from '../attendance/clock-sync'
import { isAbortError, isUnauthorized } from '../attendance/query-issue'
import { monitoringKeys, useMonitoringSummary } from '../monitoring/queries'

const MODE = import.meta.env.VITE_API_MODE ?? ''
// One inert key per hook, so disabled queries never share a cache entry or queryFn.
const disabled = (name: string) => ['domain', MODE, 'disabled', 'master', name] as const

// Keys carry mode, role and user id (query-keys.ts); a login, logout or scenario switch clears
// them all. The attendance of one employee lives under the monitoring root, so a check-in, a
// boundary refresh or a master change refetches it together with the other HRD views.
export const employeeKeys = {
  root: (user: User) => domainKey(MODE, null, user, 'master'),
  list: (user: User, filter: EmployeeFilter) => domainKey(MODE, null, user, 'master', 'list', filter),
  detail: (user: User, id: string) => domainKey(MODE, null, user, 'master', 'detail', id),
  nextNik: (user: User) => domainKey(MODE, null, user, 'master', 'next-nik'),
  summary: (user: User, id: string, month: Month) => domainKey(MODE, null, user, 'monitoring', 'employee', id, 'summary', month),
  history: (user: User, id: string, filter: HistoryFilter) => domainKey(MODE, null, user, 'monitoring', 'employee', id, 'history', filter),
  latest: (user: User, id: string, month: Month) => domainKey(MODE, null, user, 'monitoring', 'employee', id, 'latest', month),
}

function useHrd(): { api: ReturnType<typeof useAuth>['api']; user: User | null } {
  const { api, user } = useAuth()
  return { api, user: user?.role === 'ADMIN_HRD' ? user : null }
}

// One page of the master (name 'list') or a tab count (name 'count', page size 1). Previous
// results stay visible while search, filters or page change (aria-busy on the table).
export function useEmployeeList(filter: EmployeeFilter | null, name: 'list' | 'count' = 'list') {
  const { api, user } = useHrd()
  return useQuery({
    queryKey: user && filter ? employeeKeys.list(user, filter) : disabled(name),
    queryFn: ({ signal }) => api.employees.list(filter as EmployeeFilter, { signal }),
    enabled: !!user && !!filter,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  })
}

// A table row shows at once (placeholder) and is confirmed by employees.detail.
export function useEmployeeDetail(id: string | null, placeholder?: Employee) {
  const { api, user } = useHrd()
  return useQuery({
    queryKey: user && id ? employeeKeys.detail(user, id) : disabled('detail'),
    queryFn: ({ signal }) => api.employees.detail(id as string, { signal }),
    enabled: !!user && !!id,
    staleTime: 30_000,
    placeholderData: placeholder && placeholder.id === id ? placeholder : undefined,
  })
}

// The server's WIB today, from the same summary query as Monitoring's default view. The query
// state comes along so the panel can show a failure and retry it.
const TODAY: MonitoringSummaryQuery = {}
export function useServerToday() {
  const query = useMonitoringSummary(TODAY)
  const date: LocalDate | null = query.data?.date ?? null
  return { date, error: query.error, isFetching: query.isFetching, refetch: query.refetch }
}

// Editable NIK suggestion for Tambah Karyawan: the highest EMP-number plus one. Without such a
// NIK in the data there is no suggestion; a clash with a deleted NIK is answered by the server.
export function useNextNik(enabled: boolean) {
  const { api, user } = useHrd()
  return useQuery({
    queryKey: user ? employeeKeys.nextNik(user) : disabled('next-nik'),
    queryFn: async ({ signal }) => {
      const page = await api.employees.list({ search: 'EMP-', sort: { field: 'nik', direction: 'desc' }, page: 1, pageSize: 1 }, { signal })
      const digits = /^EMP-(\d{1,6})$/.exec(page.items[0]?.nik ?? '')?.[1]
      return digits ? `EMP-${String(Number(digits) + 1).padStart(Math.max(3, digits.length), '0')}` : null
    },
    enabled: !!user && enabled,
    staleTime: 0,
    gcTime: 0,
  })
}

export function useEmployeeSummary(id: string | null, month: Month | null) {
  const { api, user } = useHrd()
  return useQuery({
    queryKey: user && id && month ? employeeKeys.summary(user, id, month) : disabled('summary'),
    queryFn: ({ signal }) => api.monitoring.employeeSummary(id as string, month as Month, { signal }),
    enabled: !!user && !!id && !!month,
    staleTime: 30_000,
  })
}

// One page of the employee's history. Within the same employee and month the previous rows
// stay visible while the status filter or page changes; a new month starts from a skeleton.
export function useEmployeeHistory(id: string | null, filter: HistoryFilter | null) {
  const { api, user } = useHrd()
  return useQuery({
    queryKey: user && id && filter ? employeeKeys.history(user, id, filter) : disabled('history'),
    queryFn: ({ signal }) => api.monitoring.employeeHistory(id as string, filter as HistoryFilter, { signal }),
    enabled: !!user && !!id && !!filter,
    staleTime: 30_000,
    placeholderData: (previous, previousQuery) => {
      const last = previousQuery?.queryKey.at(-1) as HistoryFilter | undefined
      return last && filter && id && last.month === filter.month && previousQuery?.queryKey.includes(id) ? previous : undefined
    },
  })
}

// Absen terakhir: the newest record, searched month by month back to eligibleFrom (at most
// twelve months). Days without a record are not attendance.
export function useLatestRecord(id: string | null, currentMonth: Month | null, eligibleFrom: LocalDate | undefined) {
  const { api, user } = useHrd()
  return useQuery<AttendanceRecord | null>({
    queryKey: user && id && currentMonth ? employeeKeys.latest(user, id, currentMonth) : disabled('latest'),
    queryFn: async ({ signal }) => {
      const first = monthOf(eligibleFrom as LocalDate)
      for (let month = currentMonth as Month, step = 0; step < 12 && month >= first; month = shiftMonth(month, -1), step++) {
        const page = await api.monitoring.employeeHistory(id as string,
          { month, page: 1, pageSize: HISTORY_EXPORT_PAGE_SIZE, sort: { field: 'date', direction: 'desc' } }, { signal })
        for (const day of page.items) if (day.kind === 'RECORDED') return day.record
      }
      return null
    },
    enabled: !!user && !!id && !!currentMonth && !!eligibleFrom,
    staleTime: 30_000,
  })
}

export type ActionOutcome<T> = { ok: true; data: T } | { ok: false; error: unknown }

// Create, update and soft delete go through the ApiClient directly (not useMutation), so a
// profile photo File never enters the Query or Mutation cache. One action at a time; a logout
// aborts it. On success the detail cache takes the answer and every master and monitoring view
// refetches, so list, tabs, detail and Monitoring show the change without a reload.
// Resolves to null when aborted or refused because another action is running.
export function useEmployeeActions() {
  const { api, user, retry, onSessionEnd } = useAuth()
  const client = useQueryClient()
  const inflight = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => onSessionEnd(() => { inflight.current?.abort() }), [onSessionEnd])
  useEffect(() => () => { inflight.current?.abort() }, [])

  const run = useCallback(async <T>(action: (signal: AbortSignal) => Promise<T>, saved?: (data: T) => Employee | null): Promise<ActionOutcome<T> | null> => {
    if (inflight.current || !user || user.role !== 'ADMIN_HRD') return null
    const controller = new AbortController()
    inflight.current = controller
    setBusy(true)
    try {
      const data = await action(controller.signal)
      if (controller.signal.aborted) return null
      const employee = saved?.(data)
      if (employee) client.setQueryData(employeeKeys.detail(user, employee.id), employee)
      void client.invalidateQueries({ queryKey: employeeKeys.root(user) })
      void client.invalidateQueries({ queryKey: monitoringKeys.root(user) })
      return { ok: true, data }
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) return null
      if (isUnauthorized(error)) retry()
      return { ok: false, error }
    } finally {
      if (inflight.current === controller) inflight.current = null
      setBusy(false)
    }
  }, [client, retry, user])

  const create = useCallback((input: CreateEmployeeInput) =>
    run(signal => api.employees.create(input, { signal }), employee => employee), [api, run])
  const update = useCallback((id: string, input: UpdateEmployeeInput) =>
    run(signal => api.employees.update(id, input, { signal }), employee => employee), [api, run])
  const remove = useCallback((id: string) => run(signal => api.employees.softDelete(id, { signal })), [api, run])
  return { busy, create, update, remove }
}
