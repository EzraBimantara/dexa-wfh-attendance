import { useEffect } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Construction, SearchX, ShieldX } from 'lucide-react'
import { useAuth } from '../features/auth/auth-context'
import { AppShell } from './AppShell'
import { PageHeader } from '../components/layout/PageHeader'
import { Button } from '../components/ui/Button'
import { EmptyState } from '../components/ui/EmptyState'
import { Skeleton } from '../components/ui/Skeleton'
import type { PrivateRoute } from './permissions'
import { homeFor, privateRoutes, roleLabels } from './permissions'

// Lightweight S1 placeholder inside the shell. S2–S4 replace the body, not the route.
export function PlaceholderPage({ route }: { route: PrivateRoute }) {
  return <>
    <PageHeader title={route.title} subtitle={route.subtitle} />
    <EmptyState variant="empty" icon={Construction} title="Halaman sedang disiapkan"
      description="Konten halaman ini akan tersedia pada tahap berikutnya." />
  </>
}

function homeTitle(path: string): string {
  return privateRoutes.find(route => route.path === path)?.title ?? 'beranda'
}

export function AccessDeniedPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  if (!user) return null
  const home = homeFor(user.role)
  return <>
    <PageHeader title="Akses ditolak" />
    <EmptyState variant="error" icon={ShieldX} title="Halaman ini tidak tersedia untuk akun Anda"
      description={`Anda masuk sebagai ${roleLabels[user.role]}. Buka menu yang tersedia atau kembali ke halaman utama Anda.`}
      action={{ label: `Kembali ke ${homeTitle(home)}`, onClick: () => navigate(home, { replace: true }) }} />
  </>
}

export function NotFoundPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  useEffect(() => { if (!user) document.title = 'Halaman tidak ditemukan · Dexa WFH' }, [user])
  if (user) {
    const home = homeFor(user.role)
    return <AppShell>
      <PageHeader title="Halaman tidak ditemukan" />
      <EmptyState variant="empty" icon={SearchX} title="Alamat ini tidak tersedia"
        description="Periksa kembali alamat yang Anda buka atau gunakan menu navigasi."
        action={{ label: `Kembali ke ${homeTitle(home)}`, onClick: () => navigate(home, { replace: true }) }} />
    </AppShell>
  }
  return <main id="main" className="mx-auto max-w-xl px-page-x py-page-y">
    <h1 className="mb-section text-title tracking-tight">Halaman tidak ditemukan</h1>
    <EmptyState variant="empty" icon={SearchX} title="Alamat ini tidak tersedia" description="Masuk untuk membuka portal absensi." />
    <p className="mt-5"><Link to="/login" replace className="inline-flex min-h-control items-center font-semibold">Ke halaman masuk</Link></p>
  </main>
}

export function BootstrapScreen() {
  return <main id="main" aria-busy="true" aria-label="Memeriksa sesi" className="mx-auto max-w-3xl px-page-x py-page-y">
    <p className="sr-only" role="status">Memeriksa sesi…</p>
    <Skeleton variant="line" count={2} />
    <div className="mt-6"><Skeleton variant="card" /></div>
  </main>
}

const issueCopy = {
  forbidden: { title: 'Akses ditolak', text: 'Akun ini tidak dapat membuka portal. Hubungi Admin HRD bila perlu.' },
  unavailable: { title: 'Layanan belum tersedia', text: 'Layanan autentikasi belum tersedia. Silakan coba lagi nanti.' },
  network: { title: 'Sesi belum dapat diperiksa', text: 'Tidak dapat terhubung ke server. Periksa koneksi Anda, lalu coba lagi.' },
  error: { title: 'Sesi belum dapat diperiksa', text: 'Terjadi kesalahan saat memeriksa sesi. Silakan coba lagi.' },
} as const

// auth/me failed with something other than 401: never show private content or a login
// that pretends to work. Retry stays available.
export function SessionErrorScreen() {
  const { issue, retry, checking, logout, busy } = useAuth()
  const navigate = useNavigate()
  const copy = issueCopy[issue ?? 'error']
  useEffect(() => { document.title = `${copy.title} · Dexa WFH` }, [copy.title])
  return <main id="main" className="mx-auto max-w-xl px-page-x py-page-y">
    <h1 className="text-title tracking-tight">{copy.title}</h1>
    <p role="alert" className="my-5 text-secondary">{copy.text}</p>
    <div className="flex flex-wrap gap-3">
      <Button loading={checking} onClick={retry}>Coba lagi</Button>
      {issue === 'forbidden' && <Button variant="secondary" disabled={busy}
        onClick={() => { void logout(() => navigate('/login', { replace: true })).catch(() => undefined) }}>Kembali ke halaman masuk</Button>}
    </div>
  </main>
}
