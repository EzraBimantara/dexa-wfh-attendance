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
// S2 component lab: same isolation as Foundation (DEV only, synthetic fixtures, no session).
const S2Lab = import.meta.env.DEV ? lazy(() => import('../dev/S2Lab')) : null
const S2_LAB_PATH = '/__dev/s2-lab'
// Route-level code splitting: the employee dashboard loads only for employees. AppShell
// focuses its heading once the chunk has rendered.
const EmployeeDashboardPage = lazy(() => import('../features/employee-dashboard/EmployeeDashboardPage')
  .then(module => ({ default: module.EmployeeDashboardPage })))
const EmployeeHistoryPage = lazy(() => import('../features/employee-history/EmployeeHistoryPage')
  .then(module => ({ default: module.EmployeeHistoryPage })))
const ProfilePage = lazy(() => import('../features/profile/ProfilePage').then(module => ({ default: module.ProfilePage })))
const MonitoringPage = lazy(() => import('../features/monitoring/MonitoringPage').then(module => ({ default: module.MonitoringPage })))
const EmployeesPage = lazy(() => import('../features/employees/EmployeesPage').then(module => ({ default: module.EmployeesPage })))
// S2–S4 pages replace their placeholders.
const pages: Record<string, ReturnType<typeof lazy>> = {
  '/employee/dashboard': EmployeeDashboardPage,
  '/employee/history': EmployeeHistoryPage,
  '/employee/profile': ProfilePage,
  '/admin/monitoring': MonitoringPage,
  '/admin/employees': EmployeesPage,
}
const pageFallback = <div aria-busy="true" aria-label="Memuat halaman"><Skeleton variant="line" count={2} /><div className="mt-6"><Skeleton variant="card" /></div></div>

export function AppRouter() {
  const { status } = useAuth()
  const location = useLocation()
  if (Foundation && location.pathname === FOUNDATION_PATH) {
    return <Suspense fallback={<div aria-busy="true" className="p-card"><Skeleton variant="card" /></div>}><Foundation /></Suspense>
  }
  if (S2Lab && location.pathname === S2_LAB_PATH) {
    return <Suspense fallback={<div aria-busy="true" className="p-card"><Skeleton variant="card" /></div>}><S2Lab /></Suspense>
  }
  // Nothing private renders before auth/me resolves.
  if (status === 'pending') return <BootstrapScreen />
  if (status === 'error') return <SessionErrorScreen />
  return <Routes>
    <Route path="/" element={<RootRedirect />} />
    <Route path="/login" element={<GuestOnly><LoginPage /></GuestOnly>} />
    <Route element={<RequireSession><AppShell /></RequireSession>}>
      {privateRoutes.map(route => {
        const Page = pages[route.path]
        return <Route key={route.path} path={route.path}
          element={<RequireRole role={route.role}>
            {Page ? <Suspense fallback={pageFallback}><Page /></Suspense> : <PlaceholderPage route={route} />}
          </RequireRole>} />
      })}
      <Route path="/403" element={<AccessDeniedPage />} />
    </Route>
    <Route path="*" element={<NotFoundPage />} />
  </Routes>
}
