// Monitoring URL state (?date=&division=&q=&status=&sort=&page=), parsed defensively: anything
// unknown falls back to the default. Without ?date the server's WIB today applies; the server
// also checks the date range and the division against its data.
import { statusLabels } from '../../lib/attendance/labels'
import { assertLocalDate } from '../../lib/date-time/wib'
import type { AttendanceStatus, LocalDate, MonitoringFilter } from '../../types'

export const MONITORING_PAGE_SIZE = 10
export const MONITORING_EXPORT_PAGE_SIZE = 100
export const SEARCH_MAX_LENGTH = 100

const statuses = ['HADIR', 'TERLAMBAT', 'BELUM_ABSEN', 'TANPA_CATATAN'] as const satisfies readonly AttendanceStatus[]
export const statusOptions = statuses.map(value => ({ value, label: statusLabels[value] }))

export const sortOptions = [
  { value: 'terbaru', label: 'Absen terbaru' },
  { value: 'terawal', label: 'Absen terawal' },
] as const
export type MonitoringSort = (typeof sortOptions)[number]['value']

export interface MonitoringParams {
  date: LocalDate | null; division: string | null; search: string
  status: AttendanceStatus | ''; sort: MonitoringSort; page: number
}

const isDate = (value: string | null): value is LocalDate => {
  if (!value) return false
  try { assertLocalDate(value); return true } catch { return false }
}
const isStatus = (value: string | null): value is AttendanceStatus => statuses.some(status => status === value)
const isSort = (value: string | null): value is MonitoringSort => sortOptions.some(option => option.value === value)

export function readMonitoringParams(params: URLSearchParams): MonitoringParams {
  const date = params.get('date')
  const division = params.get('division')
  const status = params.get('status')
  const sort = params.get('sort')
  const page = Number(params.get('page') ?? 1)
  return {
    date: isDate(date) ? date : null,
    division: division && /^[A-Za-z0-9_-]{1,40}$/.test(division) ? division : null,
    search: (params.get('q') ?? '').trim().slice(0, SEARCH_MAX_LENGTH),
    status: isStatus(status) ? status : '',
    sort: isSort(sort) ? sort : 'terbaru',
    page: Number.isInteger(page) && page >= 1 && page <= 1000 ? page : 1,
  }
}

// Table-only filters (search, status, order). Date and division are global and survive a reset.
export const isTableFiltered = (params: MonitoringParams) => !!params.search || !!params.status || params.sort !== 'terbaru'

// The same filter serves the table (one page) and the export (every page, large page size).
export function monitoringFilter(date: LocalDate, divisionId: string | undefined, params: MonitoringParams,
  page = params.page, pageSize = MONITORING_PAGE_SIZE): MonitoringFilter {
  return {
    date, page, pageSize,
    sort: { field: 'checkedInAt', direction: params.sort === 'terawal' ? 'asc' : 'desc' },
    ...(divisionId ? { divisionId } : {}),
    ...(params.search ? { search: params.search } : {}),
    ...(params.status ? { status: params.status } : {}),
  }
}
