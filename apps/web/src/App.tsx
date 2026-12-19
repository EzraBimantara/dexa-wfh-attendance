import { lazy, Suspense, useEffect, useState } from 'react'
import { getApiClient, getApiNotices } from './api'
import { Button } from './components/ui/Button'
import { Skeleton } from './components/ui/Skeleton'

const Foundation = import.meta.env.DEV ? lazy(() => import('./dev/Foundation')) : null

export default function App() {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<{ ready: boolean; error?: string }>({ ready: false })
  useEffect(() => {
    let mounted = true
    getApiClient().then(() => { if (mounted) setState({ ready: true }) }, (error: unknown) => {
      if (mounted) setState({ ready: false, error: error instanceof Error ? error.message : 'Bootstrap gagal.' })
    })
    return () => { mounted = false }
  }, [attempt])
  if (state.error) return <main className="px-page-x py-page-y"><h1 className="text-title">Aplikasi belum dapat dimuat</h1>
    <p role="alert" className="my-4 text-error">{state.error}</p><Button onClick={() => { setState({ ready: false }); setAttempt(value => value + 1) }}>Coba lagi</Button></main>
  if (!state.ready) return <main aria-busy="true" aria-label="Memuat aplikasi" className="px-page-x py-page-y"><Skeleton variant="card" /></main>
  return <>
    {getApiNotices().map(notice => <p role="status" key={notice} className="bg-belum px-page-x py-3 text-small text-belum-fg">{notice}</p>)}
    {Foundation ? <Suspense fallback={<div aria-busy="true" className="p-card"><Skeleton variant="card" /></div>}><Foundation /></Suspense>
      : <main className="px-page-x py-page-y"><img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="Dexa" width="40" height="40" />
        <h1 className="mt-4 text-title">Dexa WFH</h1><p className="mt-2 text-secondary">Aplikasi sedang disiapkan.</p></main>}
  </>
}
