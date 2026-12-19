import { createContext, useContext } from 'react'
import type { ApiClient } from '../../api/client'
import type { LoginInput, Role, User } from '../../types'
import type { SessionIssue } from './session'

export type SessionStatus = 'pending' | 'guest' | 'authenticated' | 'error'

export interface AuthContextValue {
  api: ApiClient
  status: SessionStatus
  user: User | null
  // Classification of the latest auth/me failure; with a user it is a refresh problem.
  issue: SessionIssue | null
  busy: boolean
  // auth/me request in flight (bootstrap, retry or background refresh).
  checking: boolean
  demoAvailable: boolean
  retry: () => void
  login: (input: LoginInput) => Promise<User | null>
  demoLogin: (role: Role) => Promise<User | null>
  logout: (onSignedOut?: () => void) => Promise<boolean>
  changeDemo: (action: () => Promise<void> | void) => Promise<boolean>
  onSessionEnd: (cleanup: () => void) => () => void
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('AuthProvider tidak tersedia.')
  return value
}
