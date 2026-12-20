import { useCallback, useEffect, useRef, useState } from 'react'
import { DEMO_LOCATION } from '../../api/demo-options'
import { AttendanceDialog } from '../../features/attendance/components/AttendanceDialog'
import { toInstant } from '../../features/attendance/clock-sync'
import { submitMessages } from '../../features/attendance/submit-flow'
import type { SubmitOutcome } from '../../features/attendance/submit-flow'
import { attendanceRules } from '../../lib/attendance/rules'
import { formatWibTime } from '../../lib/date-time/format'
import { atWib, instantMs, wibParts } from '../../lib/date-time/wib'
import { evidenceMessages } from '../../lib/files/evidence'
import type { AttendanceLocation } from '../../types'
import { employee, record, TODAY } from './fixtures'

// DEV-only lab for AttendanceDialog + LocationCard + CameraCapture. Synthetic data only.
//   ?state=onTime|late|closed|cutoff|closing|loading   live server clock start (WIB, ticking)
//   ?outcome=success|existing|retry|retry-success|invalid|closed|conflict|forbidden|unauthenticated|aborted
//   ?open=0 starts closed; ?demo=0 hides "Mode demo"; ?simulated=0 hides the simulated location
// window.__attendanceDialogLab exposes counters for browser checks (no File, no coordinates).
const presets = {
  onTime: '07:30:00', late: '08:12:00', closed: '17:30:00', cutoff: '07:59:52', closing: '16:59:52', loading: null,
} as const
type Preset = keyof typeof presets
const outcomes = ['success', 'existing', 'retry', 'retry-success', 'invalid', 'closed', 'conflict', 'forbidden', 'unauthenticated', 'aborted'] as const
type OutcomeName = (typeof outcomes)[number]

interface LabProbe {
  getUserMediaCalls: number
  geolocationCalls: number
  constraints: unknown[]
  geoOptions: unknown[]
  submits: { samePhoto: boolean | null; sameLocation: boolean | null; photoType: string; photoBytes: number }[]
  cleanups: number
  results: string[]
  tracks: () => string[]
}

// Instrument the device APIs once for this page so a check can count requests and read track
// states. The wrapped calls behave like the originals; ?gumDelay=ms and ?geoDelay=ms hold the
// answer back to test permissions granted late and stale location answers.
const delayOf = (name: string) => Math.max(0, Number(new URLSearchParams(window.location.search).get(name)) || 0)
const streams: MediaStream[] = []
const probe: LabProbe = {
  getUserMediaCalls: 0, geolocationCalls: 0, constraints: [], geoOptions: [], submits: [], cleanups: 0, results: [],
  tracks: () => streams.flatMap(stream => stream.getTracks().map(track => track.readyState)),
}
;(window as unknown as { __attendanceDialogLab?: LabProbe }).__attendanceDialogLab = probe
const media = navigator.mediaDevices
if (media?.getUserMedia && !(media.getUserMedia as { labWrapped?: boolean }).labWrapped) {
  const original = media.getUserMedia.bind(media)
  const wrapped = async (constraints?: MediaStreamConstraints) => {
    probe.getUserMediaCalls++
    probe.constraints.push(constraints)
    const stream = await original(constraints)
    streams.push(stream)
    const wait = delayOf('gumDelay')
    if (wait) await new Promise(resolve => setTimeout(resolve, wait))
    return stream
  }
  Object.assign(wrapped, { labWrapped: true })
  media.getUserMedia = wrapped
}
const geo = navigator.geolocation
if (geo && !(geo.getCurrentPosition as { labWrapped?: boolean }).labWrapped) {
  const original = geo.getCurrentPosition.bind(geo)
  const wrapped = (success: PositionCallback, error?: PositionErrorCallback | null, options?: PositionOptions) => {
    probe.geolocationCalls++
    probe.geoOptions.push(options)
    const wait = delayOf('geoDelay')
    original(position => { if (wait) setTimeout(() => success(position), wait); else success(position) }, error, options)
  }
  Object.assign(wrapped, { labWrapped: true })
  geo.getCurrentPosition = wrapped
}

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

function outcomeFor(name: OutcomeName, attempt: number, nowMs: number): SubmitOutcome {
  const time = wibParts(toInstant(nowMs)).time
  const recorded = () => record(TODAY, time < '06:00:00' || time >= '17:00:00' ? '07:30:03' : time)
  switch (name) {
    case 'success': return { kind: 'success', record: recorded(), recovered: false }
    case 'existing': return { kind: 'existing', record: recorded() }
    case 'retry': return { kind: 'retry', message: submitMessages.retry }
    case 'retry-success': return attempt === 1 ? { kind: 'retry', message: submitMessages.retry } : { kind: 'success', record: recorded(), recovered: false }
    case 'invalid': return { kind: 'invalid', message: submitMessages.invalid, fields: { photo: evidenceMessages.UNREADABLE, location: 'Akurasi lokasi tidak valid.' } }
    case 'closed': return { kind: 'closed', message: 'Absensi hari ini sudah ditutup pukul 17.00 WIB.' }
    case 'conflict': return { kind: 'conflict', message: submitMessages.conflict }
    case 'forbidden': return { kind: 'forbidden', message: submitMessages.forbidden }
    case 'unauthenticated': return { kind: 'unauthenticated' }
    case 'aborted': return { kind: 'aborted' }
  }
}

export default function AttendanceDialogLab() {
  const [params] = useState(() => new URLSearchParams(window.location.search))
  const preset: Preset = (Object.keys(presets) as Preset[]).find(key => key === params.get('state')) ?? 'onTime'
  const outcome: OutcomeName = outcomes.find(key => key === params.get('outcome')) ?? 'success'
  const start = presets[preset]
  const [anchor] = useState(() => start === null ? null : { server: instantMs(atWib(TODAY, start)), mono: performance.now() })
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => tick(value => value + 1), 250)
    return () => window.clearInterval(timer)
  }, [])
  const nowMs = anchor ? anchor.server + (performance.now() - anchor.mono) : null
  const state = nowMs === null ? undefined : attendanceRules.getAttendanceState(toInstant(nowMs), null)

  const [open, setOpen] = useState(params.get('open') !== '0')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const inflight = useRef(false)
  const attempts = useRef(0)
  const last = useRef<{ photo: File; location: AttendanceLocation } | null>(null)
  const latestNow = useRef(nowMs)
  useEffect(() => { latestNow.current = nowMs })

  // A page-like submit: one request at a time, ~800 ms latency, the chosen outcome.
  const onSubmit = useCallback(async (photo: File, location: AttendanceLocation): Promise<SubmitOutcome | null> => {
    if (inflight.current) return null
    inflight.current = true
    setBusy(true)
    const previous = last.current
    probe.submits.push({ samePhoto: previous ? previous.photo === photo : null, sameLocation: previous ? previous.location === location : null,
      photoType: photo.type, photoBytes: photo.size })
    last.current = { photo, location }
    try {
      await pause(800)
      attempts.current++
      return outcomeFor(outcome, attempts.current, latestNow.current ?? 0)
    } finally {
      inflight.current = false
      setBusy(false)
    }
  }, [outcome])

  const cleanups = useRef(new Set<() => void>())
  const registerCleanup = useCallback((cleanup: () => void) => {
    cleanups.current.add(cleanup)
    return () => { cleanups.current.delete(cleanup) }
  }, [])
  const endSession = () => {
    probe.cleanups++
    for (const cleanup of [...cleanups.current]) cleanup()
  }

  const query = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(patch)) next.set(key, value)
    return `?${next.toString()}`
  }

  return <main id="main" className="min-h-dvh bg-canvas px-page-x py-page-y">
    <h1 className="text-title">AttendanceDialog lab</h1>
    <p className="mt-2 max-w-3xl text-secondary">Fixture sintetis: {employee.name}, jam server lab {nowMs === null ? '—' : `${formatWibTime(nowMs)} WIB`} ({state?.state ?? 'memuat'}), hasil submit “{outcome}”.</p>
    <nav aria-label="Preset jam" className="mt-4 flex flex-wrap gap-2 text-small">
      {(Object.keys(presets) as Preset[]).map(key => <a key={key} href={query({ state: key })} aria-current={key === preset ? 'true' : undefined}
        className="rounded-pill border border-border bg-surface px-3 py-1">{key}</a>)}
    </nav>
    <nav aria-label="Hasil submit" className="mt-2 flex flex-wrap gap-2 text-small">
      {outcomes.map(key => <a key={key} href={query({ outcome: key })} aria-current={key === outcome ? 'true' : undefined}
        className="rounded-pill border border-border bg-surface px-3 py-1">{key}</a>)}
    </nav>
    <div className="mt-4 flex flex-wrap gap-3">
      <button type="button" className="min-h-control rounded-button bg-brand px-4 font-semibold text-on-brand" onClick={() => { setResult(null); setOpen(true) }}>Absen sekarang</button>
      <button type="button" className="min-h-control rounded-button border border-border bg-surface px-4 font-semibold" onClick={endSession}>Akhiri sesi (cleanup)</button>
    </div>
    <p role="status" className="mt-4 text-small text-secondary" data-lab-result>{result ?? ''}</p>
    <AttendanceDialog open={open} onClose={() => { probe.results.push('close'); setOpen(false) }}
      employee={preset === 'loading' ? undefined : employee} state={state} nowMs={nowMs} busy={busy} onSubmit={onSubmit}
      onDone={done => {
        probe.results.push(done.kind)
        setResult(`Selesai: ${done.kind} · ${done.record.status} ${done.record.lateMinutes} menit · ${done.record.checkedInAt}`)
        setOpen(false)
      }}
      simulatedLocation={params.get('simulated') === '0' ? undefined : DEMO_LOCATION}
      demo={params.get('demo') !== '0'} registerCleanup={registerCleanup} />
  </main>
}
