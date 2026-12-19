import type { ApiClient } from './client'
import { notImplemented } from './errors'

// All deferred operations reject explicitly; no successful placeholder responses.
export function deferredClient(): ApiClient {
  const pending = async (): Promise<never> => notImplemented()
  return {
    auth: { login: pending, me: pending, logout: pending },
    employees: { divisions: pending, list: pending, detail: pending, create: pending,
      update: pending, softDelete: pending, self: pending, updateOwnPhoto: pending },
    attendance: { state: pending, submit: pending, history: pending, calendar: pending, receipt: pending },
    monitoring: { list: pending, summary: pending, detail: pending, photo: pending,
      employeeHistory: pending, employeeSummary: pending },
  }
}
