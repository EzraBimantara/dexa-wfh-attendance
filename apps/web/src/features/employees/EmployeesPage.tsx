import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  ArrowDownUp, Building2, ChevronDown, Eye, Pencil, RefreshCw, RotateCcw, Search, Trash2, UserRoundPlus,
} from 'lucide-react'
import dekaRest from '../../assets/mascot/deka-rest.webp'
import { PageHeader } from '../../components/layout/PageHeader'
import { Avatar } from '../../components/ui/Avatar'
import { Badge } from '../../components/ui/Badge'
import { divisionIcons } from '../../components/ui/division-icons'
import { Button } from '../../components/ui/Button'
import { DataTable } from '../../components/ui/DataTable'
import type { DataTableColumn } from '../../components/ui/DataTable'
import { Overlay } from '../../components/ui/Overlay'
import { Pagination } from '../../components/ui/Pagination'
import { privateRoutes } from '../../routes/permissions'
import type { Employee } from '../../types'
import { useAuth } from '../auth/auth-context'
import { isUnauthorized, queryIssue } from '../attendance/query-issue'
import { useDivisions } from '../monitoring/queries'
import { AccountBadge, Notice } from './components/AccountBadge'
import { EmployeePanel } from './components/EmployeePanel'
import type { PanelRequest } from './components/EmployeePanel'
import {
  countFilter, EMPLOYEE_PAGE_SIZE, employeeFilter, isFiltered, readEmployeeParams, SEARCH_MAX_LENGTH, sortOptions, statusTabs,
} from './employee-params'
import type { EmployeeParams } from './employee-params'
import { useEmployeeActions, useEmployeeList } from './queries'
import { useNotice } from './use-notice'
import './employees.css'

const route = privateRoutes.find(item => item.path === '/admin/employees')
type ParamKey = 'q' | 'division' | 'status' | 'sort' | 'page'

// Master Karyawan (04D "Master Karyawan"): header with Tambah Karyawan, status tabs with server
// counts, search/division/order in the URL, a 10-row table (stacked rows on narrow screens) and
// one employee panel for Detail, Tambah and Ubah. Hapus is a soft delete after a confirmation
// that names the employee and the impact; attendance history stays.
export function EmployeesPage() {
  const { onSessionEnd, retry: recheckSession } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const params = useMemo(() => readEmployeeParams(searchParams), [searchParams])

  const divisions = useDivisions()
  // A division from the URL counts once the division list confirms it; otherwise Semua divisi.
  const divisionsSettled = !params.division || !divisions.isPending
  const division = params.division ? divisions.data?.find(item => item.id === params.division) : undefined
  const divisionId = division?.id

  const filter = useMemo(() => (divisionsSettled ? employeeFilter(params, divisionId) : null), [divisionsSettled, params, divisionId])
  const list = useEmployeeList(filter)
  const page = list.data
  const activeFilter = useMemo(() => (divisionsSettled ? countFilter(params, divisionId, 'aktif') : null), [divisionsSettled, params, divisionId])
  const inactiveFilter = useMemo(() => (divisionsSettled ? countFilter(params, divisionId, 'nonaktif') : null), [divisionsSettled, params, divisionId])
  const activeCount = useEmployeeList(activeFilter, 'count')
  const inactiveCount = useEmployeeList(inactiveFilter, 'count')
  const active = activeCount.data?.totalItems
  const inactive = inactiveCount.data?.totalItems
  const counts: Record<EmployeeParams['status'], number | undefined> = {
    '': active !== undefined && inactive !== undefined ? active + inactive : undefined, aktif: active, nonaktif: inactive,
  }

  const [panel, setPanel] = useState<PanelRequest | null>(null)
  const [removing, setRemoving] = useState<Employee | null>(null)
  const [removeError, setRemoveError] = useState<string | null>(null)
  const actions = useEmployeeActions()
  const { notice, notify } = useNotice()

  useEffect(() => onSessionEnd(() => { setPanel(null); setRemoving(null) }), [onSessionEnd])
  const unauthorized = [divisions.error, list.error, activeCount.error, inactiveCount.error].some(isUnauthorized)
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

  // An unknown division falls back to Semua divisi; a page past the end to the last page.
  const unknownDivision = !!params.division && divisions.isSuccess && !division
  useEffect(() => { if (unknownDivision) update({ division: null, page: null }) }, [unknownDivision, update])
  const clampedPage = page && !list.isPlaceholderData && page.page !== params.page ? page.page : null
  useEffect(() => { if (clampedPage) update({ page: clampedPage > 1 ? String(clampedPage) : null }) }, [clampedPage, update])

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

  const reset = () => { setDraft(''); update({ q: null, division: null, sort: null, page: null }) }
  // After Tambah the new employee must be visible: every filter goes back to its default.
  const showNewest = () => { setDraft(''); update({ q: null, division: null, status: null, sort: null, page: null }) }

  async function confirmRemove() {
    if (!removing) return
    setRemoveError(null)
    const outcome = await actions.remove(removing.id)
    if (!outcome) return
    if (outcome.ok) {
      notify(`${removing.name} dihapus dari daftar karyawan.`)
      setRemoving(null)
    } else setRemoveError(queryIssue(outcome.error)?.message ?? 'Karyawan belum dapat dihapus.')
  }

  const tableError = page ? undefined : queryIssue(list.error ?? divisions.error)
  const filtered = isFiltered(params) || !!draft.trim()
  const columns: DataTableColumn<Employee>[] = [
    { key: 'person', header: 'Karyawan', cell: row => <button type="button" className="employee-person" aria-haspopup="dialog"
      onClick={() => setPanel({ mode: 'detail', id: row.id, employee: row })}>
      <Avatar name={row.name} src={row.avatarUrl} decorative />
      <span className="employee-person__copy"><span>{row.name}</span><small>{row.nik}</small></span>
    </button> },
    { key: 'division', header: 'Divisi', cell: row => <Badge label={row.division.name} intent="division"
      division={row.division.code} icon={divisionIcons[row.division.code]} /> },
    { key: 'email', header: 'Email kantor', cell: row => <span className="employee-mail-cell" title={row.email}>{row.email}</span> },
    { key: 'status', header: 'Status akun', cell: row => <AccountBadge employee={row} /> },
    { key: 'actions', header: 'Aksi', cell: row => <div className="employee-actions">
      <button type="button" className="employee-view" aria-haspopup="dialog" aria-label={`Detail ${row.name}`}
        onClick={() => setPanel({ mode: 'detail', id: row.id, employee: row })}><Eye aria-hidden="true" />Detail</button>
      <button type="button" className="employee-icon" aria-haspopup="dialog" aria-label={`Ubah ${row.name}`} title="Ubah"
        onClick={() => setPanel({ mode: 'edit', id: row.id, employee: row })}><Pencil aria-hidden="true" /></button>
      <button type="button" className="employee-icon employee-icon--remove" aria-haspopup="dialog" aria-label={`Hapus ${row.name}`} title="Hapus"
        onClick={() => { setRemoveError(null); setRemoving(row) }}><Trash2 aria-hidden="true" /></button>
    </div> },
  ]

  return <div className="employee-master">
    <PageHeader title={route?.title ?? 'Master Karyawan'} subtitle={route?.subtitle}
      actions={<Button icon={UserRoundPlus} onClick={() => setPanel({ mode: 'create' })}>Tambah Karyawan</Button>} />

    <section className="employee-directory" aria-label="Daftar karyawan">
      <div className="employee-directory__tools">
        <div className="employee-tabs" role="group" aria-label="Status akun">
          {statusTabs.map(tab => <button key={tab.value || 'semua'} type="button" aria-pressed={params.status === tab.value}
            onClick={() => update({ status: tab.value || null, page: null })}>
            {tab.label}<span aria-hidden={counts[tab.value] === undefined || undefined}>{counts[tab.value] ?? '…'}</span>
          </button>)}
        </div>
        <div className="employee-search" role="search" aria-label="Cari, filter, dan urutkan karyawan">
          <label className="employee-control employee-search__find">
            <Search aria-hidden="true" />
            <input type="search" value={draft} maxLength={SEARCH_MAX_LENGTH} placeholder="Cari nama, NIK, atau email"
              aria-label="Cari nama, NIK, atau email" onChange={event => setDraft(event.target.value)} />
          </label>
          <label className="employee-control employee-search__team">
            <Building2 aria-hidden="true" />
            <span className="sr-only">Divisi</span>
            <select value={divisionId ?? ''} disabled={divisions.isPending} onChange={event => update({ division: event.target.value || null, page: null })}>
              <option value="">Semua divisi</option>
              {divisions.data?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <ChevronDown aria-hidden="true" />
          </label>
          <label className="employee-control employee-search__order">
            <ArrowDownUp aria-hidden="true" />
            <span className="sr-only">Urutkan karyawan</span>
            <select value={params.sort} onChange={event => {
              const value = sortOptions.find(option => option.value === event.target.value)?.value ?? 'terbaru'
              update({ sort: value === 'terbaru' ? null : value, page: null })
            }}>
              {sortOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
            <ChevronDown aria-hidden="true" />
          </label>
          <button type="button" className="employee-control employee-search__reset" onClick={reset} disabled={!filtered}
            aria-label="Reset filter karyawan" title="Reset filter karyawan"><RotateCcw aria-hidden="true" /></button>
        </div>
      </div>

      {tableError
        ? <div className="employee-state" role="alert">
          <p><b>Daftar karyawan belum dapat dimuat.</b> {tableError.message}</p>
          <Button variant="secondary" icon={RefreshCw} loading={list.isFetching || divisions.isFetching}
            onClick={() => { void (divisions.error ? divisions.refetch() : list.refetch()) }}>Coba lagi</Button>
        </div>
        : page && page.totalItems === 0
          ? <div className="employee-state employee-state--empty">
            <img src={dekaRest} alt="" width={84} height={84} />
            {filtered || params.status
              ? <><h2>Karyawan tidak ditemukan</h2><p>Coba kata kunci lain atau hapus filter.</p>
                <Button variant="secondary" onClick={() => { setDraft(''); update({ q: null, division: null, status: null, sort: null, page: null }) }}>Reset filter</Button></>
              : <><h2>Belum ada karyawan</h2><p>Tambahkan karyawan pertama untuk mulai mencatat absensi.</p></>}
          </div>
          : <div className="employee-directory__scroll">
            <DataTable className="employee-table" caption="Daftar karyawan" columns={columns} rows={page?.items}
              rowKey={row => row.id} loading={!page} busy={list.isFetching && list.isPlaceholderData} skeletonRows={EMPLOYEE_PAGE_SIZE / 2} />
          </div>}
      {page && <Pagination label="Halaman daftar karyawan" unit="karyawan" page={page.page} pageSize={page.pageSize}
        totalItems={page.totalItems} onPage={next => update({ page: next > 1 ? String(next) : null })} />}
    </section>

    {panel && <EmployeePanel request={panel} onClose={() => setPanel(null)} onNotice={notify} onCreated={showNewest} />}
    {removing && <Overlay open title="Hapus karyawan?" onClose={() => setRemoving(null)} busy={actions.busy} size="md" layout="sectioned"
      footer={<>
        <Button variant="secondary" onClick={() => setRemoving(null)} disabled={actions.busy} autoFocus>Batal</Button>
        <Button variant="danger" icon={Trash2} loading={actions.busy} onClick={() => { void confirmRemove() }}>Hapus Karyawan</Button>
      </>}>
      <div className="employee-remove">
        <p><b>{removing.name}</b> ({removing.nik}) akan dihapus dari daftar karyawan dan akunnya dinonaktifkan, sehingga tidak dapat masuk atau mencatat absensi.</p>
        <p>Riwayat absensi dan foto bukti tetap tersimpan dan masih dapat dilihat di Monitoring. NIK dan email ini tidak dapat dipakai lagi.</p>
        {removeError && <p role="alert" className="employee-inline-alert">{removeError}</p>}
      </div>
    </Overlay>}
    <Notice notice={notice} />
  </div>
}
