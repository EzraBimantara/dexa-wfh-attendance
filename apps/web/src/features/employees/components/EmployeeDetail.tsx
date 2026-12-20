import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import {
  Building2, CalendarCheck, CalendarDays, CalendarX2, ChevronDown, CircleCheck, Clock3, ClockAlert, Copy, Download,
  Hourglass, ListFilter, LoaderCircle, MapPin, RefreshCw, UserRound,
} from 'lucide-react'
import { Avatar } from '../../../components/ui/Avatar'
import { Badge } from '../../../components/ui/Badge'
import type { BadgeIntent } from '../../../components/ui/Badge'
import { Button } from '../../../components/ui/Button'
import { DataTable } from '../../../components/ui/DataTable'
import type { DataTableColumn } from '../../../components/ui/DataTable'
import { Pagination } from '../../../components/ui/Pagination'
import { Skeleton } from '../../../components/ui/Skeleton'
import { HISTORY_EXPORT_PAGE_SIZE, historyStatusLabel } from '../../../lib/attendance/history'
import { attendanceRules } from '../../../lib/attendance/rules'
import { formatLocalDate, formatMonth, formatPercent, formatWibTime } from '../../../lib/date-time/format'
import type { AttendanceDay, Employee, Month } from '../../../types'
import { useAuth } from '../../auth/auth-context'
import { monthOf, shiftMonth } from '../../attendance/clock-sync'
import { isAbortError, isUnauthorized, queryIssue } from '../../attendance/query-issue'
import { downloadCsv } from '../../employee-history/csv'
import { historyFilter, statusOptions } from '../../employee-history/history-params'
import type { HistoryParams, HistoryStatusOption } from '../../employee-history/history-params'
import { employeeCsvName, employeeHistoryCsv } from '../csv'
import { useEmployeeHistory, useEmployeeSummary, useLatestRecord, useServerToday } from '../queries'
import { AccountBadge } from './AccountBadge'

const hhmm = (time: string) => time.slice(0, 5).replace(':', '.')
const none = <><span aria-hidden="true">—</span><span className="sr-only">Tidak ada</span></>

function statusBadge(day: AttendanceDay) {
  const [intent, icon]: [BadgeIntent, LucideIcon] = day.kind === 'RECORDED'
    ? day.record.status === 'HADIR' ? ['hadir', CircleCheck] : ['terlambat', ClockAlert]
    : day.kind === 'UNRECORDED' && day.status === 'BELUM_ABSEN' ? ['belum', Hourglass]
      : day.kind === 'UNRECORDED' ? ['tanpa-catatan', CalendarX2] : ['neutral', CalendarX2]
  return <Badge label={historyStatusLabel(day)} intent={intent} icon={icon} />
}

// The large 04D face: photo, initials or (no name yet) a line icon.
export function EmployeeFace({ name, src }: { name: string; src: string | null }) {
  return <span className="employee-face">
    {src || name.trim() ? <Avatar name={name} src={src} size="fill" decorative /> : <UserRound aria-hidden="true" />}
  </span>
}

export interface EmployeeDetailProps {
  employee: Employee | undefined; loading: boolean; missing: boolean
  error?: { message: string }; onRetry: () => void
}

// Detail Karyawan (04D viewEmployee): identity 46:54 (card with the NIK copy button, five work
// facts), "Ringkasan absensi" of the selected month (one strip of four cells, existing metrics)
// and "Riwayat absensi" (status filter, Ekspor CSV, S3A table and pagination). Read-only: no
// attendance changes and no evidence. The status filter changes the table only.
export function EmployeeDetail({ employee, loading, missing, error, onRetry }: EmployeeDetailProps) {
  const { api, onSessionEnd, retry: recheckSession } = useAuth()
  const serverToday = useServerToday()
  const today = serverToday.date
  // Without the server's today there is no month: its failure (and retry) shows in both sections.
  const monthError = today ? undefined : queryIssue(serverToday.error)
  const currentMonth = today ? monthOf(today) : null
  const firstMonth = employee ? monthOf(employee.eligibleFrom) : null
  const [picked, setPicked] = useState<Month | null>(null)
  const month = picked && currentMonth && firstMonth && picked <= currentMonth && picked >= firstMonth ? picked : currentMonth
  const months = useMemo(() => {
    const list: Month[] = []
    if (!currentMonth || !firstMonth) return list
    for (let value = currentMonth; list.length < 24 && value >= firstMonth; value = shiftMonth(value, -1)) list.push(value)
    return list
  }, [currentMonth, firstMonth])

  const [status, setStatus] = useState<HistoryStatusOption | ''>('')
  const [page, setPage] = useState(1)
  const params: HistoryParams = useMemo(() => ({ month, search: '', status, sort: 'terbaru', page }), [month, status, page])
  const id = employee?.id ?? null
  const summary = useEmployeeSummary(id, month)
  const filter = useMemo(() => (month ? historyFilter(month, params) : null), [month, params])
  const history = useEmployeeHistory(id, filter)
  const latest = useLatestRecord(id, currentMonth, employee?.eligibleFrom)
  const logs = history.data

  const [copyNote, setCopyNote] = useState('')
  const nikText = useRef<HTMLSpanElement>(null)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const exportRun = useRef<AbortController | null>(null)

  useEffect(() => onSessionEnd(() => { exportRun.current?.abort() }), [onSessionEnd])
  useEffect(() => () => exportRun.current?.abort(), [])
  useEffect(() => {
    if (!copyNote) return
    const timer = window.setTimeout(() => setCopyNote(''), 2400)
    return () => window.clearTimeout(timer)
  }, [copyNote])
  const unauthorized = [serverToday.error, summary.error, history.error, latest.error].some(isUnauthorized)
  useEffect(() => { if (unauthorized) recheckSession() }, [unauthorized, recheckSession])

  async function copyNik() {
    if (!employee) return
    try {
      await navigator.clipboard.writeText(employee.nik)
      setCopyNote('Tersalin')
    } catch {
      const node = nikText.current
      const selection = window.getSelection()
      if (node && selection) {
        const range = document.createRange()
        range.selectNodeContents(node)
        selection.removeAllRanges()
        selection.addRange(range)
      }
      setCopyNote('Salin teks terpilih')
    }
  }

  async function exportCsv() {
    if (!employee || !month || !logs?.totalItems || exportRun.current) return
    const controller = new AbortController()
    exportRun.current = controller
    setExporting(true)
    setExportError(null)
    try {
      const rows: AttendanceDay[] = []
      for (let next = 1; ; next++) {
        const result = await api.monitoring.employeeHistory(employee.id, historyFilter(month, params, next, HISTORY_EXPORT_PAGE_SIZE), { signal: controller.signal })
        rows.push(...result.items)
        if (rows.length >= result.totalItems || result.items.length === 0) break
      }
      if (!controller.signal.aborted) downloadCsv(employeeCsvName(employee.nik, month, status), employeeHistoryCsv(employee, rows))
    } catch (failure) {
      if (!controller.signal.aborted && !isAbortError(failure)) {
        if (isUnauthorized(failure)) recheckSession()
        setExportError(queryIssue(failure)?.message ?? 'Ekspor CSV gagal.')
      }
    } finally {
      if (exportRun.current === controller) {
        exportRun.current = null
        setExporting(false)
      }
    }
  }

  if (missing) return <p role="alert" className="employee-state">Data karyawan tidak ditemukan. Tutup panel lalu muat ulang daftar.</p>
  if (!employee) {
    return error && !loading
      ? <div role="alert" className="employee-state">
        <p>Detail karyawan belum dapat dimuat. {error.message}</p>
        <Button variant="secondary" icon={RefreshCw} onClick={onRetry}>Coba lagi</Button>
      </div>
      : <div className="employee-identity" aria-busy="true" aria-label="Memuat detail karyawan">
        <Skeleton variant="card" /><Skeleton variant="line" count={5} />
      </div>
  }

  const last = latest.data
  const facts: [LucideIcon, string, ReactNode][] = [
    [Building2, 'Divisi', employee.division.name],
    [UserRound, 'Peran', 'Karyawan'],
    [Clock3, 'Jam kerja', `${hhmm(attendanceRules.starts)}–${hhmm(attendanceRules.closes)} WIB`],
    [CalendarCheck, 'Absen terakhir', latest.isPending && !monthError ? <Skeleton variant="line" /> : last
      ? `${formatLocalDate(last.date, 'short')} · ${formatWibTime(last.checkedInAt, { seconds: false })} WIB` : latest.error || monthError ? none : 'Belum ada'],
    [MapPin, 'Lokasi terakhir', latest.isPending && !monthError ? <Skeleton variant="line" /> : last?.locationLabel ?? none],
  ]
  const result = summary.data
  const cells: [string, number | string | null | undefined][] = [
    ['Total absensi', result?.checkedIn], ['Tepat waktu', result?.onTime], ['Terlambat', result?.late],
    ['Ketepatan waktu', result ? result.punctualityPct === null ? null : formatPercent(result.punctualityPct) : undefined],
  ]
  const summaryError = result ? undefined : queryIssue(summary.error) ?? monthError
  const logsError = logs ? undefined : queryIssue(history.error) ?? monthError
  const retrySummary = () => { void (monthError ? serverToday.refetch() : summary.refetch()) }
  const retryLogs = () => { void (monthError ? serverToday.refetch() : history.refetch()) }

  const columns: DataTableColumn<AttendanceDay>[] = [
    { key: 'date', header: 'Tanggal', cell: day => formatLocalDate(day.date, 'short') },
    { key: 'time', header: 'Waktu absen', cell: day => (day.kind === 'RECORDED'
      ? <time dateTime={day.record.checkedInAt}>{formatWibTime(day.record.checkedInAt, { seconds: false })} WIB</time> : none) },
    { key: 'division', header: 'Divisi saat ini', cell: day => (day.kind === 'RECORDED' ? employee.division.name : none) },
    { key: 'place', header: 'Lokasi', cell: day => (day.kind === 'RECORDED' && day.record.locationLabel
      ? <span className="employee-with-icon"><MapPin aria-hidden="true" size={14} />{day.record.locationLabel}</span> : none) },
    { key: 'status', header: 'Status', cell: statusBadge },
  ]

  return <div className="employee-detail">
    <section className="employee-identity" aria-label="Profil karyawan">
      <div className="employee-identity__card">
        <div className="employee-identity__top">
          <EmployeeFace name={employee.name} src={employee.avatarUrl} />
          <AccountBadge employee={employee} />
        </div>
        <p className="employee-id">
          <span ref={nikText}>{employee.nik}</span>
          <button type="button" aria-label="Salin NIK" title="Salin NIK" onClick={() => { void copyNik() }}><Copy aria-hidden="true" /></button>
          <small role="status">{copyNote}</small>
        </p>
        <h3 className="employee-name">{employee.name}</h3>
        <p className="employee-mail">{employee.email}</p>
      </div>
      <dl className="employee-facts">
        {facts.map(([Icon, label, value]) => <div key={label}>
          <dt><Icon aria-hidden="true" />{label}</dt><dd>{value}</dd>
        </div>)}
      </dl>
    </section>

    <section className="employee-summary" aria-labelledby="employee-summary-title" aria-busy={summary.isFetching || undefined}>
      <div className="employee-section-line">
        <h3 id="employee-summary-title">Ringkasan absensi</h3>
        <label className="employee-control">
          <CalendarDays aria-hidden="true" />
          <span className="sr-only">Bulan ringkasan dan riwayat</span>
          <select value={month ?? ''} disabled={!month} onChange={event => { setPicked(event.target.value); setPage(1) }}>
            {months.map(value => <option key={value} value={value}>{formatMonth(value)}</option>)}
            {!month && <option value="">{monthError ? 'Bulan belum dimuat' : 'Memuat bulan…'}</option>}
          </select>
          <ChevronDown aria-hidden="true" />
        </label>
      </div>
      <dl className="employee-summary__cells">
        {cells.map(([label, value]) => <div key={label}>
          <dt>{label}</dt>
          <dd>{value === undefined ? summaryError ? none : <Skeleton variant="line" /> : value === null ? none : value}</dd>
        </div>)}
      </dl>
      {summaryError && <div role="alert" className="employee-inline-alert">
        <p>Ringkasan belum dapat dimuat. {summaryError.message}</p>
        <Button variant="secondary" size="sm" icon={RefreshCw} loading={monthError ? serverToday.isFetching : summary.isFetching} onClick={retrySummary}>Coba lagi</Button>
      </div>}
    </section>

    <section className="employee-logs" aria-labelledby="employee-logs-title">
      <div className="employee-section-line employee-logs__tools">
        <h3 id="employee-logs-title">Riwayat absensi{' '}
          <span className="employee-count" aria-live="polite">{logs ? logs.totalItems : '…'}<span className="sr-only"> hari</span></span>
        </h3>
        <div className="employee-logs__controls">
          <button type="button" className="employee-control employee-control--button" onClick={() => { void exportCsv() }}
            disabled={!logs?.totalItems || exporting} aria-busy={exporting || undefined}>
            {exporting ? <LoaderCircle aria-hidden="true" /> : <Download aria-hidden="true" />}Ekspor CSV
          </button>
          <label className="employee-control">
            <ListFilter aria-hidden="true" />
            <span className="sr-only">Filter status riwayat</span>
            <select value={status} onChange={event => {
              setStatus(statusOptions.find(option => option.value === event.target.value)?.value ?? '')
              setPage(1)
            }}>
              <option value="">Semua status</option>
              {statusOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
            <ChevronDown aria-hidden="true" />
          </label>
        </div>
      </div>
      {exportError && <p role="alert" className="employee-inline-alert">{exportError}</p>}
      {logsError
        ? <div role="alert" className="employee-state">
          <p>Riwayat absensi belum dapat dimuat. {logsError.message}</p>
          <Button variant="secondary" icon={RefreshCw} loading={monthError ? serverToday.isFetching : history.isFetching} onClick={retryLogs}>Coba lagi</Button>
        </div>
        : logs && logs.totalItems === 0
          ? <p className="employee-state">{status ? 'Tidak ada absensi dengan status ini.' : 'Belum ada absensi tercatat.'}</p>
          : <DataTable className="employee-logs__table" caption={`Riwayat absensi ${employee.name}${month ? `, ${formatMonth(month)}` : ''}`}
            columns={columns} rows={logs?.items} rowKey={day => day.date} loading={!logs}
            busy={history.isFetching && history.isPlaceholderData} skeletonRows={4} />}
      {logs && <Pagination label="Halaman riwayat absensi" unit="hari" page={logs.page} pageSize={logs.pageSize}
        totalItems={logs.totalItems} onPage={setPage} />}
    </section>
  </div>
}
