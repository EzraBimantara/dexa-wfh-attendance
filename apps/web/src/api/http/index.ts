import type { ApiClient } from '../client'
import { deferredClient } from '../deferred-client'
import { ApiError } from '../errors'
import type {
  AttendanceDay, AttendanceRecord, AttendanceState, AttendanceSubmitInput, Employee, HistoryFilter, Page,
} from '../../types'
import { createHttpSession } from './request'
import type { FetchLike } from './request'

// B6A: the ten Karyawan operations over the B1–B5 REST API (contract §5 #1–3, #6–7, #12–16, §7–§8).
// The HRD master and monitoring stay explicit 501s until B6B; nothing falls back to the mock.

// B4 multipart field and header names → the fields the attendance form reads (submit-flow.ts).
const SUBMIT_FIELDS: Readonly<Record<string, string>> = {
  latitude: 'location.latitude', longitude: 'location.longitude', accuracyMeters: 'location.accuracyMeters',
  capturedAt: 'location.capturedAt', 'Idempotency-Key': 'idempotencyKey',
}
// B3 profilePhoto → photo, the field the mock reports to the profile photo dialog.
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

// HistoryFilter → B4 query: sort.field → sortBy and sort.direction → direction; unset filters are omitted.
function historyQuery(filter: HistoryFilter) {
  return {
    month: filter.month, page: filter.page, pageSize: filter.pageSize, search: filter.search, status: filter.status,
    sortBy: filter.sort?.field, direction: filter.sort?.direction,
  }
}

export function createHttpClient(baseUrl: string, options: { fetch?: FetchLike } = {}): ApiClient {
  if (!URL.canParse(baseUrl)) throw new ApiError(422, 'INVALID_API_BASE_URL', 'Base URL tidak valid.')
  const url = new URL(baseUrl)
  if (url.search || url.hash) throw new ApiError(422, 'INVALID_API_BASE_URL', 'Base URL tidak boleh memuat query atau fragment.')
  const http = createHttpSession(url.href, options.fetch ?? ((input, init) => fetch(input, init)))
  const pending = deferredClient()
  return {
    auth: http.auth,
    employees: {
      ...pending.employees,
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
      receipt: (id, opt) => http.get<AttendanceRecord>(`/attendance/${encodeURIComponent(id)}/receipt`, undefined, opt),
      // A replay of the same key answers 201 with the original record; Idempotency-Replayed is metadata only.
      submit: (input, opt) => withFields(SUBMIT_FIELDS, () => http.mutate<AttendanceRecord>({
        method: 'POST', path: '/attendance', form: evidence(input),
        headers: { 'Idempotency-Key': input.idempotencyKey }, signal: opt?.signal,
      })),
    },
    monitoring: pending.monitoring,
  }
}
