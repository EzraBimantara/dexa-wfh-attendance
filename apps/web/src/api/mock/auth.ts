import type { Employee, User } from '../../types'
import { ApiError } from '../errors'
import { admin } from './seed'
import type { Dataset } from './schema'

// Public synthetic credentials for the mock adapter only. They exist in memory, are never
// persisted and are not accepted by the HTTP adapter. Every seeded employee shares the
// employee password; Nadia Putri and Ratna Wulandari are the documented test accounts.
export const mockCredentials = {
  employee: { email: 'nadia.putri@dexa.example', password: 'DemoKaryawan!2026' },
  admin: { email: admin.email, password: 'DemoHRD!2026' },
} as const

const INVALID_LOGIN = 'Email atau kata sandi tidak sesuai, atau akun tidak tersedia.'

export function employeeUser(employee: Employee): User {
  return { id: employee.id, employeeId: employee.id, role: 'EMPLOYEE',
    name: employee.name, email: employee.email, avatarUrl: employee.avatarUrl }
}

export function isActiveEmployee(employee: Employee | undefined): employee is Employee {
  return !!employee && employee.active && !employee.deletedAt
}

// Session identity is always re-derived from the dataset, so deactivation or soft delete
// ends an existing session on the next request.
export function activeSession(session: User | null, dataset: Dataset): User | null {
  if (!session) return null
  if (session.role === 'ADMIN_HRD') return session.id === admin.id ? { ...admin } : null
  const employee = dataset.employees.find(row => row.id === session.employeeId)
  return isActiveEmployee(employee) ? employeeUser(employee) : null
}

// One generic message for unknown email, wrong password, inactive and deleted accounts.
export function invalidLogin(): never {
  throw new ApiError(401, 'INVALID_CREDENTIALS', INVALID_LOGIN)
}

export function authenticate(email: string, password: string, dataset: Dataset): User {
  const normalized = email.toLowerCase()
  if (normalized === mockCredentials.admin.email && password === mockCredentials.admin.password) return { ...admin }
  const employee = dataset.employees.find(row => row.email.toLowerCase() === normalized)
  if (employee && password === mockCredentials.employee.password && isActiveEmployee(employee)) return employeeUser(employee)
  return invalidLogin()
}
