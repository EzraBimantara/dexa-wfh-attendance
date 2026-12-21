import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { CircleAlert, Clock3, RefreshCw } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Skeleton } from '../../../components/ui/Skeleton'
import type { AttendanceRules } from '../../../lib/attendance/rules'
import { wibParts } from '../../../lib/date-time/wib'
import type { AttendanceDay, LocalDate } from '../../../types'
import { arrivalChartModel, formatMinutes } from '../chart-model'
import type { ArrivalChartModel, ArrivalTone } from '../chart-model'
import './summary.css'

export interface ArrivalChartProps {
  // The last 7 working days up to today, oldest first, as classified by the API.
  days?: readonly AttendanceDay[]
  today: LocalDate
  cutoff: AttendanceRules['cutoff']
  loading?: boolean
  error?: { message: string }
  onRetry?: () => void
}

// 06: on time in slate, late in crimson; today's bar is hatched in its own status colour.
// Days without a record get no bar.
const barTone: Record<ArrivalTone, string> = {
  normal: 'bg-chart-normal',
  late: 'bg-chart-arrival-late',
  today: 'bg-chart-today bg-today-stripes',
  empty: '',
}
const todayLate = 'bg-chart-arrival-late bg-today-stripes'

// Mean check-in time (WIB) of the recorded days in the window, for the 06 headline figure.
function meanArrival(days: readonly AttendanceDay[]): string | null {
  const minutes = days.flatMap(day => (day.kind === 'RECORDED' ? [wibParts(day.record.checkedInAt).seconds / 60] : []))
  return minutes.length ? formatMinutes(minutes.reduce((sum, value) => sum + value, 0) / minutes.length) : null
}
const SKELETON_HEIGHTS = [46, 62, 54, 72, 40, 58, 34]
const withHeight = (height: number): CSSProperties => ({ ['--h' as string]: `${height}%` })

function Message({ icon: Icon, title, description, alert, children }: {
  icon: LucideIcon; title: string; description?: string; alert?: boolean; children?: ReactNode
}) {
  return <div className="arrival-state">
    <span className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-hover text-secondary">
      <Icon size={24} aria-hidden="true" />
    </span>
    <div role={alert ? 'alert' : undefined} className="mt-4">
      <p className="font-semibold text-primary">{title}</p>
      {description && <p className="mx-auto mt-1 max-w-xs text-balance text-small text-secondary">{description}</p>}
    </div>
    {children}
  </div>
}

function PlotSkeleton() {
  return <div aria-hidden="true" className="arrival-plot" style={{ gridTemplateColumns: `repeat(${SKELETON_HEIGHTS.length}, minmax(0, 1fr))` }}>
    {[0, 50, 100].map(bottom => <div key={bottom} className="arrival-gridline" style={{ bottom: `${bottom}%` }} />)}
    {SKELETON_HEIGHTS.map((height, index) => <span key={index} className="arrival-column" style={withHeight(height)}>
      <span className="arrival-bar bg-surface-hover" />
      <span className="arrival-day"><span className="arrival-day-skeleton" /></span>
    </span>)}
  </div>
}

// Hover (mouse/pen), focus and tap show one dark pill; leaving, blur, Escape or a tap outside
// hide it. Nothing is shown by default.
function Plot({ model, late }: { model: ArrivalChartModel; late: ReadonlySet<LocalDate> }) {
  const [hovered, setHovered] = useState<LocalDate | null>(null)
  const [selected, setSelected] = useState<LocalDate | null>(null)
  const plot = useRef<HTMLDivElement>(null)
  // Touch browsers may not move focus on tap, so a tap elsewhere closes a tapped pill.
  useEffect(() => {
    if (!selected) return
    const away = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || !plot.current?.contains(event.target)) setSelected(null)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [selected])
  const active = hovered ?? selected
  return <div ref={plot} role="group" aria-label="Jam masuk harian dalam WIB" className="arrival-plot"
    style={{ gridTemplateColumns: `repeat(${model.columns.length}, minmax(0, 1fr))` }}
    onPointerLeave={() => setHovered(null)}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setSelected(null) }}
    onKeyDown={event => { if (event.key === 'Escape') { setHovered(null); setSelected(null) } }}>
    {model.scale.ticks.map(tick => <div key={tick.minutes} aria-hidden="true" className="arrival-gridline"
      data-reference={tick.reference || undefined} style={{ bottom: `${tick.position}%` }}>
      <span>{tick.label}</span>
    </div>)}
    {model.columns.map(column => <button key={column.date} type="button" className="arrival-column" aria-label={column.name}
      data-active={active === column.date || undefined} data-today={column.isToday || undefined}
      data-empty={column.height === null || undefined} data-align={column.align} style={withHeight(column.height ?? 0)}
      onPointerEnter={event => { if (event.pointerType !== 'touch') setHovered(column.date) }}
      onFocus={() => setSelected(column.date)} onClick={() => setSelected(column.date)}>
      {column.height === null
        ? <span aria-hidden="true" className="arrival-empty" />
        : <span aria-hidden="true" className={`arrival-bar ${column.tone === 'today' && late.has(column.date) ? todayLate : barTone[column.tone]}`} />}
      <span aria-hidden="true" className="arrival-pill">{column.pill}</span>
      <span aria-hidden="true" className="arrival-day">{column.weekday}<span>{column.dayNumber}</span></span>
    </button>)}
  </div>
}

// ArrivalChart (04D .arrival): check-in time of the last 7 working days in WIB, a dashed
// 08.00 reference line, and a visually hidden table with the same data.
export function ArrivalChart({ days, today, cutoff, loading, error, onRetry }: ArrivalChartProps) {
  const id = useId()
  const model = useMemo(() => (days && days.length > 0 ? arrivalChartModel(days, today, cutoff) : null), [days, today, cutoff])
  const view = error ? 'error' : model ? (model.recorded > 0 ? 'ready' : 'empty') : loading ? 'loading' : 'empty'
  const late = useMemo(() => new Set((days ?? []).flatMap(day => (day.kind === 'RECORDED' && day.record.status === 'TERLAMBAT' ? [day.date] : []))), [days])
  const mean = useMemo(() => (days ? meanArrival(days) : null), [days])
  const titleId = `${id}-title`
  const rangeId = `${id}-range`
  return <article className="arrival-chart rounded-card bg-surface p-card shadow-card" aria-labelledby={titleId}
    aria-describedby={model ? rangeId : undefined} aria-busy={view === 'loading' || undefined}>
    <h3 id={titleId} className="arrival-chart__title">Jam masuk 7 hari terakhir</h3>
    {model
      ? <p id={rangeId} className="arrival-chart__dates">{model.subtitle}</p>
      : view === 'loading' && <div aria-hidden="true" className="mt-1 w-36 py-0.5"><Skeleton variant="line" /></div>}
    {view === 'ready' && mean && <p className="arrival-mean"><b>{mean}</b><span>Rata-rata jam masuk</span></p>}

    {view === 'loading' && <><p role="status" className="sr-only">Memuat jam masuk…</p><PlotSkeleton /></>}
    {view === 'error' && <Message icon={CircleAlert} alert title="Jam masuk belum dapat dimuat." description={error?.message}>
      {onRetry && <div className="mt-5"><Button variant="secondary" icon={RefreshCw} onClick={onRetry}>Coba lagi</Button></div>}
    </Message>}
    {view === 'empty' && <Message icon={Clock3} title="Belum ada jam masuk"
      description={model ? `Belum ada absensi tercatat dalam ${model.columns.length} hari kerja terakhir.` : 'Data jam masuk belum tersedia.'} />}
    {view === 'ready' && model && <>
      <Plot model={model} late={late} />
      <div className="arrival-key" aria-hidden="true"><span data-key="good">Tepat waktu</span><span data-key="late">Terlambat</span></div>
    </>}

    {model && view !== 'error' && <div className="sr-only">
      <table>
        <caption>{model.caption}</caption>
        <thead><tr><th scope="col">Tanggal</th><th scope="col">Jam masuk</th><th scope="col">Status</th></tr></thead>
        <tbody>{model.rows.map(row => <tr key={row.date}>
          <th scope="row">{row.dateLabel}</th><td>{row.time}</td><td>{row.status}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </article>
}
