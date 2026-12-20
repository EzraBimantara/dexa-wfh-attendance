import { useEffect, useState } from 'react'
import type { AttendanceRecord } from '../../types'
import { AttendanceReceipt } from '../../features/attendance/components/AttendanceReceipt'
import { AttendanceSuccess } from '../../features/attendance/components/AttendanceSuccess'
import { employee, record, TODAY, todayLate, todayOnTime } from './fixtures'

// DEV-only lab: AttendanceSuccess and AttendanceReceipt in every state, opened over a page.
// ?state=<name> opens one state on load; the buttons below open any state from the page so
// focus restore can be checked. Synthetic data only (fixtures.ts).
type Receipt = { record?: AttendanceRecord; loading?: boolean; missing?: boolean; error?: { message: string }; demo: boolean; employee: boolean }
type View = { kind: 'success'; record: AttendanceRecord } | ({ kind: 'receipt' } & Receipt)

const noLocation = record(TODAY, '07:30:03', null)
const longLabel = record(TODAY, '07:41:09', 'Kecamatan Tegalsari, Kota Surabaya, Jawa Timur (perkiraan)')
const LATENCY_MS = 900

const presets: Record<string, { label: string; view: View }> = {
  'success-hadir': { label: 'Success · Hadir', view: { kind: 'success', record: todayOnTime } },
  'success-late': { label: 'Success · Terlambat', view: { kind: 'success', record: todayLate } },
  'receipt-hadir': { label: 'Receipt · Hadir', view: { kind: 'receipt', record: todayOnTime, demo: true, employee: true } },
  'receipt-late': { label: 'Receipt · Terlambat', view: { kind: 'receipt', record: todayLate, demo: true, employee: true } },
  'receipt-no-location': { label: 'Receipt · lokasi null', view: { kind: 'receipt', record: noLocation, demo: true, employee: true } },
  'receipt-long-label': { label: 'Receipt · label panjang, non-demo', view: { kind: 'receipt', record: longLabel, demo: false, employee: true } },
  'receipt-loading': { label: 'Receipt · loading', view: { kind: 'receipt', loading: true, demo: true, employee: true } },
  'receipt-missing': { label: 'Receipt · missing (404)', view: { kind: 'receipt', missing: true, demo: true, employee: true } },
  'receipt-error': { label: 'Receipt · error + retry', view: { kind: 'receipt', error: { message: 'Tidak dapat terhubung. Periksa koneksi Anda, lalu coba lagi.' }, demo: true, employee: true } },
}

export default function AttendanceResultsLab() {
  const initial = presets[new URLSearchParams(window.location.search).get('state') ?? '']?.view ?? null
  const [view, setView] = useState<View | null>(initial)
  // Simulated latency for "Lihat bukti absensi" and "Coba lagi": loading, then the record.
  const [pending, setPending] = useState<AttendanceRecord | null>(null)
  useEffect(() => {
    if (!pending) return
    const timer = window.setTimeout(() => {
      setView(current => current?.kind === 'receipt' ? { ...current, loading: false, error: undefined, record: pending } : current)
      setPending(null)
    }, LATENCY_MS)
    return () => window.clearTimeout(timer)
  }, [pending])
  const load = (next: AttendanceRecord) => {
    setView({ kind: 'receipt', loading: true, demo: true, employee: true })
    setPending(next)
  }
  const close = () => { setPending(null); setView(null) }
  return <main id="main" tabIndex={-1} className="mx-auto max-w-5xl px-page-x py-page-y">
    <h1 className="text-title">AttendanceResults</h1>
    <p className="mt-2 text-secondary">AttendanceSuccess dan AttendanceReceipt dengan fixture sintetis. Buka satu state:</p>
    <div className="mt-6 flex flex-wrap gap-3">
      {Object.entries(presets).map(([name, preset]) =>
        <button key={name} type="button" data-state={name} onClick={() => setView(preset.view)}
          className="min-h-control rounded-button border border-border bg-surface px-4 text-small font-semibold hover:bg-surface-hover">
          {preset.label}
        </button>)}
    </div>
    <p className="mt-6 text-small text-secondary">“Lihat bukti absensi” dan “Coba lagi” memuat receipt selama {LATENCY_MS} ms.</p>
    {view?.kind === 'success' && <AttendanceSuccess open record={view.record} onClose={close}
      onReceipt={id => { if (id === view.record.id) load(view.record) }} />}
    {view?.kind === 'receipt' && <AttendanceReceipt open onClose={close} record={view.record}
      employee={view.employee ? employee : undefined} loading={view.loading} missing={view.missing} error={view.error}
      onRetry={() => load(todayOnTime)} demo={view.demo} />}
  </main>
}
