import { NavLink } from 'react-router-dom'
import { ClipboardList, FlaskConical, History, LayoutDashboard, LogOut, UserRound, Users } from 'lucide-react'
import type { User } from '../../types'
import { menuFor } from '../../routes/permissions'
import type { NavIcon } from '../../routes/permissions'

const icons: Record<NavIcon, typeof LayoutDashboard> = {
  dashboard: LayoutDashboard, history: History, profile: UserRound, monitoring: ClipboardList, employees: Users,
}

// Menu items come from the same permission matrix the router guards use.
export function Sidebar({ user, collapsed = false, onNavigate, onLogout, onDemo, demoOpen = false }: {
  user: User; collapsed?: boolean; onNavigate?: () => void; onLogout: () => void
  onDemo?: () => void; demoOpen?: boolean
}) {
  const hidden = collapsed ? 'sr-only' : undefined
  return <>
    <div className="sidebar-logo">
      <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width="28" height="28" />
      <span className={collapsed ? 'sr-only' : 'wordmark'}><b>Dexa</b> Group</span>
    </div>
    <nav aria-label="Menu utama">
      {!collapsed && <p className="sidebar-label">Menu utama</p>}
      {menuFor(user.role).map(route => {
        const Icon = icons[route.icon]
        return <NavLink key={route.path} to={route.path} onClick={onNavigate} title={collapsed ? route.label : undefined}
          className={`nav-item ${collapsed ? 'mt-2' : ''}`}>
          <Icon size={20} aria-hidden="true" /><span className={hidden}>{route.label}</span>
        </NavLink>
      })}
    </nav>
    <div className="sidebar-footer">
      {onDemo && <button type="button" onClick={onDemo} title={collapsed ? 'Mode demo' : undefined} className="nav-item"
        aria-haspopup="dialog" aria-expanded={demoOpen} aria-controls={demoOpen ? 'demo-controls' : undefined}>
        <FlaskConical size={20} aria-hidden="true" /><span className={hidden}>Mode demo</span>
      </button>}
      <button type="button" onClick={onLogout} title={collapsed ? 'Keluar' : undefined} className="nav-item" aria-haspopup="dialog">
        <LogOut size={20} aria-hidden="true" /><span className={hidden}>Keluar</span>
      </button>
    </div>
  </>
}
