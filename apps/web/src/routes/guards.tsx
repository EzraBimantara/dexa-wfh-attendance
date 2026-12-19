import { Navigate, useLocation } from 'react-router-dom'
import type { ReactNode } from 'react'
import type { Role } from '../types'
import { useAuth } from '../features/auth/auth-context'
import { homeFor, readReturnTo, safeReturnTo } from './permissions'

// Guards render nothing private before the session is known; the router shows the
// bootstrap skeleton while auth/me is pending.

export function RequireSession({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const location = useLocation()
  if (!user) return <Navigate to="/login" replace state={{ returnTo: safeReturnTo(location.pathname) }} />
  return children
}

// The role comes from the session. A wrong role never renders the page, so its data
// queries never start.
export function RequireRole({ role, children }: { role: Role; children: ReactNode }) {
  const { user } = useAuth()
  if (!user) return null
  if (user.role !== role) return <Navigate to="/403" replace />
  return children
}

export function GuestOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const location = useLocation()
  if (user) return <Navigate to={safeReturnTo(readReturnTo(location.state), user.role) ?? homeFor(user.role)} replace />
  return children
}

export function RootRedirect() {
  const { user } = useAuth()
  return <Navigate to={user ? homeFor(user.role) : '/login'} replace />
}
