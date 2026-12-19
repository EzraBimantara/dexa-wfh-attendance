import { useCallback, useEffect, useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import type { DemoScenario, DemoState } from '../../types'
import { useAuth } from '../auth/auth-context'
import { isAbort } from '../auth/session'
import { demoLabel, demoOptions } from '../../api/demo-options'
import { Overlay } from '../../components/ui/Overlay'
import { Button } from '../../components/ui/Button'
import { Skeleton } from '../../components/ui/Skeleton'
import { instantMs } from '../../lib/date-time/wib'
import { formatWibDateTime } from '../../lib/date-time/format'

// DEV + mock only (lazy chunk gated in AppShell). Controls stay usable while simulated
// failure is on: demo calls and logout are exempt in the adapter.
export default function DemoControls({ onClose }: { onClose: () => void }) {
  const { api, busy, changeDemo } = useAuth()
  const [snapshot, setSnapshot] = useState<{ data: DemoState; receivedAt: number } | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [now, setNow] = useState<number | null>(null)
  const [pending, setPending] = useState<DemoScenario | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Covers the whole change, including re-reading demo.state after the session refresh.
  const [applying, setApplying] = useState(false)
  const resetRef = useRef<HTMLButtonElement>(null)
  const cancelResetRef = useRef<HTMLButtonElement>(null)

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!api.demo) throw new Error('Mode demo tidak tersedia.')
    const data = await api.demo.state({ signal })
    setSnapshot({ data, receivedAt: performance.now() })
  }, [api])
  useEffect(() => {
    const controller = new AbortController()
    load(controller.signal).then(() => setLoadFailed(false), reason => { if (!isAbort(reason)) setLoadFailed(true) })
    return () => controller.abort()
  }, [load, attempt])
  // Display clock: serverNow plus monotonic elapsed time; never the device wall clock.
  useEffect(() => {
    if (!snapshot) return
    const base = instantMs(snapshot.data.serverNow)
    const tick = () => setNow(base + performance.now() - snapshot.receivedAt)
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [snapshot])

  async function change(action: () => Promise<void> | void, success: string) {
    if (applying) return false
    setApplying(true)
    setError(null)
    setMessage(null)
    try {
      if (!(await changeDemo(action))) return false
      await load()
      setMessage(success)
      return true
    } catch (reason) {
      if (!isAbort(reason)) setError('Perubahan belum berhasil. Silakan coba lagi.')
      return false
    } finally { setApplying(false) }
  }
  async function selectScenario(value: DemoScenario) {
    if (busy || applying || !api.demo || value === snapshot?.data.scenario) return
    const demo = api.demo
    setPending(value)
    await change(() => demo.setScenario(value), `Skenario diubah ke ${demoLabel(value)}. Data dimuat ulang.`)
    setPending(null)
  }
  async function reset() {
    if (!api.demo || !snapshot) return
    const demo = api.demo
    if (await change(() => demo.reset(), `Data skenario ${demoLabel(snapshot.data.scenario)} dikembalikan ke awal.`)) {
      setConfirmReset(false)
      requestAnimationFrame(() => resetRef.current?.focus())
    }
  }

  const scenario = pending ?? snapshot?.data.scenario
  return <Overlay id="demo-controls" open title="Mode demo" description="Khusus development dengan data simulasi lokal."
    variant="demo" onClose={onClose} busy={busy}>
    {loadFailed ? <div role="alert" className="text-small text-error">
      <p>Mode demo belum dapat dimuat.</p>
      <Button variant="link" size="sm" onClick={() => { setLoadFailed(false); setAttempt(value => value + 1) }}>Coba lagi</Button>
    </div> : !snapshot ? <div aria-busy="true" aria-label="Memuat Mode demo"><Skeleton variant="line" count={4} /></div> : <>
      <div className="rounded-input bg-surface-hover px-4 py-3">
        <p className="text-small font-semibold" data-demo-scenario>Skenario aktif: {demoLabel(snapshot.data.scenario)}</p>
        <p className="mt-1 text-small tabular-nums text-secondary" data-demo-clock>{now === null ? '—' : formatWibDateTime(now)}</p>
      </div>
      <fieldset className="mt-4" aria-busy={busy || applying || undefined} aria-describedby="demo-scenario-note">
        <legend className="mb-1 text-small font-bold">Skenario waktu</legend>
        <p id="demo-scenario-note" className="mb-2 text-caption text-secondary">Setiap skenario memakai data simulasi terpisah. Jam terus berjalan.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {demoOptions.map(option => <label key={option.value}
            className={`flex min-h-control cursor-pointer items-center gap-3 rounded-input border px-3 py-2 text-small hover:bg-surface-hover ${scenario === option.value ? 'border-link bg-brand-tint' : 'border-border'}`}>
            <input type="radio" name="demo-scenario" value={option.value} checked={scenario === option.value}
              // While applying, only the chosen option stays enabled: arrow keys cannot start a second switch.
              disabled={applying && scenario !== option.value}
              onChange={() => { void selectScenario(option.value) }} className="h-4 w-4 shrink-0 accent-link" />
            <span className="min-w-0"><span className="block font-semibold">{option.label}</span>
              <span className="block text-caption text-secondary">{option.hint}</span></span>
          </label>)}
        </div>
      </fieldset>
      <label className="mt-4 flex min-h-control cursor-pointer items-start gap-3 text-small">
        <input type="checkbox" checked={snapshot.data.failureEnabled} className="mt-1 h-4 w-4 shrink-0 accent-link"
          onChange={event => {
            const enabled = event.target.checked
            const demo = api.demo
            if (!busy && !applying && demo) void change(() => demo.setFailureEnabled(enabled), enabled ? 'Simulasi gangguan aktif.' : 'Simulasi gangguan nonaktif.')
          }} />
        <span><span className="block font-semibold">Simulasikan gangguan jaringan</span>
          <span className="block text-caption text-secondary">20% request gagal setelah autentikasi. Keluar dan Mode demo tidak terpengaruh.</span></span>
      </label>
      <div className="mt-4 border-t border-border pt-4">
        {confirmReset ? <div>
          <p className="mb-3 text-small text-secondary">Reset data skenario {demoLabel(snapshot.data.scenario)}? Perubahan simulasi pada skenario ini akan dihapus. Skenario lain tidak terpengaruh.</p>
          <div className="flex flex-wrap gap-2">
            <button ref={cancelResetRef} type="button" onClick={() => { setConfirmReset(false); requestAnimationFrame(() => resetRef.current?.focus()) }}
              className="min-h-control rounded-button border border-border bg-surface px-3 text-small font-semibold hover:bg-surface-hover">Batal reset</button>
            <Button size="sm" loading={busy} onClick={() => { void reset() }}>Ya, reset skenario</Button>
          </div>
        </div> : <button ref={resetRef} type="button" onClick={() => { setConfirmReset(true); requestAnimationFrame(() => cancelResetRef.current?.focus()) }}
          className="inline-flex min-h-control items-center gap-2 rounded-button border border-border bg-surface px-3 text-small font-semibold hover:bg-surface-hover">
          <RotateCcw size={16} aria-hidden="true" />Reset skenario aktif</button>}
      </div>
      <div role="status">{(busy || applying || message) && <p className="mt-3 text-small text-secondary">{busy || applying ? 'Menerapkan perubahan…' : message}</p>}</div>
      <div role="alert">{error && <p className="mt-2 text-small text-error">{error}</p>}</div>
    </>}
  </Overlay>
}
