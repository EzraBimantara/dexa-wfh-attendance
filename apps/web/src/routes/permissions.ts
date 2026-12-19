import type { Role } from '../types'

// Single permission matrix for router guards, sidebar menu and returnTo validation.
export type NavIcon = 'dashboard' | 'history' | 'profile' | 'monitoring' | 'employees'
export interface PrivateRoute {
  path: string; role: Role; label: string; title: string; subtitle: string; icon: NavIcon
}

export const privateRoutes = [
  { path: '/employee/dashboard', role: 'EMPLOYEE', label: 'Dashboard', title: 'Dashboard',
    subtitle: 'Absensi hari ini dan ringkasan kehadiran Anda.', icon: 'dashboard' },
  { path: '/employee/history', role: 'EMPLOYEE', label: 'Riwayat Absensi', title: 'Riwayat Absensi',
    subtitle: 'Rekap kehadiran dan bukti absensi Anda.', icon: 'history' },
  { path: '/employee/profile', role: 'EMPLOYEE', label: 'Profil Saya', title: 'Profil Saya',
    subtitle: 'Data diri, jadwal kerja dan foto profil.', icon: 'profile' },
  { path: '/admin/monitoring', role: 'ADMIN_HRD', label: 'Monitoring', title: 'Monitoring Absensi',
    subtitle: 'Pantau kehadiran karyawan secara read-only.', icon: 'monitoring' },
  { path: '/admin/employees', role: 'ADMIN_HRD', label: 'Master Karyawan', title: 'Master Karyawan',
    subtitle: 'Kelola profil, divisi, dan akses akun karyawan.', icon: 'employees' },
] as const satisfies readonly PrivateRoute[]

export const roleLabels: Record<Role, string> = { EMPLOYEE: 'Karyawan', ADMIN_HRD: 'Admin HRD' }

export function homeFor(role: Role): string {
  return role === 'EMPLOYEE' ? '/employee/dashboard' : '/admin/monitoring'
}

export function menuFor(role: Role): readonly PrivateRoute[] {
  return privateRoutes.filter(route => route.role === role)
}

export function canAccess(role: Role, path: string): boolean {
  return matchPrivateRoute(path)?.role === role
}

// Router matching is case-insensitive and tolerates a trailing slash; mirror that here.
export function matchPrivateRoute(pathname: string): PrivateRoute | undefined {
  const normalized = (pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname).toLowerCase()
  return privateRoutes.find(route => route.path === normalized)
}

export function titleFor(pathname: string): string {
  return matchPrivateRoute(pathname)?.title ?? (pathname.replace(/\/+$/, '').toLowerCase() === '/403' ? 'Akses ditolak' : 'Halaman tidak ditemukan')
}

// returnTo accepts only an internal private path from the matrix (optionally for one role)
// and always yields the canonical matrix path, never caller-provided text.
export function safeReturnTo(value: unknown, role?: Role): string | null {
  if (typeof value !== 'string' || value.length > 200) return null
  if (!value.startsWith('/') || value.startsWith('//') || /[\\%?#:@\s]/.test(value)) return null
  if ([...value].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return null
  const route = matchPrivateRoute(value)
  return route && (!role || route.role === role) ? route.path : null
}

export function readReturnTo(state: unknown): unknown {
  return state && typeof state === 'object' && 'returnTo' in state ? state.returnTo : null
}
