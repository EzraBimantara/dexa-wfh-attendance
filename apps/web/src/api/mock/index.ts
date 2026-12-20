import type { ApiClient } from '../client'
import type { DemoScenario, RequestOptions, Role, User } from '../../types'
import { ApiError, notImplemented } from '../errors'
import { loginSchema } from '../auth-schema'
import { createClock } from './clock'
import type { ClockSources, ServerClock } from './clock'
import type { Dataset } from './schema'
import { instantMs } from '../../lib/date-time/wib'
import { MockStore } from './store'
import type { StorageNotice, StoragePort } from './store'
import { scenarioSchema } from './schema'
import { createTransport } from './transport'
import type { abortableDelay } from './transport'
import { activeSession, authenticate, employeeUser, invalidLogin, isActiveEmployee } from './auth'
import { createMockAttendance } from './attendance'
import { admin } from './seed'

const DEMO_EMPLOYEE_NIK = 'EMP-001'

export function createMockClient(options: {
  dev: boolean; storage?: StoragePort; notice?: (notice: StorageNotice) => void
  clockSources?: ClockSources; random?: () => number
  delay?: typeof abortableDelay
}): ApiClient {
  const store = new MockStore(options.storage, options.notice)
  // Opens a scenario: its dataset (seeded on first use) and a clock that starts no earlier than
  // the latest stored check-in (rules.ts accepts checkedInAt <= now). Only S2 submits can lie
  // past a preset anchor; fresh seeds always start at the anchor.
  function openScenario(value: DemoScenario): { clock: ServerClock; dataset: Dataset } {
    const data = store.bootstrap(value, createClock(value, options.clockSources).now())
    let latest = Number.NEGATIVE_INFINITY
    for (const row of data.records) latest = Math.max(latest, instantMs(row.checkedInAt))
    const notBefore = Number.isFinite(latest) ? new Date(latest).toISOString() : undefined
    return { clock: createClock(value, options.clockSources, notBefore), dataset: data }
  }
  let scenario: DemoScenario = options.dev ? 'ON_TIME' : 'REAL'
  let { clock, dataset } = openScenario(scenario)
  // Every session transition bumps the revision. A login or logout that started under an
  // older revision is discarded after latency instead of overwriting the newer session.
  let revision = 0
  let failureEnabled = false
  // The in-memory profile photo of this tab (updateOwnPhoto) is part of the session identity,
  // so the topbar follows it without a new login. The dataset itself keeps avatarUrl null.
  function withPhoto(user: User): User {
    if (user.role !== 'EMPLOYEE') return user
    const photo = store.profilePhotos.get(scenario)?.get(user.employeeId)
    return photo ? { ...user, avatarUrl: photo } : user
  }
  function currentSession(): User | null {
    const session = activeSession(store.session, dataset)
    if (!session) store.clearSession()
    return session && withPhoto(session)
  }
  const transport = createTransport({ random: options.random, delay: options.delay, session: currentSession })
  function assertRevision(expected: number) {
    if (expected !== revision) throw new DOMException('Session telah berubah.', 'AbortError')
  }
  function startSession(user: User): User {
    store.session = user
    return withPhoto({ ...user })
  }
  const pending = (role: Role, opt?: RequestOptions): Promise<never> => transport.request(notImplemented, { role, opt })
  // S2 employee attendance operations. Getters keep them bound to the live scenario, dataset
  // and revision so stale in-flight requests are dropped instead of crossing contexts.
  const domain = createMockAttendance({
    store, transport,
    scenario: () => scenario,
    dataset: () => dataset,
    revision: () => revision,
    now: () => clock.now(),
  })
  return {
    auth: {
      login: (input, opt) => {
        const ticket = ++revision
        return transport.request(() => {
          assertRevision(ticket)
          const parsed = loginSchema.safeParse(input)
          if (!parsed.success) return invalidLogin()
          return startSession(authenticate(parsed.data.email, parsed.data.password, dataset))
        }, { guest: true, opt })
      },
      me: opt => transport.request(user => {
        if (!user) throw new ApiError(401, 'UNAUTHENTICATED', 'Silakan masuk terlebih dahulu.')
        return { ...user }
      }, { opt }),
      logout: opt => {
        const ticket = ++revision
        // Clear immediately so no request issued after logout can reuse the session,
        // then complete after latency. Logout is idempotent and exempt from simulated failure.
        store.clearSession()
        return transport.request(() => { if (ticket === revision) store.clearSession() },
          { guest: true, failureExempt: true, opt })
      },
    },
    employees: {
      divisions: opt => pending('ADMIN_HRD', opt), list: (_filter, opt) => pending('ADMIN_HRD', opt),
      detail: (_id, opt) => pending('ADMIN_HRD', opt), create: (_input, opt) => pending('ADMIN_HRD', opt),
      update: (_id, _input, opt) => pending('ADMIN_HRD', opt), softDelete: (_id, opt) => pending('ADMIN_HRD', opt),
      self: domain.self, updateOwnPhoto: domain.updateOwnPhoto,
    },
    attendance: domain.attendance,
    monitoring: {
      list: (_filter, opt) => pending('ADMIN_HRD', opt), summary: (_scope, opt) => pending('ADMIN_HRD', opt),
      detail: (_id, opt) => pending('ADMIN_HRD', opt), photo: (_id, opt) => pending('ADMIN_HRD', opt),
      employeeHistory: (_id, _filter, opt) => pending('ADMIN_HRD', opt),
      employeeSummary: (_id, _month, opt) => pending('ADMIN_HRD', opt),
    },
    // Demo controls exist only for DEV + mock. They are exempt from simulated failure so
    // the toggle can always be switched off again.
    ...(options.dev ? { demo: {
      state: opt => transport.request(() => ({ scenario, serverNow: clock.now(), failureEnabled }),
        { guest: true, failureExempt: true, opt }),
      login: (role: Role) => {
        if (role !== 'EMPLOYEE' && role !== 'ADMIN_HRD') return Promise.reject(new ApiError(422, 'INVALID_ROLE', 'Role tidak valid.'))
        const ticket = ++revision
        return transport.request(() => {
          assertRevision(ticket)
          if (role === 'ADMIN_HRD') return startSession({ ...admin })
          const employee = dataset.employees.find(row => row.nik === DEMO_EMPLOYEE_NIK)
          // Quick login still respects active status and soft delete.
          return isActiveEmployee(employee) ? startSession(employeeUser(employee)) : invalidLogin()
        }, { guest: true, failureExempt: true })
      },
      setScenario: async (value: DemoScenario) => {
        const parsed = scenarioSchema.safeParse(value)
        if (!parsed.success) throw new ApiError(422, 'INVALID_SCENARIO', 'Scenario tidak valid.')
        revision++
        scenario = parsed.data
        ;({ clock, dataset } = openScenario(scenario))
        // The session survives a scenario switch only if the account is active there.
        store.session = activeSession(store.session, dataset)
      },
      setFailureEnabled: (enabled: boolean) => {
        if (typeof enabled !== 'boolean') throw new ApiError(422, 'INVALID_FAILURE_FLAG', 'Pilihan simulasi tidak valid.')
        failureEnabled = enabled
        transport.setFailureEnabled(enabled)
      },
      reset: async () => {
        revision++
        const session = store.session
        clock = createClock(scenario, options.clockSources)
        dataset = store.reset(scenario, clock.now())
        store.session = activeSession(session, dataset)
      },
    } } : {}),
  }
}
