import { useEffect, useState } from 'react'
import type { AttendanceRecord, AttendanceState } from '../../types'
import { attendanceRules } from '../../lib/attendance/rules'
import { atWib } from '../../lib/date-time/wib'
import { ClockCard } from '../../features/attendance/components/ClockCard'
import { poseFor, requirementsFor } from '../../features/attendance/clock-card-model'
import type { RequirementTileProps } from '../../features/attendance/clock-card-model'
import { states, TODAY, todayLate } from './fixtures'

// DEV-only lab: every ClockCard state with synthetic fixtures, at the dashboard column width
// (559 px at 1440) and the phone content width (358 px at 390). Query parameters:
//   ?lab=ClockCard&state=<case>&w=559,358   one case, chosen widths
//   live cases tick from a fixed server time across a boundary (08.00.01 or 17.00.00).

type Case = {
  title: string
  value?: AttendanceState
  nowMs: number | null
  loading?: boolean
  error?: { message: string }
  requirements?: readonly RequirementTileProps[]
  live?: { from: string; record: AttendanceRecord | null }
}

const at = (value: AttendanceState) => Date.parse(value.serverNow)
const ERROR = { message: 'Status absensi belum bisa dimuat. Periksa koneksi, lalu coba lagi.' }

const cases: Record<string, Case> = {
  beforeOpen: { title: 'BELUM_DIBUKA · 05.30', value: states.beforeOpen, nowMs: at(states.beforeOpen) },
  onTime: { title: 'TEPAT_WAKTU · 07.30', value: states.onTime, nowMs: at(states.onTime) },
  late: { title: 'TERLAMBAT · 08.12', value: states.late, nowMs: at(states.late) },
  closed: { title: 'DITUTUP · 17.30', value: states.closed, nowMs: at(states.closed) },
  weekend: { title: 'LIBUR · Sabtu 07.30', value: states.weekend, nowMs: at(states.weekend) },
  submittedOnTime: { title: 'SUDAH_ABSEN tepat waktu · record 07.30.03, now 07.45', value: states.submittedOnTime, nowMs: at(states.submittedOnTime) },
  submittedLate: { title: 'SUDAH_ABSEN terlambat · record 08.12.40, now 08.20', value: states.submittedLate, nowMs: at(states.submittedLate) },
  loading: { title: 'Loading (no state yet)', nowMs: null, loading: true },
  error: { title: 'Error (state unavailable)', nowMs: null, error: ERROR },
  errorRetrying: { title: 'Error, retry in flight', nowMs: null, error: ERROR, loading: true },
  refetch: { title: 'Refetch with data (aria-busy)', value: states.onTime, nowMs: at(states.onTime), loading: true },
  tiles: {
    title: 'Every tile state (loading, ready, error / done, waiting)', value: states.onTime, nowMs: at(states.onTime),
    requirements: [
      { kind: 'location', state: 'loading', detail: 'Mencari…' },
      { kind: 'photo', state: 'ready', detail: 'Siap' },
      { kind: 'send', state: 'error', detail: 'Gagal terkirim' },
    ],
  },
  tilesDone: {
    title: 'Mixed tiles (done, waiting, ready)', value: states.onTime, nowMs: at(states.onTime),
    requirements: [
      { kind: 'location', state: 'done', detail: 'Terkirim' },
      { kind: 'photo', state: 'waiting', detail: 'Belum ada' },
      { kind: 'send', state: 'ready', detail: 'Siap kirim' },
    ],
  },
  liveCutoff: { title: 'Live from 07.59.55 (switches to TERLAMBAT at 08.00.01)', nowMs: null, live: { from: atWib(TODAY, '07:59:55'), record: null } },
  liveClose: { title: 'Live from 16.59.55 (switches to DITUTUP at 17.00.00)', nowMs: null, live: { from: atWib(TODAY, '16:59:55'), record: null } },
  liveSubmitted: { title: 'Live SUDAH_ABSEN late from 16.59.55 (rail stays live)', nowMs: null, live: { from: atWib(TODAY, '16:59:55'), record: todayLate } },
}

// Lab-only simulated server clock: a fixed server instant plus monotonic time since mount.
function useSimulatedServer(live: Case['live']) {
  const [anchor] = useState(() => ({ serverMs: live ? Date.parse(live.from) : 0, monotonicMs: performance.now() }))
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!live) return
    const timer = window.setInterval(() => setTick(value => value + 1), 250)
    return () => window.clearInterval(timer)
  }, [live])
  if (!live) return null
  const nowMs = anchor.serverMs + (performance.now() - anchor.monotonicMs)
  return { nowMs, value: attendanceRules.getAttendanceState(new Date(nowMs).toISOString(), live.record) }
}

function LabCard({ item, width }: { item: Case; width: number }) {
  const live = useSimulatedServer(item.live)
  const value = live?.value ?? item.value
  const nowMs = live?.nowMs ?? item.nowMs
  const [log, setLog] = useState('')
  return <div style={{ width }} className="flex flex-col gap-2">
    <ClockCard value={value} nowMs={nowMs} loading={item.loading} error={item.error}
      onRetry={() => setLog('onRetry()')}
      pose={poseFor(value, { loading: item.loading, error: !!item.error })}
      requirements={item.requirements ?? requirementsFor(value, { loading: item.loading })}
      onStart={() => setLog('onStart()')} onReceipt={id => setLog(`onReceipt(${id})`)} />
    <p className="text-caption text-secondary" data-lab-log>{log || `${width} px`}</p>
  </div>
}

export default function ClockCardLab() {
  const params = new URLSearchParams(window.location.search)
  const only = params.get('state')
  const widths = (params.get('w') ?? '559,358').split(',').map(Number).filter(value => value > 0)
  const shown = Object.entries(cases).filter(([key]) => !only || key === only)
  return <main id="main" className="min-h-screen bg-canvas px-4 py-6">
    {!only && <>
      <h1 className="text-title">ClockCard lab</h1>
      <p className="mt-2 text-secondary">Fixture sintetis (DEV). Lebar 559 px = kolom dashboard di 1440, 358 px = konten di 390.</p>
    </>}
    <div className="mt-6 flex flex-col gap-10">
      {shown.map(([key, item]) => <section key={key} aria-label={item.title}>
        {!only && <p className="mb-3 text-small font-semibold">{key} · {item.title}</p>}
        <div className="flex flex-wrap items-start gap-6">
          {widths.map(width => <LabCard key={width} item={item} width={width} />)}
        </div>
      </section>)}
    </div>
  </main>
}
