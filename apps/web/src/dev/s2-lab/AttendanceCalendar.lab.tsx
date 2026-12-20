import { useEffect, useState } from 'react'
import type { AttendanceDay, AttendanceStatus, LocalDate, Month } from '../../types'
import { AttendanceCalendar } from '../../features/attendance/components/AttendanceCalendar'
import { attendanceRules } from '../../lib/attendance/rules'
import { atWib, isWorkday } from '../../lib/date-time/wib'
import { calendars, ELIGIBLE_FROM, monthDates, record, TODAY } from './fixtures'

// DEV-only lab: AttendanceCalendar in every state at the dashboard column width (559 px at a
// 1440 px viewport) and the phone width (358 px at 390 px). ?state=<name> shows one state,
// ?w=559|358 one width. Synthetic data only; statuses come from rules.ts like the API.

// A longer synthetic period (from 12 Oct 2026) for month navigation: past months with late
// Mondays and a few days without a record, December identical to fixtures.calendars.onTime.
const LAB_FROM: LocalDate = '2026-10-12'
const LAB_NOW = atWib(TODAY, '07:30:00')
const december: Record<LocalDate, string | null> = {
  '2026-12-07': '07:00:00', '2026-12-08': '08:10:00', '2026-12-09': '07:00:00', '2026-12-10': null,
  '2026-12-11': '07:05:00', '2026-12-14': '07:38:00', '2026-12-15': '07:49:00', '2026-12-16': '08:03:44',
  '2026-12-17': '07:28:01',
}
const missing = new Set(['2026-10-14', '2026-11-11', '2026-11-24', '2026-12-01'])
function labTime(date: LocalDate): string | null {
  if (date in december) return december[date] ?? null
  if (missing.has(date)) return null
  const day = Number(date.slice(8))
  if (new Date(`${date}T00:00:00Z`).getUTCDay() === 1) return `08:${String(3 + (day % 5) * 4).padStart(2, '0')}:20`
  return `07:${String(20 + (day * 7) % 36).padStart(2, '0')}:05`
}
function labMonth(month: Month): AttendanceDay[] {
  return monthDates(month).map(date => {
    const time = date < TODAY && isWorkday(date) ? labTime(date) : null
    return attendanceRules.classifyDay({ date, serverNow: LAB_NOW, eligible: date >= LAB_FROM, record: time ? record(date, time) : null })
  })
}
const period = { '2026-10': labMonth('2026-10'), '2026-11': labMonth('2026-11'), '2026-12': labMonth('2026-12') } as Record<Month, AttendanceDay[]>

type Scenario = {
  label: string; month: Month; days?: readonly AttendanceDay[]; loading?: boolean; error?: { message: string }
  filter?: AttendanceStatus; canPrev: boolean; canNext: boolean; periodStart?: LocalDate; height?: number; interactive?: boolean
}
const december5 = { month: '2026-12', canPrev: false, canNext: false, periodStart: ELIGIBLE_FROM } as const
const offline = { message: 'Tidak dapat terhubung ke server. Periksa koneksi, lalu coba lagi.' }
const scenarios: Record<string, Scenario> = {
  'dec-on-time': { label: 'Desember · 07.30, hari ini Belum absen', ...december5, days: calendars.onTime },
  'dec-submitted': { label: 'Desember · sudah absen tepat waktu', ...december5, days: calendars.submittedOnTime },
  'dec-late': { label: 'Desember · sudah absen terlambat', ...december5, days: calendars.submittedLate },
  'dec-closed': { label: 'Desember · 17.30 tanpa record (Absensi ditutup)', ...december5, days: calendars.closed },
  'dec-filter-late': { label: 'Filter Terlambat aktif', ...december5, days: calendars.onTime, filter: 'TERLAMBAT' },
  'dec-filter-closed': { label: 'Filter Tidak ada catatan, hari ini ditutup', ...december5, days: calendars.closed, filter: 'TANPA_CATATAN' },
  'dec-filter-empty': { label: 'Filter Belum absen tanpa hasil (filtered-empty)', ...december5, days: calendars.submittedOnTime, filter: 'BELUM_ABSEN' },
  'dec-stretched': { label: 'Desember · tinggi kolom sama dengan ClockCard', ...december5, days: calendars.onTime, height: 560 },
  'nov-out-of-period': { label: 'November · sebelum periode data (fixtures.calendars.november)', month: '2026-11', days: calendars.november, canPrev: false, canNext: true, periodStart: ELIGIBLE_FROM },
  'nov-history': { label: 'November · bulan penuh (periode dari 12 Okt)', month: '2026-11', days: period['2026-11'], canPrev: true, canNext: true, periodStart: LAB_FROM },
  'oct-partial': { label: 'Oktober · periode mulai 12 Okt', month: '2026-10', days: period['2026-10'], canPrev: false, canNext: true, periodStart: LAB_FROM },
  loading: { label: 'Loading (skeleton)', ...december5, loading: true },
  stale: { label: 'Bulan baru, data lama belum diganti (harus skeleton)', month: '2026-11', days: calendars.onTime, loading: true, canPrev: true, canNext: true },
  error: { label: 'Error + Coba lagi', ...december5, error: offline },
  'refresh-error': { label: 'Refresh gagal, data tetap tampil', ...december5, days: calendars.onTime, error: offline },
  empty: { label: 'Empty (tanpa hari)', ...december5, days: [] },
  interactive: { label: 'Interaktif · navigasi Okt–Des dengan latensi 600 ms', month: '2026-12', canPrev: true, canNext: false, periodStart: LAB_FROM, interactive: true },
}
const LATENCY_MS = 600

function Demo({ scenario, width }: { scenario: Scenario; width: number }) {
  const [filter, setFilter] = useState<AttendanceStatus | undefined>(scenario.filter)
  const [month, setMonth] = useState<Month>(scenario.month)
  const [loaded, setLoaded] = useState<Partial<Record<Month, true>>>({ [scenario.month]: true })
  const [log, setLog] = useState('—')
  const [failNext, setFailNext] = useState(false)
  const [failed, setFailed] = useState<Month | null>(null)
  // Interactive: every month loads once after LATENCY_MS (optionally failing), then stays cached.
  useEffect(() => {
    if (!scenario.interactive || loaded[month] || failed === month) return
    const timer = window.setTimeout(() => {
      if (failNext) { setFailed(month); setFailNext(false) } else setLoaded(current => ({ ...current, [month]: true }))
    }, LATENCY_MS)
    return () => window.clearTimeout(timer)
  }, [scenario.interactive, month, loaded, failNext, failed])
  const live = scenario.interactive
  const props = live
    ? { month, days: loaded[month] ? period[month] : undefined, loading: !loaded[month] && failed !== month,
        error: failed === month ? offline : undefined, canPrev: month > '2026-10', canNext: month < '2026-12' }
    : { month: scenario.month, days: scenario.days, loading: scenario.loading, error: scenario.error, canPrev: scenario.canPrev, canNext: scenario.canNext }
  return <div className="flex flex-col gap-2" style={{ width }}>
    <div className="grid" style={scenario.height ? { height: scenario.height } : undefined}>
      <AttendanceCalendar {...props} today={TODAY} filter={filter} periodStart={scenario.periodStart}
        onFilter={status => { setFilter(status); setLog(`onFilter(${status ?? 'undefined'})`) }}
        onMonth={next => {
          setLog(`onMonth(${next})`)
          if (!live) return
          setFailed(null)
          // "Gagalkan" forces a fresh (failing) request even for a month that is cached.
          if (failNext) setLoaded(current => ({ ...current, [next]: undefined }))
          setMonth(next)
        }}
        onRetry={() => { setLog('onRetry()'); if (live) setFailed(null) }}
        onReceipt={id => setLog(`onReceipt(${id})`)} />
    </div>
    <p className="text-caption text-secondary" data-lab-log>Callback terakhir: <span>{log}</span></p>
    {live && <label className="flex items-center gap-2 text-caption text-secondary">
      <input type="checkbox" checked={failNext} onChange={event => setFailNext(event.target.checked)} /> Gagalkan muatan bulan berikutnya
    </label>}
  </div>
}

export default function AttendanceCalendarLab() {
  const params = new URLSearchParams(window.location.search)
  const only = params.get('state')
  const width = Number(params.get('w'))
  const widths = width === 559 || width === 358 ? [width] : [559, 358]
  const entries = Object.entries(scenarios).filter(([name]) => !only || name === only)
  return <main id="main" tabIndex={-1} className="px-page-x py-page-y">
    <h1 className="text-title">AttendanceCalendar</h1>
    <p className="mt-2 text-secondary">Fixture sintetis. Lebar 559 px (kolom dashboard di 1440 px) dan 358 px (390 px).</p>
    <div className="mt-section flex flex-col gap-section">
      {entries.map(([name, scenario]) => <section key={name} data-state={name} aria-label={scenario.label}>
        <p className="mb-heading text-small font-semibold text-secondary">{name} · {scenario.label}</p>
        <div className="flex flex-wrap items-start gap-cards">
          {widths.map(frame => <Demo key={frame} scenario={scenario} width={frame} />)}
        </div>
      </section>)}
    </div>
  </main>
}
