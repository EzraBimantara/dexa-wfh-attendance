import { useId } from 'react'
import type { CSSProperties } from 'react'
import { Camera, CircleAlert, FileCheck2, Lock, RefreshCw } from 'lucide-react'
import type { AttendanceState } from '../../../types'
import { Button } from '../../../components/ui/Button'
import { instantMs } from '../../../lib/date-time/wib'
import {
  actionFor, badgeFor, clockHeading, clockTime, dateLine, railDescription, railFraction, railNowLabel, railSegments,
} from '../clock-card-model'
import type { DekaPose, RequirementTileProps } from '../clock-card-model'
import { RequirementTile } from './RequirementTile'
import dekaRest from '../../../assets/mascot/deka-rest.webp'
import dekaSuccess from '../../../assets/mascot/deka-success.webp'
import dekaWave from '../../../assets/mascot/deka-wave.webp'
import dekaWorking from '../../../assets/mascot/deka-working.webp'
import './clock-card.css'

export interface ClockCardProps {
  value?: AttendanceState      // live display state the page recomputes every second with rules.ts on live server time
  nowMs: number | null         // live server time in epoch ms; null until the first sync
  loading?: boolean            // no state yet: 04D "sync" look, submit blocked. With a value: refetch, data kept (aria-busy)
  error?: { message: string }  // state unavailable: submit blocked, retry offered (wins over a stale value)
  onRetry?: () => void
  pose: DekaPose
  requirements: readonly RequirementTileProps[]
  onStart: () => void          // only TEPAT_WAKTU / TERLAMBAT
  onReceipt: (id: string) => void // only SUDAH_ABSEN
}

const dekaArt: Record<DekaPose, string> = { wave: dekaWave, working: dekaWorking, rest: dekaRest, success: dekaSuccess }
const actionIcons = { camera: Camera, receipt: FileCheck2, lock: Lock, retry: RefreshCw } as const

// The dashboard's only ink card (04D "Absensi hari ini"). It renders what its props say: the
// state comes from rules.ts on server time (the page re-renders it every second, so the card
// keeps no timer), the texts from clock-card-model. Seconds are never announced (no live region).
export function ClockCard({ value, nowMs, loading, error, onRetry, pose, requirements, onStart, onReceipt }: ClockCardProps) {
  const headingId = useId()
  const state = error ? undefined : value
  const status = { loading: !state && !error, error: !!error }
  const now = nowMs ?? (state ? instantMs(state.serverNow) : null)
  const badge = badgeFor(state, now, status)
  const time = clockTime(state, now)
  const action = actionFor(state, status)
  const showRail = !!state && now !== null
  const ActionIcon = actionIcons[action.icon]
  const busy = !!loading || status.loading

  const run = () => {
    if (action.kind === 'start') onStart()
    else if (action.kind === 'receipt' && action.recordId) onReceipt(action.recordId)
    else if (action.kind === 'retry') onRetry?.()
  }

  return <article aria-labelledby={headingId} aria-busy={busy || undefined} data-state={error ? 'error' : state?.state ?? 'loading'}
    className="clock-card h-full rounded-card bg-clock p-clock text-surface shadow-clock">
    <div className="clock-card__top">
      <div className="clock-card__title">
        <h2 id={headingId} className="text-card tracking-tight">{clockHeading(state)}</h2>
        <p className="clock-card__badge" data-tone={badge.tone}>
          <span className="clock-card__pulse" data-live={badge.pulse || undefined} aria-hidden="true" />
          <span>{badge.text}{badge.hint && <span className="sr-only">{badge.hint}</span>}</span>
        </p>
      </div>
      <p className="clock-card__date text-small text-slate-300">{dateLine(state, now)}</p>
      <p className="clock-card__clock">
        {time.dateTime
          ? <time className="clock-card__time text-time tabular-nums tracking-tighter text-surface" dateTime={time.dateTime}>{time.text}</time>
          : <><span className="clock-card__time clock-card__time--empty text-time tabular-nums" aria-hidden="true">{time.text}</span>
            <span className="sr-only">Waktu server belum tersedia</span></>}
        <span className="clock-card__unit">WIB</span>
      </p>
      <img className="clock-card__deka" data-pose={pose} src={dekaArt[pose]} alt="" aria-hidden="true" draggable={false} />
    </div>

    <div className="clock-card__timeline">
      <div className="clock-card__schedule" data-hidden={showRail ? undefined : ''} aria-hidden={showRail ? undefined : true}>
        <div className="clock-card__rail" role="img" aria-label={showRail ? railDescription(now) : 'Jadwal absensi'}
          style={{ '--fraction': showRail ? railFraction(state.state, now) : 0 } as CSSProperties}>
          <span className="clock-card__pin" />
          <span className="clock-card__now"><span>{showRail ? railNowLabel(now) : ''}</span></span>
        </div>
        {/* Visible schedule; the rail's text alternative already names every window. */}
        <ul className="clock-card__segments" aria-hidden="true">
          {railSegments.map(segment => <li key={segment.key}><b>{segment.title}</b><small>{segment.range}</small></li>)}
        </ul>
      </div>
      {error && <p className="clock-card__notice text-small" role="alert"><CircleAlert size={18} aria-hidden="true" />{error.message}</p>}
    </div>

    <ol className="clock-card__tiles" aria-label="Tahapan absensi">
      {requirements.map(tile => <RequirementTile key={tile.kind} {...tile} />)}
    </ol>

    <div className="clock-card__action">
      <Button variant="primary" size="lg" fullWidth icon={ActionIcon} onClick={run}
        disabled={action.kind === 'none' || (action.kind === 'retry' && !onRetry)}
        loading={action.kind === 'retry' && !!loading}>{action.label}</Button>
    </div>
  </article>
}
