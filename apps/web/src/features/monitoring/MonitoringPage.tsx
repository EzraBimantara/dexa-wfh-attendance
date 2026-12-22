import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { LucideIcon } from 'lucide-react'
import {
  ArrowDownUp, ArrowUpRight, Building2, CalendarX2, CircleCheck,
  Clock3, ClockAlert, Download, Eye, Hourglass, ListFilter, LoaderCircle, MapPin, RefreshCw,
  RotateCcw, Search, Target, UserCheck, Users,
} from 'lucide-react'
import { ApiError } from '../../api/errors'
import dekaWave from '../../assets/mascot/deka-wave.webp'
import scene from '../../assets/illustrations/monitoring-scene.svg'
import { Avatar } from '../../components/ui/Avatar'
import { Badge } from '../../components/ui/Badge'
import { divisionIcons } from '../../components/ui/division-icons'
import type { BadgeIntent } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { DataTable } from '../../components/ui/DataTable'
import { DatePicker } from '../../components/ui/DatePicker'
import { Dial } from '../../components/ui/Dial'
import { Dropdown } from '../../components/ui/Dropdown'
import type { DataTableColumn } from '../../components/ui/DataTable'
import { Overlay } from '../../components/ui/Overlay'
import { Pagination } from '../../components/ui/Pagination'
import { Sparkline } from '../../components/ui/Sparkline'
import { StatCard } from '../../components/ui/StatCard'
import { attendanceRules } from '../../lib/attendance/rules'
import { formatLocalDate, formatPercent, formatWibTime } from '../../lib/date-time/format'
import { assertLocalDate, wibParts } from '../../lib/date-time/wib'
import type { AttendanceDay, AttendanceStatus, LocalDate, MonitoringRow } from '../../types'
import { useAuth } from '../auth/auth-context'
import { isAbortError, isUnauthorized, queryIssue } from '../attendance/query-issue'
import { downloadCsv } from '../employee-history/csv'
import { Notice } from '../employees/components/AccountBadge'
import { EmployeePanel } from '../employees/components/EmployeePanel'
import { useNotice } from '../employees/use-notice'
import { AttendanceTrend } from './components/AttendanceTrend'
import { MonitoringDetail } from './components/MonitoringDetail'
import type { DetailTarget } from './components/MonitoringDetail'
import { monitoringCsv, monitoringCsvName, monitoringStatusLabel } from './csv'
import {
  isTableFiltered, MONITORING_EXPORT_PAGE_SIZE, MONITORING_PAGE_SIZE, monitoringFilter, readMonitoringParams,
  SEARCH_MAX_LENGTH, sortOptions, statusOptions,
} from './monitoring-params'
import type { MonitoringParams, MonitoringSort } from './monitoring-params'
import { useDivisions, useMonitoringBoundaryRefresh, useMonitoringList, useMonitoringSummary } from './queries'
import './monitoring.css'

const hhmm = (time: string) => time.slice(0, 5).replace(':', '.')
const none = <><span aria-hidden="true">—</span><span className="sr-only">Tidak ada</span></>

function statusBadge(day: AttendanceDay) {
  const [intent, icon]: [BadgeIntent, LucideIcon] = day.kind === 'RECORDED'
    ? day.record.status === 'HADIR' ? ['hadir', CircleCheck] : ['terlambat', ClockAlert]
    : day.kind === 'UNRECORDED' && day.status === 'BELUM_ABSEN' ? ['belum', Hourglass]
      : day.kind === 'UNRECORDED' ? ['tanpa-catatan', CalendarX2] : ['neutral', CalendarX2]
  return <Badge label={monitoringStatusLabel(day)} intent={intent} icon={icon} />
}

type ParamKey = 'date' | 'division' | 'q' | 'status' | 'sort' | 'page'

// Monitoring Absensi (04D admin): welcome with Deka, title with the global date and division,
// five stat cards, the seven-day trend and the read-only attendance table. Date and division
// drive the summary, trend and table; search, status, order and page drive the table and export.
export function MonitoringPage() {
  const { api, user, onSessionEnd, retry: recheckSession } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const params = useMemo(() => readMonitoringParams(searchParams), [searchParams])

  const divisions = useDivisions()
  // A division from the URL counts once the division list confirms it; otherwise Semua divisi.
  const divisionsSettled = !params.division || !divisions.isPending
  const division = params.division ? divisions.data?.find(item => item.id === params.division) : undefined
  const divisionId = division?.id

  // Without ?date the server answers for its own WIB today and echoes the date (summary.date).
  const scope = useMemo(() => (divisionsSettled
    ? { ...(params.date ? { date: params.date } : {}), ...(divisionId ? { divisionId } : {}) } : null),
  [divisionsSettled, params.date, divisionId])
  const summary = useMonitoringSummary(scope)
  const data = summary.data
  useMonitoringBoundaryRefresh(data?.asOf)

  // Reference 10: each count card carries its own series over the summary's trend points (up to
  // seven working days, oldest first) and Ketepatan Waktu shows its share as a ring. Nothing is
  // drawn for fewer than two days; the numbers come from the same points as Tren kehadiran.
  const series = useMemo(() => {
    const trend = data?.trend ?? []
    return { checkedIn: trend.map(point => point.onTime + point.late), onTime: trend.map(point => point.onTime), late: trend.map(point => point.late) }
  }, [data?.trend])
  const spark = (values: readonly number[], color: string) => (values.length > 1
    ? <Sparkline values={values} label={`Tren ${values.length} hari kerja: ${values.join(', ')}`}
      className={`h-[39px] w-[40%] shrink-0 ${color} [@container(max-width:9rem)]:h-8`} />
    : undefined)

  // Date picker range from the server: first data date up to the server's WIB today. Kept while
  // another scope loads so the controls stay usable.
  const [range, setRange] = useState<{ from?: LocalDate; today: LocalDate } | null>(null)
  const serverToday = data ? wibParts(data.asOf).date : null
  if (data && serverToday && (range?.today !== serverToday || range.from !== data.availableFrom)) {
    setRange({ from: data.availableFrom, today: serverToday })
  }
  const date = params.date ?? data?.date ?? range?.today ?? null
  const isToday = !!date && date === range?.today

  const filter = useMemo(() => (date && divisionsSettled ? monitoringFilter(date, divisionId, params) : null),
    [date, divisionsSettled, divisionId, params])
  const list = useMonitoringList(filter)
  const page = list.data

  const [detail, setDetail] = useState<DetailTarget | null>(null)
  // Detail Karyawan (S4): the master's employee panel, opened from Detail absensi. Closing it
  // returns to this page with its URL filters; focus goes back to the row's Detail button.
  const [employeeId, setEmployeeId] = useState<string | null>(null)
  const { notice, notify } = useNotice()
  const [guideOpen, setGuideOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const exportRun = useRef<AbortController | null>(null)
  const listTitle = useRef<HTMLHeadingElement>(null)

  useEffect(() => onSessionEnd(() => { exportRun.current?.abort(); setDetail(null); setEmployeeId(null); setGuideOpen(false) }), [onSessionEnd])
  useEffect(() => () => exportRun.current?.abort(), [])
  const unauthorized = [divisions.error, summary.error, list.error].some(isUnauthorized)
  useEffect(() => { if (unauthorized) recheckSession() }, [unauthorized, recheckSession])

  const update = useCallback((change: Partial<Record<ParamKey, string | null>>) => {
    setSearchParams(current => {
      const next = new URLSearchParams(current)
      for (const [key, value] of Object.entries(change)) {
        if (value) next.set(key, value)
        else next.delete(key)
      }
      return next
    }, { replace: true })
  }, [setSearchParams])

  // A date outside the data range or an unknown division from the URL falls back to the default.
  const outOfRange = !!params.date && summary.error instanceof ApiError && summary.error.code === 'DATE_OUT_OF_RANGE'
  const unknownDivision = !!params.division && divisions.isSuccess && !division
  useEffect(() => { if (outOfRange) update({ date: null, page: null }) }, [outOfRange, update])
  useEffect(() => { if (unknownDivision) update({ division: null, page: null }) }, [unknownDivision, update])

  // Search typing is debounced into ?q=; a reset or back navigation rewrites the field.
  const [draft, setDraft] = useState(params.search)
  const [seenSearch, setSeenSearch] = useState(params.search)
  if (seenSearch !== params.search) {
    setSeenSearch(params.search)
    if (draft.trim() !== params.search) setDraft(params.search)
  }
  useEffect(() => {
    const value = draft.trim().slice(0, SEARCH_MAX_LENGTH)
    if (value === params.search) return
    const timer = window.setTimeout(() => update({ q: value || null, page: null }), 250)
    return () => window.clearTimeout(timer)
  }, [draft, params.search, update])

  const changeDate = (value: string) => {
    if (!range || !value) return
    try { assertLocalDate(value) } catch { return }
    if (value > range.today || (range.from && value < range.from)) return
    update({ date: value === range.today ? null : value, page: null })
  }
  const changeFilter = (change: Partial<Pick<MonitoringParams, 'status' | 'sort'>>) => update({
    ...('status' in change ? { status: change.status || null } : {}),
    ...('sort' in change ? { sort: change.sort === 'terbaru' ? null : change.sort ?? null } : {}),
    page: null,
  })
  // Table reset: search, status and order only; date and division stay.
  const reset = () => { setDraft(''); update({ q: null, status: null, sort: null, page: null }) }
  const changePage = (next: number) => {
    update({ page: next > 1 ? String(next) : null })
    const title = listTitle.current
    if (title && title.getBoundingClientRect().top < 0) title.scrollIntoView({ block: 'start' })
  }

  async function exportCsv() {
    if (!date || !page?.totalItems || exportRun.current) return
    const controller = new AbortController()
    exportRun.current = controller
    setExporting(true)
    setExportError(null)
    try {
      const rows: MonitoringRow[] = []
      for (let next = 1; ; next++) {
        const result = await api.monitoring.list(monitoringFilter(date, divisionId, params, next, MONITORING_EXPORT_PAGE_SIZE), { signal: controller.signal })
        rows.push(...result.items)
        if (rows.length >= result.totalItems || result.items.length === 0) break
      }
      if (!controller.signal.aborted) downloadCsv(monitoringCsvName(date, division), monitoringCsv(rows))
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

  const firstName = user?.name.trim().split(/\s+/)[0] ?? ''
  const dayText = isToday ? 'hari ini' : date ? `pada ${formatLocalDate(date, 'short')}` : ''
  const team = division ? ` di divisi ${division.name}` : ''
  const brief = data
    ? data.eligible
      ? `${data.checkedIn} dari ${data.eligible} karyawan${team} sudah absen ${dayText}${data.checkedIn ? `, ${data.onTime} di antaranya tepat waktu.` : '.'}`
      : `Tidak ada absensi${team} ${dayText}, pilih tanggal kerja lain.`
    : summary.error ? 'Ringkasan absensi belum dapat dimuat.' : 'Memuat ringkasan absensi…'

  const statError = data ? undefined : queryIssue(summary.error)
  const statLoading = !data && !statError
  // A refetch of the shown scope (stale after 30 s, boundary refresh, focus or retry) that failed:
  // TanStack keeps the last summary and rows, so they stay and are marked as not current. A fresh
  // cache does not refetch and shows no notice; 401 is left to the session check.
  const staleQuery = [summary, list].find(query => query.isRefetchError && !isUnauthorized(query.error))
  const staleIssue = staleQuery ? queryIssue(staleQuery.error) : undefined
  const retryStale = () => { for (const query of [summary, list]) if (query.isRefetchError) void query.refetch() }
  const retrySummary = () => { void summary.refetch() }
  const empty = !!data && data.eligible === 0
  const cutoff = hhmm(attendanceRules.cutoff)
  const pendingNote = !data || empty ? 'Tidak ada data absensi'
    : isToday ? data.closedWithoutRecord ? `${data.closedWithoutRecord} tanpa absen saat ditutup` : `Hingga ${hhmm(attendanceRules.closes)} WIB`
      : `${data.noRecord} tidak ada catatan`

  const tableError = page ? undefined : queryIssue(list.error ?? (date ? null : summary.error))
  const searched = !!params.search || !!params.status
  const columns: DataTableColumn<MonitoringRow>[] = [
    { key: 'employee', header: 'Karyawan', cell: row => <div className="monitoring-person">
      <Avatar name={row.employee.name} src={row.employee.avatarUrl} decorative />
      <div className="min-w-0"><b>{row.employee.name}</b><small>{row.employee.nik}</small></div>
    </div> },
    { key: 'division', header: 'Divisi', cell: row => <><span className="monitoring-cell-label">Divisi</span>
      <Badge label={row.employee.division.name} intent="division" division={row.employee.division.code}
        icon={divisionIcons[row.employee.division.code]} /></> },
    { key: 'time', header: 'Waktu absen', ariaSort: params.sort === 'terawal' ? 'ascending' : 'descending',
      cell: row => <><span className="monitoring-cell-label">Waktu absen</span>{row.day.kind === 'RECORDED'
        ? <span className="monitoring-with-icon"><Clock3 aria-hidden="true" size={15} />
          <time dateTime={row.day.record.checkedInAt}>{formatWibTime(row.day.record.checkedInAt, { seconds: false })} WIB</time></span>
        : none}</> },
    { key: 'status', header: 'Status', cell: row => statusBadge(row.day) },
    { key: 'place', header: 'Lokasi', cell: row => <><span className="monitoring-cell-label">Lokasi</span>
      {row.day.kind === 'RECORDED' && row.day.record.locationLabel
        ? <span className="monitoring-with-icon"><MapPin aria-hidden="true" size={15} />{row.day.record.locationLabel}</span>
        : none}</> },
    { key: 'action', header: 'Aksi', cell: row => {
      const day = row.day
      return day.kind === 'RECORDED'
        ? <button type="button" className="monitoring-detail-button" aria-haspopup="dialog" aria-label={`Detail absensi ${row.employee.name}`}
          onClick={() => setDetail({ employee: row.employee, record: day.record })}><Eye aria-hidden="true" size={16} />Detail</button>
        : none
    } },
  ]

  return <div className="hrd-monitoring">
    <section className="monitoring-welcome" aria-label="Sapaan">
      <div className="monitoring-scene" aria-hidden="true"><img src={scene} alt="" /></div>
      <p className="monitoring-welcome__hello">Halo, {firstName}!</p>
      <p className="monitoring-welcome__brief" aria-live="polite">{brief}</p>
      <button type="button" className="monitoring-deka" aria-haspopup="dialog" onClick={() => setGuideOpen(true)}>
        <img src={dekaWave} alt="" width={148} height={148} />
        <span>Panduan Deka</span><ArrowUpRight aria-hidden="true" size={14} />
      </button>
    </section>

    <div className="monitoring-title">
      <h1 id="page-heading" tabIndex={-1}>Monitoring Absensi</h1>
      <DatePicker className="monitoring-control monitoring-control--date" label="Tanggal monitoring" value={date ?? null}
        min={range?.from} max={range?.today} today={range?.today} disabled={!range} onChange={changeDate} />
      <Dropdown className="monitoring-control monitoring-control--division" label="Divisi" icon={Building2}
        value={divisionId ?? ''} disabled={divisions.isPending} busy={divisions.isPending}
        options={[{ value: '', label: 'Semua divisi' }, ...(divisions.data ?? []).map(item => ({ value: item.id, label: item.name }))]}
        onChange={value => update({ division: value || null, page: null })} />
    </div>

    {staleIssue && <div role="alert" className="monitoring-stale mb-cards flex flex-wrap items-center gap-x-4 gap-y-1 rounded-input bg-belum px-4 py-2 text-small text-belum-fg">
      <p><b>Data belum dapat diperbarui.</b> Menampilkan data terakhir yang berhasil dimuat. {staleIssue.message}</p>
      <Button variant="link" size="sm" icon={RefreshCw} loading={summary.isFetching || list.isFetching} onClick={retryStale}>Coba lagi</Button>
    </div>}

    <div className="monitoring-stats" role="group" aria-label="Ringkasan absensi" aria-busy={summary.isFetching || undefined}>
      <StatCard label="Sudah Absen" icon={Users} value={data?.checkedIn ?? null} visual={spark(series.checkedIn, 'text-chart-checked-in')}
        note={empty || !data ? 'Tidak ada data absensi' : `Dari ${data.eligible} karyawan`}
        loading={statLoading} error={statError} onRetry={retrySummary} />
      <StatCard label="Hadir" icon={UserCheck} value={data?.onTime ?? null} visual={spark(series.onTime, 'text-chart-present')}
        note={empty ? 'Tidak ada data absensi' : `Hingga ${cutoff} WIB`} loading={statLoading} error={statError} onRetry={retrySummary} />
      <StatCard label="Terlambat" icon={Clock3} value={data?.late ?? null} visual={spark(series.late, 'text-chart-late')}
        note={empty ? 'Tidak ada data absensi' : `Setelah ${cutoff} WIB`} loading={statLoading} error={statError} onRetry={retrySummary} />
      <StatCard label="Belum Absen" icon={Hourglass} value={data?.pending ?? null} note={pendingNote}
        loading={statLoading} error={statError} onRetry={retrySummary} />
      <StatCard label="Ketepatan Waktu" icon={Target}
        value={data && data.punctualityPct !== null ? formatPercent(data.punctualityPct) : null}
        visual={data && data.punctualityPct !== null
          ? <Dial percent={data.punctualityPct} className="ml-auto h-11 w-11 shrink-0 text-brand-dark [@container(max-width:11rem)]:h-7 [@container(max-width:11rem)]:w-7" />
          : undefined}
        note={data?.checkedIn ? `${data.onTime} dari ${data.checkedIn} tepat waktu` : 'Tidak ada data absensi'}
        loading={statLoading} error={statError} onRetry={retrySummary} />
    </div>

    <AttendanceTrend points={data?.trend} scopeLabel={division?.name ?? 'Semua divisi'} selected={date ?? undefined}
      error={statError} onRetry={retrySummary} />

    <section className="monitoring-panel monitoring-list" aria-labelledby="monitoring-list-title">
      <div className="monitoring-filters">
        <h2 id="monitoring-list-title" ref={listTitle}>Daftar absensi{' '}
          <span className="monitoring-count" aria-live="polite">{page ? page.totalItems : '…'}<span className="sr-only"> hasil</span></span>
        </h2>
        <div className="monitoring-toolbar" role="search" aria-label="Cari, filter, dan urutkan daftar absensi">
          <label className="monitoring-control monitoring-toolbar__search">
            <Search aria-hidden="true" size={16} />
            <input type="search" value={draft} maxLength={SEARCH_MAX_LENGTH} placeholder="Cari nama atau NIK"
              aria-label="Cari nama atau NIK" onChange={event => setDraft(event.target.value)} />
          </label>
          <Dropdown<AttendanceStatus | ''> className="monitoring-control monitoring-toolbar__status" label="Status absensi" icon={ListFilter}
            value={params.status} options={[{ value: '', label: 'Semua status' }, ...statusOptions]}
            onChange={status => changeFilter({ status })} />
          <Dropdown<MonitoringSort> className="monitoring-control monitoring-toolbar__sort" label="Urutkan waktu absen" icon={ArrowDownUp}
            value={params.sort} options={sortOptions} onChange={sort => changeFilter({ sort })} />
          <button type="button" className="monitoring-control monitoring-toolbar__reset" onClick={reset}
            disabled={!isTableFiltered(params) && !draft.trim()}
            title="Reset pencarian, status, dan urutan tabel" aria-label="Reset pencarian, status, dan urutan tabel">
            <RotateCcw aria-hidden="true" size={16} />
          </button>
          <button type="button" className="monitoring-control monitoring-toolbar__export" onClick={() => { void exportCsv() }}
            disabled={!page?.totalItems || exporting} aria-busy={exporting || undefined}>
            {exporting ? <LoaderCircle aria-hidden="true" size={16} /> : <Download aria-hidden="true" size={16} />}
            Ekspor CSV
          </button>
        </div>
      </div>
      {exportError && <p role="alert" className="monitoring-list__alert">{exportError}</p>}

      {tableError
        ? <div className="monitoring-empty" role="alert">
          <p><b>Daftar absensi belum dapat dimuat.</b> {tableError.message}</p>
          <Button variant="secondary" icon={RefreshCw} loading={list.isFetching || summary.isFetching}
            onClick={() => { void (date ? list.refetch() : summary.refetch()) }}>Coba lagi</Button>
        </div>
        : page && page.totalItems === 0
          ? <div className="monitoring-empty">
            {searched
              ? <p>Tidak ada absensi yang cocok. <button type="button" className="monitoring-link" onClick={reset}>Reset filter tabel</button></p>
              : <p>Tidak ada absensi pada tanggal ini. Pilih tanggal kerja lain.</p>}
          </div>
          : <div className="monitoring-scroll">
            <DataTable className="monitoring-table" caption={`Daftar absensi ${date ? formatLocalDate(date, 'medium') : ''}`}
              columns={columns} rows={page?.items} rowKey={row => row.employee.id} loading={!page}
              busy={list.isFetching && list.isPlaceholderData} skeletonRows={MONITORING_PAGE_SIZE / 2} />
          </div>}
      {page && <Pagination label="Halaman daftar absensi" unit="absensi" page={page.page} pageSize={page.pageSize}
        totalItems={page.totalItems} onPage={changePage} />}
    </section>

    {guideOpen && <Overlay open title="Panduan Deka" onClose={() => setGuideOpen(false)} size="md" layout="sectioned">
      <div className="monitoring-guide">
        <p><b>Ringkasan dan grafik</b><br />Pilih tanggal dan divisi di sebelah judul untuk melihat ringkasan, tren tujuh hari kerja, dan daftar absensi.</p>
        <p><b>Daftar absensi</b><br />Cari nama atau NIK, pilih status, lalu urutkan waktu absen. Tombol reset di tabel tetap mempertahankan tanggal dan divisi.</p>
        <p><b>Ketepatan waktu</b><br />Absen hingga pukul {cutoff} WIB dihitung sebagai Hadir. Persentasenya dihitung dari karyawan yang sudah absen.</p>
      </div>
    </Overlay>}
    {detail && <MonitoringDetail target={detail} onClose={() => setDetail(null)}
      onEmployee={id => { setDetail(null); setEmployeeId(id) }} />}
    {employeeId && <EmployeePanel request={{ mode: 'detail', id: employeeId }} onClose={() => setEmployeeId(null)} onNotice={notify} />}
    <Notice notice={notice} />
  </div>
}
