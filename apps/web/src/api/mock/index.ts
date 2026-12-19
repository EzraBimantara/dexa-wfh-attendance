import type { ApiClient } from '../client'
import type { DemoScenario, RequestOptions, Role } from '../../types'
import { ApiError, notImplemented } from '../errors'
import { createClock } from './clock'
import type { ClockSources } from './clock'
import { MockStore } from './store'
import type { StorageNotice, StoragePort } from './store'
import { scenarioSchema } from './schema'
import { createTransport } from './transport'

export function createMockClient(options: {
  dev: boolean; storage?: StoragePort; notice?: (notice: StorageNotice) => void
  clockSources?: ClockSources; random?: () => number
}): ApiClient {
  const store = new MockStore(options.storage, options.notice)
  let scenario: DemoScenario = options.dev ? 'ON_TIME' : 'REAL'
  let clock = createClock(scenario, options.clockSources)
  let dataset = store.bootstrap(scenario, clock.now())
  const transport = createTransport({ random: options.random, session: () => {
    const session = store.session
    if (session?.role === 'EMPLOYEE') {
      const employee = dataset.employees.find(row => row.id === session.employeeId)
      if (!employee?.active || employee.deletedAt) return null
    }
    return session
  } })
  const pending = (role: Role, opt?: RequestOptions): Promise<never> => transport.request(notImplemented, { role, opt })
  return {
    auth: {
      login: (_input, opt) => transport.request(notImplemented, { guest: true, opt }),
      me: opt => transport.request(user => {
        if (!user) throw new ApiError(401, 'UNAUTHENTICATED', 'Silakan masuk terlebih dahulu.')
        return user
      }, { opt }),
      logout: opt => transport.request(() => store.clearSession(), { guest: true, failureExempt: true, opt }),
    },
    employees: {
      divisions: opt => pending('ADMIN_HRD', opt), list: (_filter, opt) => pending('ADMIN_HRD', opt),
      detail: (_id, opt) => pending('ADMIN_HRD', opt), create: (_input, opt) => pending('ADMIN_HRD', opt),
      update: (_id, _input, opt) => pending('ADMIN_HRD', opt), softDelete: (_id, opt) => pending('ADMIN_HRD', opt),
      self: opt => pending('EMPLOYEE', opt), updateOwnPhoto: (_file, opt) => pending('EMPLOYEE', opt),
    },
    attendance: {
      state: opt => pending('EMPLOYEE', opt), submit: (_input, opt) => pending('EMPLOYEE', opt),
      history: (_filter, opt) => pending('EMPLOYEE', opt), calendar: (_month, opt) => pending('EMPLOYEE', opt),
      receipt: (_id, opt) => pending('EMPLOYEE', opt),
    },
    monitoring: {
      list: (_filter, opt) => pending('ADMIN_HRD', opt), summary: (_scope, opt) => pending('ADMIN_HRD', opt),
      detail: (_id, opt) => pending('ADMIN_HRD', opt), photo: (_id, opt) => pending('ADMIN_HRD', opt),
      employeeHistory: (_id, _filter, opt) => pending('ADMIN_HRD', opt),
      employeeSummary: (_id, _month, opt) => pending('ADMIN_HRD', opt),
    },
    ...(options.dev ? { demo: {
      login: async () => notImplemented(),
      setScenario: async (value: DemoScenario) => {
        const parsed = scenarioSchema.safeParse(value)
        if (!parsed.success) throw new ApiError(422, 'INVALID_SCENARIO', 'Scenario tidak valid.')
        scenario = parsed.data
        store.clearSession()
        clock = createClock(scenario, options.clockSources)
        dataset = store.bootstrap(scenario, clock.now())
      },
      setFailureEnabled: transport.setFailureEnabled,
      reset: async () => {
        clock = createClock(scenario, options.clockSources)
        dataset = store.reset(scenario, clock.now())
      },
    } } : {}),
  }
}
