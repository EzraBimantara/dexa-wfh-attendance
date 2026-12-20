import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { LucideIcon } from 'lucide-react'
import {
  ArrowDownUp, CalendarDays, CalendarX2, ChevronLeft, ChevronRight, CircleCheck, Clock3, ClockAlert,
  Download, Eye, Hourglass, ListFilter, MapPin, RefreshCw, Search, Target,
} from 'lucide-react'
import { ApiError } from '../../api/errors'
import dekaWorking from '../../assets/mascot/deka-working.webp'
import { Badge } from '../../components/ui/Badge'
import type { BadgeIntent } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { DataTable } from '../../components/ui/DataTable'
import type { DataTableColumn } from '../../components/ui/DataTable'
import { Pagination } from '../../components/ui/Pagination'
import { StatCard } from '../../components/ui/StatCard'
import { HISTORY_EXPORT_PAGE_SIZE, HISTORY_PAGE_SIZE, historyStatusLabel, totalLateMinutes } from '../../lib/attendance/history'
import { attendanceMetrics } from '../../lib/attendance/metrics'
import { attendanceRules } from '../../lib/attendance/rules'
import { formatLocalDate, formatMonth, formatPercent, formatWibTime } from '../../lib/date-time/format'
import type { AttendanceDay, Month } from '../../types'
import { useAuth } from '../auth/auth-context'
import { monthOf, shiftMonth } from '../attendance/clock-sync'
import {
  useAttendanceCalendar, useAttendanceHistory, useAttendanceReceipt, useAttendanceState, useSelfEmployee,
} from '../attendance/queries'
import { isAbortError, isUnauthorized, queryIssue } from '../attendance/query-issue'
import { csvFileName, downloadCsv, historyCsv } from './csv'
import {
  historyFilter, isFiltered, readHistoryParams, SEARCH_MAX_LENGTH, sortOptions, statusOptions,
} from './history-params'
import type { HistoryParams } from './history-params'
import './history.css'

const AttendanceReceipt = lazy(() => import('../attendance/components/AttendanceReceipt').then(module => ({ default: module.AttendanceReceipt })))

const weekday = new Intl.DateTimeFormat('id-ID', { weekday: 'long', timeZone: 'UTC' })
const monthName = new Intl.DateTimeFormat('id-ID', { month: 'long', timeZone: 'UTC' })
const noon = (date: string) => new Date(`${date}T12:00:00Z`)
const hhmm = (time: string) => time.slice(0, 5).replace(':', '.')

function statusBadge(day: AttendanceDay) {
  const label = historyStatusLabel(day)
  const [intent, icon]: [BadgeIntent, LucideIcon] = day.kind === 'RECORDED'
    ? day.record.status === 'HADIR' ? ['hadir', CircleCheck] : ['terlambat', ClockAlert]
    : day.kind === 'UNRECORDED' && day.status === 'BELUM_ABSEN' ? ['belum', Hourglass]
      : day.kind === 'UNRECORDED' ? ['tanpa-catatan', CalendarX2] : ['neutral', CalendarX2]
  return <Badge label={label} intent={intent} icon={icon} />
}

const none = <><span aria-hidden="true">—</span><span className="sr-only">Tidak ada</span></>

const headerWith = (Icon: LucideIcon, text: string): ReactNode =>
  <span className="history-table__head"><Icon aria-hidden="true" size={16} />{text}</span>

export function EmployeeHistoryPage() {
  const { api, user, demoAvailable, onSessionEnd, retry: recheckSession } = useAuth()
  const employeeId = user?.role === 'EMPLOYEE' ? user.employeeId : null
  const stateQuery = useAttendanceState()
  const self = useSelfEmployee()
  const today = stateQuery.data?.date
  const currentMonth = today ? monthOf(today) : null
  const firstMonth = self.data ? monthOf(self.data.eligibleFrom) : null

  const [searchParams, setSearchParams] = useSearchParams()
  const params = useMemo(() => readHistoryParams(searchParams), [searchParams])
  // A past month is honoured once its lower bound (eligibleFrom) is known; otherwise today's.
  const month: Month | null = currentMonth && firstMonth && params.month && params.month <= currentMonth && params.month >= firstMonth
    ? params.month : currentMonth
  const months = useMemo(() => {
    if (!currentMonth) return []
    const list: Month[] = []
    for (let value = currentMonth; list.length < 24 && (!firstMonth || value >= firstMonth); value = shiftMonth(value, -1)) {
      list.push(value)
      if (!firstMonth) break
    }
    return list
  }, [currentMonth, firstMonth])

  // Recap: the whole selected month (calendar + metrics). Filters change the table only.
  const calendar = useAttendanceCalendar(month)
  const breakdown = useMemo(() => (employeeId && month && calendar.data
    ? attendanceMetrics.monthlyBreakdown(employeeId, month, calendar.data) : undefined), [employeeId, month, calendar.data])
  const lateTotal = useMemo(() => (calendar.data ? totalLateMinutes(calendar.data) : 0), [calendar.data])

  const filter = useMemo(() => (month ? historyFilter(month, params) : null), [month, params])
  const history = useAttendanceHistory(filter)
  const page = history.data

  const [receiptId, setReceiptId] = useState<string | null>(null)
  const receipt = useAttendanceReceipt(receiptId)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const exportRun = useRef<AbortController | null>(null)
  const logTitle = useRef<HTMLHeadingElement>(null)

  useEffect(() => onSessionEnd(() => { exportRun.current?.abort(); setReceiptId(null) }), [onSessionEnd])
  useEffect(() => () => exportRun.current?.abort(), [])
  const unauthorized = [stateQuery.error, self.error, calendar.error, history.error, receipt.error].some(isUnauthorized)
  useEffect(() => { if (unauthorized) recheckSession() }, [unauthorized, recheckSession])

  // Search typing is debounced into ?q=; a reset, back navigation or month switch rewrites it.
  const [draft, setDraft] = useState(params.search)
  const [seenSearch, setSeenSearch] = useState(params.search)
  if (seenSearch !== params.search) {
    setSeenSearch(params.search)
    if (draft.trim() !== params.search) setDraft(params.search)
  }

  const update = useCallback((change: Partial<Record<'month' | 'q' | 'status' | 'sort' | 'page', string | null>>) => {
    setSearchParams(current => {
      const next = new URLSearchParams(current)
      for (const [key, value] of Object.entries(change)) {
        if (value) next.set(key, value)
        else next.delete(key)
      }
      return next
    }, { replace: true })
  }, [setSearchParams])
  useEffect(() => {
    const value = draft.trim().slice(0, SEARCH_MAX_LENGTH)
    if (value === params.search) return
    const timer = window.setTimeout(() => update({ q: value || null, page: null }), 250)
    return () => window.clearTimeout(timer)
  }, [draft, params.search, update])

  const changeMonth = (next: Month) => {
    setDraft('')
    // 04D: a month switch clears the search and the page, status and order stay.
    update({ month: next === currentMonth ? null : next, q: null, page: null })
  }
  const changeFilter = (change: Partial<Pick<HistoryParams, 'status' | 'sort'>>) => update({
    ...('status' in change ? { status: change.status || null } : {}),
    ...('sort' in change ? { sort: change.sort === 'terbaru' ? null : change.sort ?? null } : {}),
    page: null,
  })
  const reset = () => { setDraft(''); update({ q: null, status: null, sort: null, page: null }) }
  const changePage = (next: number) => {
    update({ page: next > 1 ? String(next) : null })
    const title = logTitle.current
    if (title && title.getBoundingClientRect().top < 0) title.scrollIntoView({ block: 'start' })
  }

  async function exportCsv() {
    if (!month || !self.data || !page?.totalItems || exportRun.current) return
    const controller = new AbortController()
    exportRun.current = controller
    setExporting(true)
    setExportError(null)
    try {
      const rows: AttendanceDay[] = []
      for (let next = 1; ; next++) {
        const result = await api.attendance.history(historyFilter(month, params, next, HISTORY_EXPORT_PAGE_SIZE), { signal: controller.signal })
        rows.push(...result.items)
        if (rows.length >= result.totalItems || result.items.length === 0) break
      }
      if (!controller.signal.aborted) downloadCsv(csvFileName(self.data.nik, month), historyCsv(rows))
    } catch (error) {
      if (!controller.signal.aborted && !isAbortError(error)) {
        if (isUnauthorized(error)) recheckSession()
        setExportError(queryIssue(error)?.message ?? 'Ekspor CSV gagal.')
      }
    } finally {
      if (exportRun.current === controller) {
        exportRun.current = null
        setExporting(false)
      }
    }
  }

  const name = self.data?.name ?? user?.name ?? ''
  const isCurrent = !!month && month === currentMonth
  const intro = breakdown
    ? `${name} · ${breakdown.checkedIn} hari hadir dari ${breakdown.eligible} hari kerja${isCurrent ? ' hingga hari ini.' : '.'}`
    : calendar.error && !calendar.data ? 'Rekap bulan ini belum dapat dimuat.' : 'Memuat rekap kehadiran…'
  const recapError = calendar.data ? undefined : queryIssue(calendar.error)
  const recapLoading = !month || calendar.isPending
  const retryRecap = () => { void calendar.refetch() }
  const tableError = page ? undefined : queryIssue(history.error ?? (stateQuery.data ? null : stateQuery.error))
  const filtered = isFiltered(params)
  const receiptMissing = receipt.error instanceof ApiError && receipt.error.status === 404

  const columns: DataTableColumn<AttendanceDay>[] = [
    { key: 'date', header: 'Tanggal', cell: day => <div className="history-day">
      <span className="history-day__square" aria-hidden="true">{Number(day.date.slice(8))}</span>
      <div className="min-w-0"><b>{weekday.format(noon(day.date))}</b><small>
        <span className="history-day__num">{Number(day.date.slice(8))} </span>{monthName.format(noon(day.date))}</small></div>
    </div> },
    { key: 'time', header: headerWith(Clock3, 'Jam masuk'), cell: day => day.kind === 'RECORDED'
      ? <time dateTime={day.record.checkedInAt}>{formatWibTime(day.record.checkedInAt, { seconds: false })} <span>WIB</span></time>
      : none },
    { key: 'place', header: headerWith(MapPin, 'Lokasi'), className: 'history-table__place',
      cell: day => (day.kind === 'RECORDED' ? day.record.locationLabel ?? 'Lokasi tidak tersedia' : none) },
    { key: 'status', header: headerWith(CircleCheck, 'Status'), cell: statusBadge },
    { key: 'proof', header: 'Bukti', cell: day => day.kind === 'RECORDED'
      ? <button type="button" className="history-proof" aria-label={`Lihat bukti ${formatLocalDate(day.date, 'medium')}`}
        onClick={() => setReceiptId(day.record.id)}><Eye aria-hidden="true" size={17} />Lihat</button>
      : <span className="history-no-proof">Tidak ada</span> },
  ]

  return <div className="employee-history">
    <h1 id="page-heading" tabIndex={-1} className="sr-only">Riwayat Absensi</h1>

    <section aria-labelledby="history-recap-title">
      <div className="history-intro">
        <div className="min-w-0">
          <h2 id="history-recap-title" className="history-intro__title">Rekap kehadiran</h2>
          <p className="history-intro__text" aria-live="polite">{intro}</p>
        </div>
        <div className="month-switch" role="group" aria-label="Bulan riwayat">
          <button type="button" className="month-switch__step" aria-label="Bulan sebelumnya"
            disabled={!month || !firstMonth || month <= firstMonth} onClick={() => month && changeMonth(shiftMonth(month, -1))}>
            <ChevronLeft aria-hidden="true" size={20} />
          </button>
          <label className="month-switch__select">
            <CalendarDays aria-hidden="true" size={18} />
            <span className="sr-only">Pilih bulan riwayat</span>
            <select value={month ?? ''} disabled={!month} onChange={event => changeMonth(event.target.value)}>
              {months.map(value => <option key={value} value={value}>{formatMonth(value)}</option>)}
              {!month && <option value="">Memuat bulan…</option>}
            </select>
          </label>
          <button type="button" className="month-switch__step" aria-label="Bulan berikutnya"
            disabled={!month || !currentMonth || month >= currentMonth} onClick={() => month && changeMonth(shiftMonth(month, 1))}>
            <ChevronRight aria-hidden="true" size={20} />
          </button>
        </div>
      </div>

      <div className="history-stats" role="group" aria-label="Ringkasan bulan terpilih">
        <StatCard label="Tepat waktu" icon={CircleCheck} value={breakdown?.onTime ?? null} unit="hari"
          note={`Hingga ${hhmm(attendanceRules.cutoff)} WIB`} loading={recapLoading && !recapError} error={recapError} onRetry={retryRecap} />
        <StatCard label="Terlambat" icon={ClockAlert} value={breakdown?.late ?? null} unit="hari"
          note={`${lateTotal.toLocaleString('id-ID')} menit keterlambatan`} loading={recapLoading && !recapError} error={recapError} onRetry={retryRecap} />
        <StatCard label="Tidak ada catatan" icon={CalendarX2} value={breakdown?.noRecord ?? null} unit="hari"
          note="Tanpa catatan masuk" loading={recapLoading && !recapError} error={recapError} onRetry={retryRecap} />
        <StatCard label="Ketepatan waktu" icon={Target} variant="punctuality"
          value={breakdown && breakdown.punctualityPct !== null ? formatPercent(breakdown.punctualityPct) : null}
          note={`Dari ${breakdown?.checkedIn ?? 0} hari hadir`} loading={recapLoading && !recapError} error={recapError} onRetry={retryRecap} />
      </div>
    </section>

    <section className="history-log" aria-labelledby="history-log-title">
      <div className="history-log__top">
        <h2 id="history-log-title" ref={logTitle} className="history-log__title">Riwayat harian</h2>
        <Button variant="secondary" icon={Download} loading={exporting} disabled={!page?.totalItems}
          onClick={() => { void exportCsv() }}>Ekspor CSV</Button>
      </div>
      {exportError && <p role="alert" className="history-log__alert">{exportError}</p>}
      <div className="history-tools">
        <label className="history-tools__field history-tools__search">
          <Search aria-hidden="true" size={18} />
          <span className="sr-only">Cari tanggal, hari, status, jam, atau lokasi</span>
          <input type="search" value={draft} maxLength={SEARCH_MAX_LENGTH} placeholder="Cari tanggal, hari, atau lokasi"
            onChange={event => setDraft(event.target.value)} />
        </label>
        <label className="history-tools__field">
          <ListFilter aria-hidden="true" size={18} />
          <span className="sr-only">Filter status</span>
          <select value={params.status} onChange={event => changeFilter({ status: statusOptions.find(option => option.value === event.target.value)?.value ?? '' })}>
            <option value="">Semua status</option>
            {statusOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <label className="history-tools__field">
          <ArrowDownUp aria-hidden="true" size={18} />
          <span className="sr-only">Urutan</span>
          <select value={params.sort} onChange={event => changeFilter({ sort: sortOptions.find(option => option.value === event.target.value)?.value ?? 'terbaru' })}>
            {sortOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        {(filtered || draft.trim()) && <button type="button" className="history-tools__reset" onClick={reset}>Reset</button>}
      </div>

      {tableError
        ? <div className="history-empty" role="alert">
          <h3>Riwayat belum dapat dimuat</h3>
          <p>{tableError.message}</p>
          <Button variant="secondary" icon={RefreshCw} onClick={() => { void (page || stateQuery.data ? history.refetch() : stateQuery.refetch()) }}>Coba lagi</Button>
        </div>
        : page && page.totalItems === 0
          ? <div className="history-empty">
            <img src={dekaWorking} alt="" width={104} height={104} />
            <h3>{filtered ? 'Tidak ada hasil yang cocok' : 'Belum ada riwayat'}</h3>
            <p>{filtered ? 'Coba tanggal atau status lain.' : 'Pilih bulan lain untuk melihat catatan sebelumnya.'}</p>
            {filtered && <Button variant="secondary" onClick={reset}>Hapus filter</Button>}
          </div>
          : <DataTable className="history-table" caption={`Riwayat harian ${month ? formatMonth(month) : ''}`}
            columns={columns} rows={page?.items} rowKey={day => day.date} loading={!page}
            busy={history.isFetching && history.isPlaceholderData} skeletonRows={HISTORY_PAGE_SIZE / 2} />}
      {page && <Pagination label="Halaman riwayat harian" unit="hari" page={page.page} pageSize={page.pageSize}
        totalItems={page.totalItems} onPage={changePage} />}
    </section>

    <Suspense fallback={receiptId ? <p role="status" className="sr-only">Memuat…</p> : null}>
      {receiptId && <AttendanceReceipt open onClose={() => setReceiptId(null)}
        record={receipt.data} employee={self.data} loading={receipt.isPending || (receipt.isFetching && !receipt.data)}
        missing={receiptMissing} error={receiptMissing || receipt.data ? undefined : queryIssue(receipt.error)}
        onRetry={() => { void receipt.refetch() }} demo={demoAvailable} />}
    </Suspense>
  </div>
}
