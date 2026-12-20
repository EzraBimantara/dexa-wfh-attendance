import { RefreshCw } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { formatLocalDate } from '../../../lib/date-time/format'
import type { LocalDate, TrendPoint } from '../../../types'

const GRID = [0, 1, 2, 3, 4] as const

// "Tren kehadiran" (04D .charts): grouped HTML bars per working day, Hadir green and Terlambat
// sienna (chart tokens), oldest day on the left. Each day is a focusable image whose label is
// the text alternative; hover, focus or tap shows the tooltip. Points come from the server
// summary (up to seven working days inside the data range); nothing is invented for missing days.
export function AttendanceTrend({ points, scopeLabel, selected, error, onRetry }: {
  points: readonly TrendPoint[] | undefined; scopeLabel: string; selected?: LocalDate
  error?: { message: string }; onRetry: () => void
}) {
  const peak = Math.max(0, ...(points ?? []).flatMap(point => [point.onTime, point.late]))
  const max = Math.max(4, Math.ceil(peak / 4) * 4)
  return <section className="monitoring-panel monitoring-trend" aria-labelledby="monitoring-trend-title" aria-busy={!points && !error ? true : undefined}>
    <div className="monitoring-trend__head">
      <h2 id="monitoring-trend-title">Tren kehadiran</h2>
      <ul className="monitoring-legend" aria-label="Keterangan grafik">
        <li><span aria-hidden="true" className="bg-chart-present" />Hadir</li>
        <li><span aria-hidden="true" className="bg-chart-late" />Terlambat</li>
      </ul>
    </div>
    <p className="monitoring-trend__scope">7 hari kerja terakhir · {scopeLabel}</p>
    {error && !points ? <div className="monitoring-trend__state" role="alert">
      <p>{error.message}</p>
      <Button variant="secondary" size="sm" icon={RefreshCw} onClick={onRetry}>Coba lagi</Button>
    </div> : !points ? <div className="monitoring-plot monitoring-plot--loading" aria-hidden="true" />
      : points.length === 0 ? <p className="monitoring-trend__state">Belum ada hari kerja dalam rentang data.</p>
        : <div className="monitoring-plot">
          {GRID.map(step => <div key={step} aria-hidden="true" className="monitoring-plot__line" style={{ bottom: `${step * 25}%` }}>
            <span>{(step * max) / 4}</span>
          </div>)}
          {points.map(point => <div key={point.date} className="monitoring-plot__day" tabIndex={0} role="img"
            aria-label={`${formatLocalDate(point.date, 'long')}: Hadir ${point.onTime}, Terlambat ${point.late}`}
            onClick={event => event.currentTarget.focus()}>
            <i className="bg-chart-present" style={{ height: `${(100 * point.onTime) / max}%` }}><b>{point.onTime}</b></i>
            <i className="bg-chart-late" style={{ height: `${(100 * point.late) / max}%` }}><b>{point.late}</b></i>
            <small className={point.date === selected ? 'is-selected' : undefined}>{formatLocalDate(point.date, 'short')}</small>
            <span className="monitoring-plot__tip">
              {formatLocalDate(point.date, 'medium')}
              <span><u className="bg-chart-present" />Hadir · {point.onTime}</span>
              <span><u className="bg-chart-late" />Terlambat · {point.late}</span>
            </span>
          </div>)}
        </div>}
  </section>
}
