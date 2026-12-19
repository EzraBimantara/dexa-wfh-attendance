import { useEffect, useState } from 'react'
import { getApiClient, getApiNotices } from './api'
import type { ApiClient } from './api/client'
import { Button } from './components/ui/Button'
import { Skeleton } from './components/ui/Skeleton'
import { AuthProvider } from './features/auth/AuthProvider'
import { AppRouter } from './routes/router'

export default function App() {
  const [attempt, setAttempt] = useState(0)
  const [api, setApi] = useState<ApiClient | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let mounted = true
    getApiClient().then(value => { if (mounted) setApi(value) }, (reason: unknown) => {
      if (mounted) setError(reason instanceof Error ? reason.message : 'Bootstrap gagal.')
    })
    return () => { mounted = false }
  }, [attempt])
  if (error) return <main className="px-page-x py-page-y"><h1 className="text-title">Aplikasi belum dapat dimuat</h1>
    <p role="alert" className="my-4 text-error">{error}</p><Button onClick={() => { setError(null); setAttempt(value => value + 1) }}>Coba lagi</Button></main>
  if (!api) return <main aria-busy="true" aria-label="Memuat aplikasi" className="px-page-x py-page-y"><Skeleton variant="card" /></main>
  return <>
    {getApiNotices().map(notice => <p role="status" key={notice} className="bg-belum px-page-x py-3 text-small text-belum-fg">{notice}</p>)}
    <AuthProvider api={api}><AppRouter /></AuthProvider>
  </>
}
