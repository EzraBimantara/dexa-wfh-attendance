// Master Karyawan URL state (?q=&division=&status=&sort=&page=): parsed defensively, anything
// unknown falls back to the default. The division is confirmed against the API's list by the page.
import type { EmployeeFilter } from '../../types'

export const EMPLOYEE_PAGE_SIZE = 10
export const SEARCH_MAX_LENGTH = 100

export const statusTabs = [
  { value: '', label: 'Semua' },
  { value: 'aktif', label: 'Aktif' },
  { value: 'nonaktif', label: 'Nonaktif' },
] as const
export type StatusTab = (typeof statusTabs)[number]['value']

export const sortOptions = [
  { value: 'terbaru', label: 'Terbaru' },
  { value: 'az', label: 'Nama A–Z' },
  { value: 'za', label: 'Nama Z–A' },
  { value: 'nik', label: 'NIK' },
] as const
export type EmployeeSort = (typeof sortOptions)[number]['value']

const sorts: Record<EmployeeSort, NonNullable<EmployeeFilter['sort']>> = {
  terbaru: { field: 'updatedAt', direction: 'desc' },
  az: { field: 'name', direction: 'asc' },
  za: { field: 'name', direction: 'desc' },
  nik: { field: 'nik', direction: 'asc' },
}

export interface EmployeeParams { search: string; division: string; status: StatusTab; sort: EmployeeSort; page: number }

const isStatus = (value: string | null): value is Exclude<StatusTab, ''> => value === 'aktif' || value === 'nonaktif'
const isSort = (value: string | null): value is EmployeeSort => sortOptions.some(option => option.value === value)

export function readEmployeeParams(params: URLSearchParams): EmployeeParams {
  const status = params.get('status')
  const sort = params.get('sort')
  const page = Number(params.get('page') ?? 1)
  return {
    search: (params.get('q') ?? '').trim().slice(0, SEARCH_MAX_LENGTH),
    division: (params.get('division') ?? '').trim().slice(0, 40),
    status: isStatus(status) ? status : '',
    sort: isSort(sort) ? sort : 'terbaru',
    page: Number.isInteger(page) && page >= 1 && page <= 1000 ? page : 1,
  }
}

// Reset (04D rotate-ccw) clears search, division and order; the status tab stays.
export const isFiltered = (params: EmployeeParams) => !!params.search || !!params.division || params.sort !== 'terbaru'

// One page of the table for the status tab, search, division and order.
export function employeeFilter(params: EmployeeParams, divisionId: string | undefined): EmployeeFilter {
  return {
    page: params.page, pageSize: EMPLOYEE_PAGE_SIZE, sort: sorts[params.sort],
    ...(params.search ? { search: params.search } : {}),
    ...(divisionId ? { divisionId } : {}),
    ...(params.status ? { active: params.status === 'aktif' } : {}),
  }
}

// Tab count: the server's total for one account state with the same search and division
// (never counted from the visible page).
export function countFilter(params: EmployeeParams, divisionId: string | undefined, status: Exclude<StatusTab, ''>): EmployeeFilter {
  return {
    page: 1, pageSize: 1, active: status === 'aktif',
    ...(params.search ? { search: params.search } : {}),
    ...(divisionId ? { divisionId } : {}),
  }
}
