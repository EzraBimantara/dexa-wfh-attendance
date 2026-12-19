// DRAFT v0 - sinkron dengan kontrak
import type { Instant } from './common'

export type Role = 'EMPLOYEE' | 'ADMIN_HRD'
export type User = {
  id: string
  name: string
  email: string
  avatarUrl: string | null
} & (
  | { role: 'EMPLOYEE'; employeeId: string }
  | { role: 'ADMIN_HRD'; employeeId: null }
)
export interface LoginInput { email: string; password: string }
export type DemoScenario =
  | 'BEFORE_OPEN' | 'ON_TIME' | 'LATE' | 'CLOSED' | 'WEEKEND' | 'REAL'

// Read-only development metadata (DEV + mock only), never an authentication credential.
export interface DemoState {
  scenario: DemoScenario
  serverNow: Instant
  failureEnabled: boolean
}
