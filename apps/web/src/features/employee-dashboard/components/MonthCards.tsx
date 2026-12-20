import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { LucideIcon } from 'lucide-react'
import { ArrowRight, CalendarX2, CircleAlert, CircleCheck, Clock3, ClockAlert, Eye, Hourglass, MapPin, RefreshCw } from 'lucide-react'
import { Badge } from '../../../components/ui/Badge'
import type { BadgeIntent } from '../../../components/ui/Badge'
import { Button } from '../../../components/ui/Button'
import { DataTable } from '../../../components/ui/DataTable'
import type { DataTableColumn } from '../../../components/ui/DataTable'
import { Skeleton } from '../../../components/ui/Skeleton'
import { historyStatusLabel, totalLateMinutes } from '../../../lib/attendance/history'
import type { MonthlyBreakdown } from '../../../lib/attendance/metrics'
import { formatLocalDate, formatPercent, formatWibTime } from '../../../lib/date-time/format'
import type { AttendanceDay } from '../../../types'
import './summary.css'

// The two month cards and the recent records of mockup 06. Every count comes from
// metrics.monthlyBreakdown or from the classified calendar days; nothing is reclassified here.

interface MonthCardProps {
  days?: readonly AttendanceDay[]
  breakdown?: MonthlyBreakdown
  period: string            // "bulan ini" or "Desember 2026"
  loading?: boolean
  error?: { message: string }
  onRetry?: () => void
}

function CardFrame({ label, aria, busy, children }: { label: string; aria: string; busy?: boolean; children: ReactNode }) {
  return <article className="month-card rounded-card bg-surface p-card shadow-card" aria-label={aria} aria-busy={busy || undefined}>
    <h3 className="month-card__label">{label}</h3>
    {children}
  </article>
}

function CardIssue({ error, onRetry }: Pick<MonthCardProps, 'error' | 'onRetry'>) {
  return <div className="month-card__issue">
    <p role="alert"><CircleAlert size={18} aria-hidden="true" />{error?.message ?? 'Data belum dapat dimuat.'}</p>
    {onRetry && <Button variant="secondary" size="sm" icon={RefreshCw} onClick={onRetry}>Coba lagi</Button>}
  </div>
}

function CardSkeleton() {
  return <div aria-hidden="true" className="month-card__skeleton"><Skeleton variant="line" count={2} /><Skeleton variant="line" count={3} /></div>
}

// "Tepat waktu": Hadir ÷ sudah absen (metrics). The bar shows exactly that composition; days
// without a record stay outside it and are only counted in the legend (hollow marker).
export function PunctualityCard({ breakdown, period, loading, error, onRetry }: MonthCardProps) {
  const aria = `Ringkasan ketepatan waktu ${period}`
  if (error) return <CardFrame label="Tepat waktu" aria={aria}><CardIssue error={error} onRetry={onRetry} /></CardFrame>
  if (!breakdown) return <CardFrame label="Tepat waktu" aria={aria} busy={loading}><CardSkeleton /></CardFrame>
  const { onTime, late, checkedIn, eligible, punctualityPct } = breakdown
  const missing = breakdown.noRecord + breakdown.closedWithoutRecord
  const parts = [
    { key: 'good', label: 'Tepat waktu', count: onTime },
    { key: 'late', label: 'Terlambat', count: late },
  ]
  return <CardFrame label="Tepat waktu" aria={aria}>
    <p className="month-card__value">{formatPercent(punctualityPct)}</p>
    <p className="month-card__note">{checkedIn ? `${onTime} dari ${checkedIn} hari hadir` : 'Belum ada kehadiran'}</p>
    <div className="month-card__foot">
      <div className="month-split" role="img" aria-label={`${onTime} tepat waktu, ${late} terlambat dari ${checkedIn} hari hadir`}>
        {checkedIn ? parts.filter(part => part.count > 0).map(part => <i key={part.key} data-part={part.key} style={{ flexGrow: part.count }} />)
          : <i data-part="none" style={{ flexGrow: 1 }} />}
      </div>
      <ul className="month-split-key">
        {parts.map(part => <li key={part.key}><u data-part={part.key} aria-hidden="true" /><span>{part.label}</span><b>{part.count}</b></li>)}
        <li><u data-part="missing" aria-hidden="true" /><span>Tanpa catatan</span><b>{missing}</b></li>
      </ul>
      <p className="month-card__meta">{checkedIn} dari {eligible} hari kerja tercatat</p>
    </div>
  </CardFrame>
}

// "Total terlambat": the recorded late minutes of the month (rules.ts value, never recomputed)
// and up to four of the latest late check-ins.
export function LateCard({ days, period, loading, error, onRetry }: MonthCardProps) {
  const aria = `Total keterlambatan ${period}`
  if (error) return <CardFrame label="Total terlambat" aria={aria}><CardIssue error={error} onRetry={onRetry} /></CardFrame>
  if (!days) return <CardFrame label="Total terlambat" aria={aria} busy={loading}><CardSkeleton /></CardFrame>
  const lates = days.filter((day): day is AttendanceDay & { kind: 'RECORDED' } => day.kind === 'RECORDED' && day.record.status === 'TERLAMBAT')
  const total = totalLateMinutes(lates)
  const longest = Math.max(1, ...lates.map(day => day.record.lateMinutes))
  const shown = lates.slice(-4)
  return <CardFrame label="Total terlambat" aria={aria}>
    <p className="month-card__value">{total} <span>menit</span></p>
    <p className="month-card__note">{lates.length} kali {period}</p>
    <div className="month-card__foot">
      {lates.length
        ? <ul className="late-list">
          {shown.map(day => <li key={day.date}>
            <span className="late-list__day">{formatLocalDate(day.date, 'short')}</span>
            <span className="late-list__track" aria-hidden="true"><i style={{ width: `${Math.max(8, Math.round(100 * day.record.lateMinutes / longest))}%` }} /></span>
            <b>{day.record.lateMinutes} mnt</b>
          </li>)}
          {lates.length > 4 && <li className="late-list__more">+{lates.length - 4} lainnya di riwayat</li>}
        </ul>
        : <p className="late-list__empty">Belum ada keterlambatan {period}. Pertahankan!</p>}
    </div>
  </CardFrame>
}

function statusBadge(day: AttendanceDay) {
  const [intent, icon]: [BadgeIntent, LucideIcon] = day.kind === 'RECORDED'
    ? day.record.status === 'HADIR' ? ['hadir', CircleCheck] : ['terlambat', ClockAlert]
    : day.kind === 'UNRECORDED' && day.status === 'BELUM_ABSEN' ? ['belum', Hourglass] : ['tanpa-catatan', CalendarX2]
  return <Badge label={historyStatusLabel(day)} intent={intent} icon={icon} />
}

// "Riwayat absensi terbaru": the five latest records of the calendar month, newest first.
// Detail opens the employee's own receipt (metadata only, never the proof photo).
export function RecentRecords({ days, loading, error, onRetry, onReceipt }: Pick<MonthCardProps, 'days' | 'loading' | 'error' | 'onRetry'> & {
  onReceipt: (id: string) => void
}) {
  const rows = days?.filter(day => day.kind === 'RECORDED').sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5)
  const columns: DataTableColumn<AttendanceDay>[] = [
    { key: 'date', header: 'Tanggal', cell: day => formatLocalDate(day.date, 'long') },
    { key: 'time', header: 'Waktu absen', cell: day => day.kind === 'RECORDED'
      ? <span className="recent-inline"><Clock3 size={15} aria-hidden="true" />{formatWibTime(day.record.checkedInAt, { seconds: false })} WIB</span> : '—' },
    { key: 'place', header: 'Lokasi', className: 'recent-table__place', cell: day => day.kind === 'RECORDED'
      ? <span className="recent-inline"><MapPin size={15} aria-hidden="true" />{day.record.locationLabel ?? 'Lokasi tidak tersedia'}</span> : '—' },
    { key: 'status', header: 'Status', cell: statusBadge },
    { key: 'action', header: 'Aksi', cell: day => day.kind === 'RECORDED'
      ? <button type="button" className="recent-detail" aria-label={`Detail absensi ${formatLocalDate(day.date, 'medium')}`}
        onClick={() => onReceipt(day.record.id)}><Eye size={16} aria-hidden="true" />Detail</button> : null },
  ]
  return <section className="recent-records rounded-card bg-surface shadow-card" aria-labelledby="recent-title">
    <div className="recent-records__head">
      <h2 id="recent-title" className="text-card tracking-tight">Riwayat absensi terbaru</h2>
      <Link className="recent-records__all" to="/employee/history">Lihat semua <ArrowRight size={16} aria-hidden="true" /></Link>
    </div>
    {error
      ? <div className="recent-records__state"><CardIssue error={error} onRetry={onRetry} /></div>
      : rows && rows.length === 0
        ? <p className="recent-records__state text-small text-secondary">Belum ada absensi tercatat pada bulan ini.</p>
        : <div className="recent-records__scroll">
          <DataTable caption="Riwayat absensi terbaru" className="recent-table" columns={columns} rows={rows}
            rowKey={day => day.date} loading={loading} skeletonRows={3} />
        </div>}
  </section>
}
