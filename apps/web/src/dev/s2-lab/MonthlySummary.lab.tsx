// DEV-only lab: ArrivalChart + MonthlySummary side by side as on the dashboard (1440 px: two
// ~559 px columns; 390 px: stacked in 358 px). ?state=<key> shows one scenario. All statuses
// come from rules.ts and all numbers from metrics.ts; nothing is hand-classified here.
import { useState } from 'react'
import { ArrivalChart } from '../../features/employee-dashboard/components/ArrivalChart'
import { MonthlySummary } from '../../features/employee-dashboard/components/MonthlySummary'
import { attendanceMetrics } from '../../lib/attendance/metrics'
import type { MonthlyBreakdown } from '../../lib/attendance/metrics'
import { attendanceRules } from '../../lib/attendance/rules'
import { formatMonth } from '../../lib/date-time/format'
import { atWib, isWorkday } from '../../lib/date-time/wib'
import type { AttendanceDay, Instant, LocalDate, Month } from '../../types'
import * as fixtures from './fixtures'

const { TODAY } = fixtures
const DECEMBER: Month = '2026-12'
const DEC_WINDOW: LocalDate[] = ['2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', TODAY]
const JAN_TODAY: LocalDate = '2027-01-04'
const JAN_WINDOW: LocalDate[] = ['2026-12-25', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', JAN_TODAY]
const at = (time: string) => atWib(TODAY, time)

// Classifies dates with chosen check-in times (missing = no record) at a server time.
function windowOf(dates: readonly LocalDate[], serverNow: Instant, times: Record<LocalDate, string>): AttendanceDay[] {
  return dates.map(date => {
    const time = times[date]
    return attendanceRules.classifyDay({ date, serverNow, eligible: date >= fixtures.ELIGIBLE_FROM, record: time ? fixtures.record(date, time) : null })
  })
}
const breakdownOf = (days: readonly AttendanceDay[]): MonthlyBreakdown => attendanceMetrics.monthlyBreakdown('EMP-001', DECEMBER, days)

const decemberDates = fixtures.monthDates(DECEMBER)
const zeroMonth = windowOf(decemberDates, at('07:30:00'), {})
const perfectMonth = windowOf(decemberDates, at('07:45:00'), Object.fromEntries(decemberDates
  .filter(date => date >= fixtures.ELIGIBLE_FROM && date <= TODAY && isWorkday(date)).map(date => [date, '07:15:00'])))

interface Scenario {
  key: string; note: string; month: Month
  chart: { days?: readonly AttendanceDay[]; today: LocalDate; loading?: boolean; error?: { message: string } }
  summary: { breakdown?: MonthlyBreakdown; loading?: boolean; error?: { message: string } }
}

const failure = { message: 'Tidak dapat terhubung. Periksa koneksi Anda, lalu coba lagi.' }
const scenarios: Scenario[] = [
  { key: 'default', note: 'sevenWorkdays(): today recorded 07.30 · summary submittedOnTime', month: DECEMBER,
    chart: { days: fixtures.sevenWorkdays(), today: TODAY }, summary: { breakdown: breakdownOf(fixtures.calendars.submittedOnTime) } },
  { key: 'today-pending', note: 'today without a record at 07.30 (Belum absen) · summary onTime', month: DECEMBER,
    chart: { days: fixtures.classify(DEC_WINDOW, at('07:30:00')), today: TODAY }, summary: { breakdown: breakdownOf(fixtures.calendars.onTime) } },
  { key: 'today-late', note: 'today recorded late 08.12 · summary submittedLate', month: DECEMBER,
    chart: { days: fixtures.sevenWorkdays(at('08:20:00'), fixtures.todayLate), today: TODAY },
    summary: { breakdown: breakdownOf(fixtures.calendars.submittedLate) } },
  { key: 'today-closed', note: 'after 17.00 without a record (Absensi ditutup) · summary closed', month: DECEMBER,
    chart: { days: fixtures.classify(DEC_WINDOW, at('17:30:00')), today: TODAY }, summary: { breakdown: breakdownOf(fixtures.calendars.closed) } },
  { key: 'cross-month', note: 'window 25 Des – 4 Jan with records, today recorded · summary 100%', month: DECEMBER,
    chart: { days: windowOf(JAN_WINDOW, atWib(JAN_TODAY, '07:40:00'), { '2026-12-28': '07:12:00', '2026-12-29': '07:55:30',
      '2026-12-30': '08:21:00', '2026-12-31': '07:41:00', [JAN_TODAY]: '07:35:20' }), today: JAN_TODAY },
    summary: { breakdown: breakdownOf(perfectMonth) } },
  { key: 'cross-month-empty', note: 'fixtures.crossMonthWorkdays (no record) · zero-attendance month', month: DECEMBER,
    chart: { days: fixtures.crossMonthWorkdays, today: JAN_TODAY }, summary: { breakdown: breakdownOf(zeroMonth) } },
  { key: 'all-empty', note: 'Dec window without any record · zero-attendance month (punctuality null)', month: DECEMBER,
    chart: { days: windowOf(DEC_WINDOW, at('07:30:00'), {}), today: TODAY }, summary: { breakdown: breakdownOf(zeroMonth) } },
  { key: 'outlier', note: 'today recorded 16.40 (late outlier), one 07.05 day · axis widens', month: DECEMBER,
    chart: { days: windowOf(DEC_WINDOW, at('16:45:00'), { '2026-12-11': '07:05:00', '2026-12-14': '07:38:00', '2026-12-15': '07:49:00',
      '2026-12-16': '08:03:44', '2026-12-17': '07:28:01', [TODAY]: '16:40:00' }), today: TODAY },
    summary: { breakdown: breakdownOf(fixtures.calendars.submittedOnTime) } },
  { key: 'loading', note: 'first load', month: DECEMBER, chart: { today: TODAY, loading: true }, summary: { loading: true } },
  { key: 'error', note: 'failed load with retry', month: DECEMBER, chart: { today: TODAY, error: failure }, summary: { error: failure } },
]

export default function MonthlySummaryLab() {
  const [retries, setRetries] = useState(0)
  const key = new URLSearchParams(window.location.search).get('state')
  const shown = key ? scenarios.filter(scenario => scenario.key === key) : scenarios
  const retry = () => setRetries(count => count + 1)
  return <main id="main" className="mx-auto w-full max-w-[1222px] px-page-x py-page-y tabular-nums">
    <h1 className="text-title tracking-tight">Ringkasan bulanan · lab</h1>
    <p className="mt-2 text-small text-secondary">
      Fixture sintetis. Scenario: {scenarios.map(scenario => <a key={scenario.key} className="mr-3" href={`?lab=MonthlySummary&state=${scenario.key}`}>{scenario.key}</a>)}
      {retries > 0 && <span role="status"> · Coba lagi ditekan {retries}×</span>}
    </p>
    {shown.map(scenario => <section key={scenario.key} data-state={scenario.key} aria-labelledby={`lab-${scenario.key}`} className="mt-section">
      <p className="mb-2 text-caption text-muted">state={scenario.key} · {scenario.note}</p>
      <div className="mb-heading flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={`lab-${scenario.key}`} className="text-section tracking-tight">Ringkasan bulanan</h2>
        <span className="text-small text-secondary">{formatMonth(scenario.month)}</span>
      </div>
      <div className="grid gap-cards md:grid-cols-2">
        <ArrivalChart {...scenario.chart} cutoff={attendanceRules.cutoff} onRetry={retry} />
        <MonthlySummary month={scenario.month} {...scenario.summary} onRetry={retry} />
      </div>
    </section>)}
  </main>
}
