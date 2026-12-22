import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ApiError } from '../../api/errors'
import { DEMO_LOCATION } from '../../api/demo-options'
import { Skeleton } from '../../components/ui/Skeleton'
import { attendanceMetrics } from '../../lib/attendance/metrics'
import { attendanceRules } from '../../lib/attendance/rules'
import { formatMonth, formatWibTime } from '../../lib/date-time/format'
import { wibParts } from '../../lib/date-time/wib'
import type { AttendanceRecord, AttendanceState, AttendanceStatus, Month } from '../../types'
import { useAuth } from '../auth/auth-context'
import { isMonth, lastWorkdays, monthOf, monthsFor, pickDays, shiftMonth, toInstant } from '../attendance/clock-sync'
import { heroCtaFor, poseFor } from '../attendance/clock-card-model'
import { AttendanceCalendar } from '../attendance/components/AttendanceCalendar'
import { ClockCard } from '../attendance/components/ClockCard'
import {
  useAttendanceCalendar, useAttendanceReceipt, useAttendanceState, useAttendanceSubmit,
  useBoundaryRefresh, useSelfEmployee, useServerClock,
} from '../attendance/queries'
import { ArrivalChart } from './components/ArrivalChart'
import { DashboardHero } from './components/DashboardHero'
import { LateCard, PunctualityCard, RecentRecords } from './components/MonthCards'
import './dashboard.css'

// The explicit simulated location exists only in DEV + mock (statically removed elsewhere).
const SIMULATED_LOCATION = import.meta.env.DEV && import.meta.env.VITE_API_MODE === 'mock' ? DEMO_LOCATION : undefined

// Overlays load on demand: the camera/location dialog, success and receipt are not needed for
// the first paint of the dashboard.
const AttendanceDialog = lazy(() => import('../attendance/components/AttendanceDialog').then(module => ({ default: module.AttendanceDialog })))
const AttendanceSuccess = lazy(() => import('../attendance/components/AttendanceSuccess').then(module => ({ default: module.AttendanceSuccess })))
const AttendanceReceipt = lazy(() => import('../attendance/components/AttendanceReceipt').then(module => ({ default: module.AttendanceReceipt })))
const DekaGuideDialog = lazy(() => import('./components/DekaGuideDialog').then(module => ({ default: module.DekaGuideDialog })))

type OverlayState = null | { kind: 'dialog' } | { kind: 'success'; record: AttendanceRecord } | { kind: 'receipt'; id: string } | { kind: 'guide' }

const hhmm = (time: string) => time.slice(0, 5).replace(':', '.')

function issue(error: unknown): { message: string } | undefined {
  if (!error) return undefined
  if (error instanceof ApiError && error.status === 0) return { message: 'Tidak dapat terhubung. Periksa koneksi Anda, lalu coba lagi.' }
  return { message: error instanceof ApiError ? error.message : 'Data belum dapat dimuat.' }
}

// Display state for "now": rules.ts on the live server time, starting from the server's
// answer. The server still decides at commit; boundaries trigger a refetch to confirm.
function liveState(server: AttendanceState | undefined, nowMs: number | null): AttendanceState | undefined {
  if (!server || nowMs === null) return server
  return attendanceRules.getAttendanceState(toInstant(nowMs), server.state === 'SUDAH_ABSEN' ? server.record : null)
}

function greetingFor(name: string | undefined, nowMs: number | null): string {
  const first = name?.trim().split(/\s+/)[0] ?? ''
  if (nowMs === null) return first ? `Halo, ${first}!` : 'Halo!'
  const hour = Math.floor(wibParts(toInstant(nowMs)).seconds / 3600)
  const part = hour < 4 ? 'malam' : hour < 11 ? 'pagi' : hour < 15 ? 'siang' : hour < 18 ? 'sore' : 'malam'
  return first ? `Selamat ${part}, ${first}!` : `Selamat ${part}!`
}

function introFor(state: AttendanceState | undefined, nowMs: number | null, failed: boolean): string {
  if (!state) return failed ? 'Status absensi belum dapat dimuat.' : 'Menunggu waktu server untuk menampilkan status absensi.'
  switch (state.state) {
    case 'LIBUR': return 'Tidak ada jadwal absensi hari ini.'
    case 'BELUM_DIBUKA': return `Absensi dibuka pukul ${hhmm(attendanceRules.opens)} WIB.`
    case 'TEPAT_WAKTU': return `Absen paling lambat pukul ${hhmm(attendanceRules.cutoff)} WIB agar tercatat tepat waktu.`
    case 'TERLAMBAT': return `Kamu masih bisa absen sebelum pukul ${hhmm(attendanceRules.closes)} WIB.`
    case 'DITUTUP': return 'Jam kerja sudah berakhir. Tidak ada absensi yang tercatat hari ini.'
    case 'SUDAH_ABSEN': {
      const after = nowMs !== null && wibParts(toInstant(nowMs)).time >= attendanceRules.closes
      return `Absensi tercatat pukul ${formatWibTime(state.record.checkedInAt)} WIB. ${after ? 'Selamat beristirahat!' : 'Selamat bekerja!'}`
    }
  }
}

// Stand-in while the server date (and therefore the month) is unknown. Never shows a guessed
// month; when the state failed, the ClockCard carries the retry.
function PendingCard({ label, failed }: { label: string; failed: boolean }) {
  return <section aria-label={label} aria-busy={!failed || undefined} className="dashboard-pending rounded-card bg-surface p-calendar shadow-card">
    {failed
      ? <p className="text-small text-secondary">{label} tersedia setelah status absensi berhasil dimuat.</p>
      : <><Skeleton variant="line" count={2} /><div className="mt-6"><Skeleton variant="card" /></div></>}
  </section>
}

export function EmployeeDashboardPage() {
  const { user, demoAvailable, onSessionEnd, retry: recheckSession } = useAuth()
  const employeeId = user?.role === 'EMPLOYEE' ? user.employeeId : null

  const stateQuery = useAttendanceState()
  const nowMs = useServerClock(stateQuery.data?.serverNow)
  useBoundaryRefresh(nowMs)
  const live = useMemo(() => liveState(stateQuery.data, nowMs), [stateQuery.data, nowMs])
  const today = live?.date
  const self = useSelfEmployee()

  // Calendar month lives in a validated ?month=YYYY-MM; anything else falls back to today.
  const [params, setParams] = useSearchParams()
  const currentMonth = today ? monthOf(today) : null
  const firstMonth = self.data ? monthOf(self.data.eligibleFrom) : null
  const requested = params.get('month')
  // A past month is honoured only once its lower bound (eligibleFrom) is known.
  const month: Month | null = currentMonth && firstMonth && isMonth(requested) && requested <= currentMonth && requested >= firstMonth
    ? requested : currentMonth
  const calendar = useAttendanceCalendar(month)
  // Custom month picker: every month from eligibleFrom to today (newest first, as on Riwayat).
  const months = useMemo(() => {
    const list: Month[] = []
    if (!currentMonth || !firstMonth) return list
    for (let value = currentMonth; list.length < 24 && value >= firstMonth; value = shiftMonth(value, -1)) list.push(value)
    return list
  }, [currentMonth, firstMonth])

  // ArrivalChart: the last 7 working days up to today, possibly spanning two months. These
  // queries share cache entries with the calendar month.
  const chartDates = useMemo(() => (today ? lastWorkdays(today, 7) : []), [today])
  const chartMonths = monthsFor(chartDates)
  const chartFirst = useAttendanceCalendar(chartMonths[0] ?? null)
  const chartSecond = useAttendanceCalendar(chartMonths[1] ?? null)
  const chartDays = useMemo(() => pickDays(chartDates, [chartFirst.data, chartSecond.data]), [chartDates, chartFirst.data, chartSecond.data])
  const chartReady = chartDates.length > 0 && chartDays.every(Boolean)

  const breakdown = useMemo(() => (employeeId && month && calendar.data
    ? attendanceMetrics.monthlyBreakdown(employeeId, month, calendar.data) : undefined), [employeeId, month, calendar.data])

  const [filter, setFilter] = useState<AttendanceStatus | undefined>()
  const [overlay, setOverlay] = useState<OverlayState>(null)
  const submit = useAttendanceSubmit()
  const receipt = useAttendanceReceipt(overlay?.kind === 'receipt' ? overlay.id : null)

  // Logout, account switch, scenario switch or reset: close every overlay of this page.
  useEffect(() => onSessionEnd(() => setOverlay(null)), [onSessionEnd])

  // A domain 401 means the session ended on the server: re-check it (guards then redirect).
  const unauthorized = [stateQuery.error, calendar.error, chartFirst.error, chartSecond.error, self.error, receipt.error]
    .some(error => error instanceof ApiError && error.status === 401)
  useEffect(() => { if (unauthorized) recheckSession() }, [unauthorized, recheckSession])

  const changeMonth = (next: Month) => {
    setParams(current => {
      const copy = new URLSearchParams(current)
      if (next === currentMonth) copy.delete('month')
      else copy.set('month', next)
      return copy
    }, { replace: true })
  }

  const stateError = stateQuery.data ? undefined : issue(stateQuery.error)
  const chartError = issue(chartFirst.error ?? (chartMonths[1] ? chartSecond.error : null))
  const receiptMissing = receipt.error instanceof ApiError && receipt.error.status === 404
  const period = month && month !== currentMonth ? formatMonth(month) : 'bulan ini'
  // The banner and the ClockCard read the same live state: one pose, one start callback, and the
  // banner CTA exists only while canSubmit holds (heroCtaFor).
  const clockStatus = { loading: stateQuery.isPending, error: !!stateError }
  const pose = poseFor(live, clockStatus)
  const start = () => setOverlay({ kind: 'dialog' })

  return <div className="employee-dashboard">
    <DashboardHero title={greetingFor(user?.name, nowMs)} intro={introFor(live, nowMs, !!stateError)}
      cta={heroCtaFor(live, nowMs, clockStatus)} pose={pose} onStart={start} onGuide={() => setOverlay({ kind: 'guide' })} />

    {/* Named grid areas (dashboard.css) re-pair the cards at medium widths; the DOM stays in desktop order. */}
    <div className="dashboard-row dashboard-row--main">
      <div className="dashboard-cell" data-card="clock">
        <ClockCard value={live} nowMs={nowMs} loading={stateQuery.isPending || (!!stateError && stateQuery.isFetching)} error={stateError}
          onRetry={() => { void stateQuery.refetch() }} pose={pose} mascot={false}
          onStart={start} onReceipt={id => setOverlay({ kind: 'receipt', id })} />
      </div>
      <div className="dashboard-cell" data-card="punctuality">
        {month
          ? <PunctualityCard breakdown={breakdown} period={period} loading={calendar.isPending}
            error={calendar.data ? undefined : issue(calendar.error)} onRetry={() => { void calendar.refetch() }} />
          : <PendingCard label="Tepat waktu" failed={!!stateError} />}
      </div>
      <div className="dashboard-cell" data-card="arrival">
        {today
          ? <ArrivalChart days={chartReady ? chartDays.filter(day => day !== undefined) : undefined}
            today={today} cutoff={attendanceRules.cutoff}
            loading={!chartReady && !chartError} error={chartReady ? undefined : chartError}
            onRetry={() => { void chartFirst.refetch(); if (chartMonths[1]) void chartSecond.refetch() }} />
          : <PendingCard label="Jam masuk 7 hari terakhir" failed={!!stateError} />}
      </div>
      <div className="dashboard-cell" data-card="late">
        {month
          ? <LateCard days={calendar.data} period={period} loading={calendar.isPending}
            error={calendar.data ? undefined : issue(calendar.error)} onRetry={() => { void calendar.refetch() }} />
          : <PendingCard label="Total terlambat" failed={!!stateError} />}
      </div>
    </div>

    {month && today
      ? <AttendanceCalendar className="dashboard-calendar" month={month} today={today} days={calendar.data} loading={calendar.isPending}
        error={calendar.data ? undefined : issue(calendar.error)} onRetry={() => { void calendar.refetch() }}
        filter={filter} onFilter={setFilter} onMonth={changeMonth} months={months}
        canPrev={!!firstMonth && month > firstMonth} canNext={!!currentMonth && month < currentMonth}
        periodStart={self.data?.eligibleFrom} onReceipt={id => setOverlay({ kind: 'receipt', id })} />
      : <div className="dashboard-calendar"><PendingCard label="Kalender kehadiran" failed={!!stateError} /></div>}

    {month && <RecentRecords days={calendar.data} loading={calendar.isPending}
      error={calendar.data ? undefined : issue(calendar.error)} onRetry={() => { void calendar.refetch() }}
      onReceipt={id => setOverlay({ kind: 'receipt', id })} />}

    <Suspense fallback={overlay ? <p role="status" className="sr-only">Memuat…</p> : null}>
    {/* Closing drops the key manager's references to the File and coordinates as well. */}
    {overlay?.kind === 'dialog' && <AttendanceDialog open onClose={() => { submit.reset(); setOverlay(null) }}
      employee={self.data} state={live} nowMs={nowMs} busy={submit.busy} onSubmit={submit.submit}
      onDone={result => setOverlay(result.kind === 'success' ? { kind: 'success', record: result.record } : { kind: 'receipt', id: result.record.id })}
      simulatedLocation={SIMULATED_LOCATION} demo={demoAvailable} registerCleanup={onSessionEnd} />}
    {overlay?.kind === 'success' && <AttendanceSuccess open record={overlay.record} onClose={() => setOverlay(null)}
      onReceipt={id => setOverlay({ kind: 'receipt', id })} />}
    {overlay?.kind === 'receipt' && <AttendanceReceipt open onClose={() => setOverlay(null)}
      record={receipt.data} employee={self.data} loading={receipt.isPending || (receipt.isFetching && !receipt.data)} missing={receiptMissing}
      error={receiptMissing || receipt.data ? undefined : issue(receipt.error)} onRetry={() => { void receipt.refetch() }}
      demo={demoAvailable} />}
    {/* The demo sentence of the guide follows the same DEV + mock gate as the simulated location. */}
    {overlay?.kind === 'guide' && <DekaGuideDialog onClose={() => setOverlay(null)} demo={SIMULATED_LOCATION !== undefined && demoAvailable} />}
    </Suspense>
  </div>
}
