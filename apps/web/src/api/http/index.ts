import type { ApiClient } from '../client'
import { ApiError } from '../errors'
import type {
  AttendanceDay, AttendanceRecord, AttendanceState, AttendanceSubmitInput, DashboardSummary, Division, Employee,
  EmployeeAttendanceSummary, EmployeeFilter, HistoryFilter, MonitoringDetailData, MonitoringFilter, MonitoringRow, Page,
  UpdateEmployeeInput,
} from '../../types'
import { createHttpSession } from './request'
import type { FetchLike } from './request'

// The 22 non-demo operations over the B1–B5 REST API (contract §5): Karyawan (B6A) and the HRD
// master and monitoring (B6B). Nothing falls back to the mock.

// B4 multipart field and header names → the fields the attendance form reads (submit-flow.ts).
const SUBMIT_FIELDS: Readonly<Record<string, string>> = {
  latitude: 'location.latitude', longitude: 'location.longitude', accuracyMeters: 'location.accuracyMeters',
  capturedAt: 'location.capturedAt', 'Idempotency-Key': 'idempotencyKey',
}
// B3 profilePhoto → photo, the field the mock reports to the profile photo dialog. The master form
// reads fields.profilePhoto itself, so employees.create/update keep the B3 field names.
const PROFILE_PHOTO_FIELDS: Readonly<Record<string, string>> = { profilePhoto: 'photo' }

function renameFields(error: unknown, names: Readonly<Record<string, string>>): unknown {
  if (!(error instanceof ApiError) || !error.fields) return error
  const fields: Record<string, string[]> = {}
  for (const [field, messages] of Object.entries(error.fields)) {
    const name = names[field] ?? field
    fields[name] = [...(fields[name] ?? []), ...messages]
  }
  return new ApiError(error.status, error.code, error.message, fields)
}

async function withFields<T>(names: Readonly<Record<string, string>>, run: () => Promise<T>): Promise<T> {
  try { return await run() } catch (error) { throw renameFields(error, names) }
}

// IDs are strings from the server (BIGINT); a path segment is always encoded.
const segment = (id: string) => encodeURIComponent(id)

// The location object travels unchanged, capturedAt included, so a retry repeats the exact payload
// of its idempotency key. String(0) is '0': zero coordinates and accuracy stay valid values.
function evidence({ photo, location }: AttendanceSubmitInput): FormData {
  const form = new FormData()
  form.append('photo', photo)
  form.append('latitude', String(location.latitude))
  form.append('longitude', String(location.longitude))
  form.append('accuracyMeters', String(location.accuracyMeters))
  form.append('capturedAt', location.capturedAt)
  return form
}

// HistoryFilter → B4 query (also the HRD employee history, contract #21): sort.field → sortBy and
// sort.direction → direction; unset filters are omitted.
function historyQuery(filter: HistoryFilter) {
  return {
    month: filter.month, page: filter.page, pageSize: filter.pageSize, search: filter.search, status: filter.status,
    sortBy: filter.sort?.field, direction: filter.sort?.direction,
  }
}

// EmployeeFilter → B3 query. An empty search or division is no filter; active=false is one.
function employeeQuery(filter: EmployeeFilter) {
  return {
    page: filter.page, pageSize: filter.pageSize, search: filter.search || undefined, divisionId: filter.divisionId || undefined,
    active: filter.active, sortBy: filter.sort?.field, direction: filter.sort?.direction,
  }
}

// MonitoringFilter → B5 query: the scope (date, division) and the table's search, status, order and page.
function monitoringQuery(filter: MonitoringFilter) {
  return {
    date: filter.date, divisionId: filter.divisionId || undefined, page: filter.page, pageSize: filter.pageSize,
    search: filter.search || undefined, status: filter.status, sortBy: filter.sort?.field, direction: filter.sort?.direction,
  }
}

// B3 multipart (contract §8): only the given fields (PATCH keeps the rest), active as "true" or
// "false" and the optional profilePhoto. Without a new photo the current avatar stays.
function employeeForm(input: UpdateEmployeeInput): FormData {
  const form = new FormData()
  for (const key of ['nik', 'name', 'email', 'divisionId'] as const) {
    const value = input[key]
    if (value !== undefined) form.append(key, value)
  }
  if (input.active !== undefined) form.append('active', input.active ? 'true' : 'false')
  if (input.profilePhoto) form.append('profilePhoto', input.profilePhoto)
  return form
}

export function createHttpClient(baseUrl: string, options: { fetch?: FetchLike } = {}): ApiClient {
  if (!URL.canParse(baseUrl)) throw new ApiError(422, 'INVALID_API_BASE_URL', 'Base URL tidak valid.')
  const url = new URL(baseUrl)
  if (url.search || url.hash) throw new ApiError(422, 'INVALID_API_BASE_URL', 'Base URL tidak boleh memuat query atau fragment.')
  const http = createHttpSession(url.href, options.fetch ?? ((input, init) => fetch(input, init)))
  return {
    auth: http.auth,
    employees: {
      divisions: opt => http.get<readonly Division[]>('/divisions', undefined, opt),
      list: (filter, opt) => http.get<Page<Employee>>('/employees', employeeQuery(filter), opt),
      detail: (id, opt) => http.get<Employee>(`/employees/${segment(id)}`, undefined, opt),
      create: (input, opt) => http.mutate<Employee>({ method: 'POST', path: '/employees', form: employeeForm(input), signal: opt?.signal }),
      update: (id, input, opt) =>
        http.mutate<Employee>({ method: 'PATCH', path: `/employees/${segment(id)}`, form: employeeForm(input), signal: opt?.signal }),
      // 204 without a body. Attendance history and evidence stay (soft delete).
      softDelete: (id, opt) => http.mutate<undefined>({ method: 'DELETE', path: `/employees/${segment(id)}`, signal: opt?.signal }),
      self: opt => http.get<Employee>('/employees/me', undefined, opt),
      updateOwnPhoto: (file, opt) => withFields(PROFILE_PHOTO_FIELDS, () => {
        const form = new FormData()
        form.append('profilePhoto', file)
        return http.mutate<Employee>({ method: 'PUT', path: '/employees/me/photo', form, signal: opt?.signal })
      }),
    },
    attendance: {
      state: opt => http.get<AttendanceState>('/attendance/state', undefined, opt),
      calendar: (month, opt) => http.get<readonly AttendanceDay[]>('/attendance/calendar', { month }, opt),
      history: (filter, opt) => http.get<Page<AttendanceDay>>('/attendance/history', historyQuery(filter), opt),
      receipt: (id, opt) => http.get<AttendanceRecord>(`/attendance/${segment(id)}/receipt`, undefined, opt),
      // A replay of the same key answers 201 with the original record; Idempotency-Replayed is metadata only.
      submit: (input, opt) => withFields(SUBMIT_FIELDS, () => http.mutate<AttendanceRecord>({
        method: 'POST', path: '/attendance', form: evidence(input),
        headers: { 'Idempotency-Key': input.idempotencyKey }, signal: opt?.signal,
      })),
    },
    monitoring: {
      // Without a date the server's WIB today is used and echoed in DashboardSummary.date.
      summary: (scope, opt) =>
        http.get<DashboardSummary>('/monitoring/summary', { date: scope.date, divisionId: scope.divisionId || undefined }, opt),
      list: (filter, opt) => http.get<Page<MonitoringRow>>('/monitoring', monitoringQuery(filter), opt),
      detail: (id, opt) => http.get<MonitoringDetailData>(`/monitoring/${segment(id)}`, undefined, opt),
      // Authenticated Blob, fetched only for an open detail with photoAvailable (MonitoringDetail).
      photo: (id, opt) => http.blob(`/monitoring/${segment(id)}/photo`, opt),
      employeeHistory: (employeeId, filter, opt) =>
        http.get<Page<AttendanceDay>>(`/monitoring/employees/${segment(employeeId)}/history`, historyQuery(filter), opt),
      employeeSummary: (employeeId, month, opt) =>
        http.get<EmployeeAttendanceSummary>(`/monitoring/employees/${segment(employeeId)}/summary`, { month }, opt),
    },
  }
}
