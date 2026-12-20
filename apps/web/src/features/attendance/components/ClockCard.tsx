import { useId } from 'react'
import type { CSSProperties } from 'react'
import { Camera, CircleAlert, FileCheck2, Lock, RefreshCw } from 'lucide-react'
import type { AttendanceState } from '../../../types'
import { Button } from '../../../components/ui/Button'
import { formatWibTime } from '../../../lib/date-time/format'
import { instantMs } from '../../../lib/date-time/wib'
import { actionFor, dateLine, figureFor, pillFor, railLabel, railPoints, railProgress } from '../clock-card-model'
import type { DekaPose, RequirementTileProps } from '../clock-card-model'
import dekaRest from '../../../assets/mascot/deka-rest.webp'
import dekaSuccess from '../../../assets/mascot/deka-success.webp'
import dekaWave from '../../../assets/mascot/deka-wave.webp'
import dekaWorking from '../../../assets/mascot/deka-working.webp'
import './clock-card.css'

export interface ClockCardProps {
  value?: AttendanceState      // live display state the page recomputes every second with rules.ts on live server time
  nowMs: number | null         // live server time in epoch ms; null until the first sync
  loading?: boolean            // no state yet: "sync" look, submit blocked. With a value: refetch, data kept (aria-busy)
  error?: { message: string }  // state unavailable: submit blocked, retry offered (wins over a stale value)
  onRetry?: () => void
  pose: DekaPose
  // 06 moves the location/photo/send checks into the attendance modal; kept for API compatibility.
  requirements?: readonly RequirementTileProps[]
  onStart: () => void          // only TEPAT_WAKTU / TERLAMBAT
  onReceipt: (id: string) => void // only SUDAH_ABSEN
}

const dekaArt: Record<DekaPose, string> = { wave: dekaWave, working: dekaWorking, rest: dekaRest, success: dekaSuccess }
const actionIcons = { camera: Camera, receipt: FileCheck2, lock: Lock, retry: RefreshCw } as const

// "Absensi hari ini" · mockup 06 white card: small Deka, date with the live WIB time, an outlined
// pill, the contextual main figure and a proportional rail from opening to closing time (now
// marker only while open). The state comes from rules.ts on server time; the page re-renders it
// every second, so the card keeps no timer. Seconds are never announced (no live region).
export function ClockCard({ value, nowMs, loading, error, onRetry, pose, onStart, onReceipt }: ClockCardProps) {
  const headingId = useId()
  const state = error ? undefined : value
  const status = { loading: !state && !error, error: !!error }
  const now = nowMs ?? (state ? instantMs(state.serverNow) : null)
  const pill = pillFor(state, status)
  const figure = figureFor(state, now, status)
  const action = actionFor(state, status)
  const rail = state && now !== null ? railProgress(state.state, now) : null
  const ActionIcon = actionIcons[action.icon]
  const busy = !!loading || status.loading
  const lateNow = state?.state === 'TERLAMBAT'

  const run = () => {
    if (action.kind === 'start') onStart()
    else if (action.kind === 'receipt' && action.recordId) onReceipt(action.recordId)
    else if (action.kind === 'retry') onRetry?.()
  }

  return <article aria-labelledby={headingId} aria-busy={busy || undefined} data-state={error ? 'error' : state?.state ?? 'loading'}
    className="clock-card h-full rounded-card bg-surface p-card text-primary shadow-card">
    <div className="clock-card__top">
      <h2 id={headingId} className="clock-card__title">Absensi hari ini</h2>
      <p className="clock-card__pill" data-tone={pill.tone}>
        <span className="clock-card__pulse" data-live={pill.pulse || undefined} aria-hidden="true" />
        <span>{pill.text}</span>
      </p>
      <img className="clock-card__deka" data-pose={pose} src={dekaArt[pose]} alt="" aria-hidden="true" draggable={false} />
    </div>
    <p className="clock-card__date">
      {dateLine(state, now)}
      {now !== null && <> · <time dateTime={new Date(Math.floor(now / 1000) * 1000).toISOString()}>{formatWibTime(now, { seconds: false })}</time> WIB</>}
    </p>
    <p className="clock-card__figure">
      {figure.dateTime ? <time dateTime={figure.dateTime}>{figure.value}</time> : figure.value}
      <span className="clock-card__note">{figure.note}</span>
    </p>

    <div className="clock-card__timeline">
      <div className="clock-card__schedule" data-hidden={rail ? undefined : ''} aria-hidden={rail ? undefined : true}>
      <div className="clock-card__rail" role="img" aria-label={rail && now !== null && state ? railLabel(state.state, now) : 'Jadwal absensi'}
        data-closed={!rail || rail.closed || undefined} data-late={lateNow || undefined}
        style={{ '--fraction': rail?.fraction ?? 0, '--cutpos': `${(rail?.cutoff ?? 2 / 11) * 100}%` } as CSSProperties}>
        <i className="clock-card__track" /><i className="clock-card__window" /><i className="clock-card__fill" />
        <u className="clock-card__pt clock-card__pt--open" /><u className="clock-card__pt clock-card__pt--cutoff" />
        <u className="clock-card__pt clock-card__pt--close" /><u className="clock-card__pt clock-card__pt--now" />
        <span className="clock-card__now">{now !== null ? formatWibTime(now, { seconds: false }) : ''}</span>
      </div>
      <ul className="clock-card__points" aria-hidden="true"
        style={{ '--cutpos': `${(rail?.cutoff ?? 2 / 11) * 100}%` } as CSSProperties}>
        {railPoints.map(point => <li key={point.key} data-point={point.key}><b>{point.time}</b><small>{point.label}</small></li>)}
      </ul>
      </div>
      {error && <p className="clock-card__notice" role="alert"><CircleAlert size={18} aria-hidden="true" />{error.message}</p>}
    </div>

    <div className="clock-card__action">
      <Button variant="primary" size="lg" fullWidth icon={ActionIcon} onClick={run}
        disabled={action.kind === 'none' || (action.kind === 'retry' && !onRetry)}
        loading={action.kind === 'retry' && !!loading}>{action.label}</Button>
    </div>
  </article>
}
