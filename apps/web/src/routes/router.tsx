import { lazy, Suspense } from 'react'
import { Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from '../features/auth/auth-context'
import { LoginPage } from '../features/auth/LoginPage'
import { AppShell } from './AppShell'
import { Skeleton } from '../components/ui/Skeleton'
import { GuestOnly, RequireRole, RequireSession, RootRedirect } from './guards'
import { AccessDeniedPage, BootstrapScreen, NotFoundPage, PlaceholderPage, SessionErrorScreen } from './pages'
import { privateRoutes } from './permissions'

// S0 foundation check stays a DEV-only tool, outside the session flow and absent from
// production bundles (import.meta.env.DEV is statically false there).
const Foundation = import.meta.env.DEV ? lazy(() => import('../dev/Foundation')) : null
const FOUNDATION_PATH = '/__dev/foundation'

export function AppRouter() {
  const { status } = useAuth()
  const location = useLocation()
  if (Foundation && location.pathname === FOUNDATION_PATH) {
    return <Suspense fallback={<div aria-busy="true" className="p-card"><Skeleton variant="card" /></div>}><Foundation /></Suspense>
  }
  // Nothing private renders before auth/me resolves.
  if (status === 'pending') return <BootstrapScreen />
  if (status === 'error') return <SessionErrorScreen />
  return <Routes>
    <Route path="/" element={<RootRedirect />} />
    <Route path="/login" element={<GuestOnly><LoginPage /></GuestOnly>} />
    <Route element={<RequireSession><AppShell /></RequireSession>}>
      {privateRoutes.map(route => <Route key={route.path} path={route.path}
        element={<RequireRole role={route.role}><PlaceholderPage route={route} /></RequireRole>} />)}
      <Route path="/403" element={<AccessDeniedPage />} />
    </Route>
    <Route path="*" element={<NotFoundPage />} />
  </Routes>
}
