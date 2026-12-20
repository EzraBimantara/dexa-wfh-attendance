import { lazy, Suspense, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { RefreshCw } from 'lucide-react'
import { Sidebar } from '../components/layout/Sidebar'
import { Topbar } from '../components/layout/Topbar'
import { Overlay } from '../components/ui/Overlay'
import { Button } from '../components/ui/Button'
import { LogoutDialog } from '../features/auth/LogoutDialog'
import { useAuth } from '../features/auth/auth-context'
import { matchPrivateRoute, titleFor } from './permissions'

// Statically false outside DEV + mock, so production and HTTP builds drop the demo chunk.
const DemoControls = import.meta.env.DEV && import.meta.env.VITE_API_MODE === 'mock'
  ? lazy(() => import('../features/demo/DemoControls')) : null

type OverlayKind = 'menu' | 'logout' | 'demo' | null

// Route-level composition (lives in routes/ because it wires features into the shared
// layout components Sidebar/Topbar, which import no feature code).
export function AppShell({ children }: { children?: ReactNode }) {
  const { user, demoAvailable, issue, checking, retry } = useAuth()
  const location = useLocation()
  const [collapsed, setCollapsed] = useState(false)
  const [overlay, setOverlay] = useState<OverlayKind>(null)
  // A wrong-role URL never shows the forbidden page title, not even for the frame before /403.
  const route = matchPrivateRoute(location.pathname)
  const title = route && user && route.role !== user.role ? 'Akses ditolak' : titleFor(location.pathname)
  useEffect(() => { document.title = `${title} · Dexa WFH` }, [title])
  // After every client-side navigation, move focus to the new page heading. A lazily loaded
  // page renders its heading a moment later, so wait for it (bounded) instead of giving up.
  useEffect(() => {
    let observer: MutationObserver | null = null
    let timer = 0
    const focusHeading = () => {
      const heading = document.getElementById('page-heading')
      heading?.focus()
      return !!heading
    }
    const frame = requestAnimationFrame(() => {
      if (focusHeading()) return
      observer = new MutationObserver(() => { if (focusHeading()) observer?.disconnect() })
      observer.observe(document.getElementById('main') ?? document.body, { childList: true, subtree: true })
      timer = window.setTimeout(() => observer?.disconnect(), 3000)
    })
    return () => { cancelAnimationFrame(frame); observer?.disconnect(); window.clearTimeout(timer) }
  }, [location.pathname])
  if (!user) return null
  const close = () => setOverlay(null)
  const navigation = {
    user,
    onLogout: () => setOverlay('logout'),
    onDemo: demoAvailable && DemoControls ? () => setOverlay(current => current === 'demo' ? null : 'demo') : undefined,
    demoOpen: overlay === 'demo',
  }
  return <div className="app-shell" data-collapsed={collapsed || undefined}>
    <a href="#main" className="skip-link" onClick={event => { event.preventDefault(); document.getElementById('main')?.focus() }}>Lewati ke konten utama</a>
    <div id="app-sidebar" className="app-sidebar"><Sidebar {...navigation} collapsed={collapsed} /></div>
    <div className="app-content">
      <Topbar title={title} user={user} onMenu={() => setOverlay('menu')} menuOpen={overlay === 'menu'}
        collapsed={collapsed} onToggleSidebar={() => setCollapsed(value => !value)} />
      {issue && <div role="alert" className="flex flex-wrap items-center gap-x-4 gap-y-1 bg-belum px-page-x py-2 text-small text-belum-fg">
        <p>Sesi belum dapat diperbarui. Periksa koneksi Anda.</p>
        <Button variant="link" size="sm" icon={RefreshCw} loading={checking} onClick={retry}>Coba lagi</Button>
      </div>}
      <main id="main" tabIndex={-1} className="app-main">{children ?? <Outlet />}</main>
    </div>
    {overlay === 'menu' && <Overlay id="app-drawer" open title="Menu navigasi" variant="drawer" onClose={close}>
      <Sidebar {...navigation} onNavigate={close} />
    </Overlay>}
    {overlay === 'logout' && <LogoutDialog onClose={close} />}
    {overlay === 'demo' && DemoControls && <Suspense fallback={<p role="status" className="sr-only">Memuat Mode demo…</p>}>
      <DemoControls onClose={close} />
    </Suspense>}
  </div>
}
