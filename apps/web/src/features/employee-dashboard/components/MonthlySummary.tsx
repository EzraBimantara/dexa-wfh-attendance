import type { LucideIcon } from 'lucide-react'
import { CalendarCheck2, CircleAlert, CircleCheck, ClockAlert, RefreshCw, Target } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { StatCard } from '../../../components/ui/StatCard'
import type { MonthlyBreakdown } from '../../../lib/attendance/metrics'
import { attendanceRules } from '../../../lib/attendance/rules'
import { formatMonth, formatPercent } from '../../../lib/date-time/format'
import type { Month } from '../../../types'
import { formatScheduleTime } from '../chart-model'
import './summary.css'

export interface MonthlySummaryProps {
  month: Month
  breakdown?: MonthlyBreakdown
  loading?: boolean
  error?: { message: string }
  onRetry?: () => void
}

interface Card {
  label: string; icon: LucideIcon; value: string | number | null; unit?: string; note?: string; punctuality?: boolean
}

// The four cards of the selected calendar month (DECISIONS 14). Every number comes from
// metrics.monthlyBreakdown over the classified calendar; nothing is counted here.
function cardsFor(breakdown: MonthlyBreakdown | undefined): Card[] {
  const cutoff = formatScheduleTime(attendanceRules.cutoff)
  const pct = breakdown?.punctualityPct ?? null
  return [
    { label: 'Total kehadiran', icon: CalendarCheck2, value: breakdown?.checkedIn ?? null, unit: 'hari',
      note: breakdown ? `Dari ${breakdown.eligible} hari kerja` : undefined },
    { label: 'Tepat waktu', icon: CircleCheck, value: breakdown?.onTime ?? null, unit: 'hari', note: `Hingga ${cutoff} WIB` },
    { label: 'Terlambat', icon: ClockAlert, value: breakdown?.late ?? null, unit: 'hari', note: `Setelah ${cutoff} WIB` },
    { label: 'Ketepatan waktu', icon: Target, value: pct === null ? null : formatPercent(pct), punctuality: true,
      note: breakdown ? (pct === null ? 'Belum ada kehadiran' : `Dari ${breakdown.checkedIn} hari hadir`) : undefined },
  ]
}

// MonthlySummary (04D #stats): 2 × 2 StatCards when they fit, one column on very narrow
// screens. The page renders the "Ringkasan bulanan" heading and the month label.
export function MonthlySummary({ month, breakdown, loading, error, onRetry }: MonthlySummaryProps) {
  if (error) {
    return <div className="monthly-summary">
      <div className="monthly-summary__state rounded-card bg-surface p-card text-center shadow-card">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-hover text-secondary">
          <CircleAlert size={24} aria-hidden="true" />
        </span>
        <div role="alert" className="mt-4">
          <p className="font-semibold text-primary">Ringkasan bulanan belum dapat dimuat.</p>
          <p className="mx-auto mt-1 max-w-sm text-balance text-small text-secondary">{error.message}</p>
        </div>
        {onRetry && <div className="mt-5"><Button variant="secondary" icon={RefreshCw} onClick={onRetry}>Coba lagi</Button></div>}
      </div>
    </div>
  }
  const pending = !!loading && !breakdown
  return <div className="monthly-summary" aria-busy={pending || undefined}>
    <ul role="list" aria-label={`Statistik kehadiran ${formatMonth(month)}`} className="monthly-summary__grid">
      {cardsFor(breakdown).map(card => <li key={card.label}>
        <StatCard label={card.label} icon={card.icon} value={card.value} unit={card.unit} note={card.note}
          variant={card.punctuality ? 'punctuality' : 'default'} loading={pending} />
      </li>)}
    </ul>
  </div>
}
