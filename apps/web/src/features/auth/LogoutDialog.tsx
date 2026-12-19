import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LogOut } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Overlay } from '../../components/ui/Overlay'
import { useAuth } from './auth-context'

export function LogoutDialog({ onClose }: { onClose: () => void }) {
  const { logout, busy } = useAuth()
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const mock = import.meta.env.VITE_API_MODE === 'mock'
  async function confirm() {
    setError(null)
    try {
      // logout() calls auth.logout once, cancels queries, clears caches and session, then
      // replaces the history entry in the same tick so Back cannot restore private content.
      await logout(() => navigate('/login', { replace: true, state: { signedOut: true } }))
    } catch {
      setError('Belum dapat keluar. Periksa koneksi Anda, lalu coba lagi.')
    }
  }
  return <Overlay open title="Keluar dari akun?" onClose={onClose} busy={busy}>
    <p className="text-secondary">Anda akan kembali ke halaman masuk.{mock && ' Data simulasi tetap tersedia di perangkat ini.'}</p>
    <div role="alert">{error && <p className="mt-4 text-small text-error">{error}</p>}</div>
    <div className="mt-6 flex flex-wrap justify-end gap-3">
      <button data-autofocus type="button" disabled={busy} onClick={onClose}
        className="min-h-control rounded-button border border-border bg-surface px-4 py-2 text-small font-semibold hover:bg-surface-hover disabled:cursor-not-allowed">Batal</button>
      <Button icon={LogOut} loading={busy} onClick={() => { void confirm() }}>Keluar</Button>
    </div>
  </Overlay>
}
