import { Link } from 'react-router-dom'
import { PanelLeft } from 'lucide-react'
import type { User } from '../../types'
import { Avatar } from '../ui/Avatar'
import { roleLabels } from '../../routes/permissions'

// Identity (name, avatar, role) always comes from the session user.
export function Topbar({ title, user, onMenu, menuOpen, collapsed, onToggleSidebar }: {
  title: string; user: User; onMenu: () => void; menuOpen: boolean
  collapsed: boolean; onToggleSidebar: () => void
}) {
  const identity = <>
    <Avatar name={user.name} src={user.avatarUrl} decorative />
    <span className="hidden min-w-0 text-left sm:block">
      <span className="block max-w-48 truncate text-small font-bold text-primary" data-user-name>{user.name}</span>
      <span className="block text-caption text-secondary">{roleLabels[user.role]}</span>
    </span>
  </>
  return <header className="app-topbar">
    <button id="app-menu-trigger" type="button" className="icon-button lg:hidden" aria-label="Buka menu navigasi"
      aria-haspopup="dialog" aria-expanded={menuOpen} aria-controls={menuOpen ? 'app-drawer' : undefined} onClick={onMenu}>
      <PanelLeft size={22} aria-hidden="true" />
    </button>
    <button type="button" className="icon-button hidden lg:inline-flex" aria-label={collapsed ? 'Perluas navigasi' : 'Ciutkan navigasi'}
      aria-expanded={!collapsed} aria-controls="app-sidebar" onClick={onToggleSidebar}>
      <PanelLeft size={22} aria-hidden="true" />
    </button>
    <p className="min-w-0 flex-1 truncate text-card">{title}</p>
    {user.role === 'EMPLOYEE'
      ? <Link to="/employee/profile" aria-label={`Profil ${user.name}`} className="flex min-h-control items-center gap-3 rounded-button px-2 py-1 hover:bg-surface-hover hover:no-underline">{identity}</Link>
      : <div className="flex items-center gap-3 px-2 py-1" aria-label={`${user.name}, ${roleLabels[user.role]}`} role="group">{identity}</div>}
  </header>
}
