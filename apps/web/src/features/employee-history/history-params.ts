// Riwayat URL state (?month=&q=&status=&sort=&page=): parsed defensively, anything unknown
// falls back to the default. The month itself is range-checked by the page (eligibleFrom to
// the current server month).
import { HISTORY_PAGE_SIZE } from '../../lib/attendance/history'
import type { HistoryFilter, Month } from '../../types'
import { isMonth } from '../attendance/clock-sync'

export const statusOptions = [
  { value: 'HADIR', label: 'Tepat waktu' },
  { value: 'TERLAMBAT', label: 'Terlambat' },
  { value: 'TANPA_CATATAN', label: 'Tidak ada catatan' },
] as const
export type HistoryStatusOption = (typeof statusOptions)[number]['value']

export const sortOptions = [
  { value: 'terbaru', label: 'Terbaru' },
  { value: 'terlama', label: 'Terlama' },
  { value: 'terlambat', label: 'Paling terlambat' },
] as const
export type HistorySort = (typeof sortOptions)[number]['value']

const sorts: Record<HistorySort, NonNullable<HistoryFilter['sort']>> = {
  terbaru: { field: 'date', direction: 'desc' },
  terlama: { field: 'date', direction: 'asc' },
  terlambat: { field: 'lateMinutes', direction: 'desc' },
}

export const SEARCH_MAX_LENGTH = 100

export interface HistoryParams {
  month: Month | null; search: string; status: HistoryStatusOption | ''; sort: HistorySort; page: number
}

const isStatus = (value: string | null): value is HistoryStatusOption => statusOptions.some(option => option.value === value)
const isSort = (value: string | null): value is HistorySort => sortOptions.some(option => option.value === value)

export function readHistoryParams(params: URLSearchParams): HistoryParams {
  const month = params.get('month')
  const status = params.get('status')
  const sort = params.get('sort')
  const page = Number(params.get('page') ?? 1)
  return {
    month: isMonth(month) ? month : null,
    search: (params.get('q') ?? '').trim().slice(0, SEARCH_MAX_LENGTH),
    status: isStatus(status) ? status : '',
    sort: isSort(sort) ? sort : 'terbaru',
    page: Number.isInteger(page) && page >= 1 && page <= 1000 ? page : 1,
  }
}

export const isFiltered = (params: HistoryParams) => !!params.search || !!params.status || params.sort !== 'terbaru'

// The same filter serves the table (one page) and the export (page 1, large page size).
export function historyFilter(month: Month, params: HistoryParams, page = params.page, pageSize = HISTORY_PAGE_SIZE): HistoryFilter {
  return {
    month, page, pageSize, sort: sorts[params.sort],
    ...(params.search ? { search: params.search } : {}),
    ...(params.status ? { status: params.status } : {}),
  }
}
