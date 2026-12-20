import type { ApiClient } from '../client'
import type { Employee, EmployeeFilter, LocalDate } from '../../types'
import { paginate } from '../../lib/attendance/history'
import { addDays, instantMs, wibParts } from '../../lib/date-time/wib'
import { employeeFieldsSchema, employeeFilterSchema, employeeMessages } from '../employee-schema'
import { ApiError } from '../errors'
import { clone, contextGuard, prepareProfilePhoto, recordOf, storeProfilePhoto } from './attendance'
import type { MockRuntime, Snapshot } from './attendance'
import { OFFICE_EMAIL_DOMAIN } from './schema'
import type { Dataset } from './schema'
import { admin } from './seed'

// Master Karyawan (S4), HRD only: the transport rejects other roles before any lookup.
// Attendance records and evidence are never touched here. History follows employeeId, so a
// new NIK or division keeps every record; a soft delete only hides the employee from the list.

type Row = Dataset['employees'][number]
type Sort = NonNullable<EmployeeFilter['sort']>
const DEFAULT_SORT: Sort = { field: 'updatedAt', direction: 'desc' }
const collator = new Intl.Collator('id-ID', { numeric: true, sensitivity: 'base' })

function fieldErrors(issues: readonly { path: readonly PropertyKey[]; message: string }[]): Record<string, string[]> {
  const fields: Record<string, string[]> = {}
  for (const issue of issues) (fields[issue.path.map(String).join('.') || 'input'] ??= []).push(issue.message)
  return fields
}

const notFound = () => new ApiError(404, 'EMPLOYEE_NOT_FOUND', 'Karyawan tidak ditemukan.')

// Terbaru (updatedAt), name or NIK with numeric collation (EMP-2 before EMP-10); NIK, then id,
// break ties so pages never overlap.
function compare(sort: Sort) {
  const sign = sort.direction === 'asc' ? 1 : -1
  return (a: Row, b: Row): number => (sort.field === 'updatedAt'
    ? sign * (instantMs(a.updatedAt) - instantMs(b.updatedAt))
    : sign * collator.compare(a[sort.field], b[sort.field]))
    || collator.compare(a.nik, b.nik) || a.id.localeCompare(b.id)
}

// Active intervals are whole WIB days [from, to). Closing keeps today when it already has a
// record, so a deactivation or soft delete never hides an attendance that happened.
function closeInterval(dataset: Dataset, employeeId: string, today: LocalDate): void {
  const open = dataset.activeIntervals.find(row => row.employeeId === employeeId && row.to === null)
  if (open) open.to = recordOf(dataset, employeeId, today) ? addDays(today, 1) : today
}

// Reactivation continues an interval that ended today or later (a same-day switch), otherwise
// a new interval starts today. Days in between stay outside the roster.
function openInterval(dataset: Dataset, employeeId: string, today: LocalDate): void {
  const own = dataset.activeIntervals.filter(row => row.employeeId === employeeId)
  if (own.some(row => row.to === null)) return
  const last = own.reduce<(typeof own)[number] | undefined>((latest, row) => (!latest || row.from > latest.from ? row : latest), undefined)
  if (last?.to && last.to >= today) last.to = null
  else dataset.activeIntervals.push({ employeeId, from: today, to: null })
}

function nextId(dataset: Dataset): string {
  let next = dataset.employees.length + 1
  while (dataset.employees.some(row => row.id === `emp-${next}`)) next++
  return `emp-${next}`
}

export function createMockEmployees(runtime: MockRuntime): Pick<ApiClient['employees'], 'list' | 'detail' | 'create' | 'update' | 'softDelete'> {
  const { snapshot, assertCurrent } = contextGuard(runtime)

  // The API view: the in-memory profile photo of this tab replaces the persisted null avatar.
  function view(snap: Snapshot, row: Row): Employee {
    const photo = runtime.store.profilePhotos.get(snap.scenario)?.get(row.id)
    return { ...clone(row), avatarUrl: photo ?? row.avatarUrl }
  }

  // Soft-deleted employees stay readable (Detail Karyawan from Monitoring) but not editable.
  function find(snap: Snapshot, id: unknown, options: { deleted?: boolean } = {}): Row {
    const row = typeof id === 'string' ? snap.dataset.employees.find(item => item.id === id) : undefined
    if (!row || (row.deletedAt && !options.deleted)) throw notFound()
    return row
  }

  function divisionOf(snap: Snapshot, id: string) {
    const division = snap.dataset.divisions.find(item => item.id === id)
    if (!division) throw new ApiError(422, 'INVALID_DIVISION', 'Divisi tidak ditemukan.', { divisionId: [employeeMessages.division] })
    return division
  }

  function checkDomain(email: string): void {
    if (!email.endsWith(OFFICE_EMAIL_DOMAIN)) {
      const message = `Gunakan email kantor berakhiran ${OFFICE_EMAIL_DOMAIN}.`
      throw new ApiError(422, 'VALIDATION_ERROR', message, { email: [message] })
    }
  }

  // NIK and email are unique over every employee, soft-deleted ones included, and the email also
  // against the HRD account. The employee being edited is ignored, so saving its own NIK and
  // email again is not a conflict. The whole dataset is checked, never one page.
  function assertUnique(snap: Snapshot, values: { nik?: string; email?: string }, self?: string): void {
    const others = snap.dataset.employees.filter(row => row.id !== self)
    const fields: Record<string, string[]> = {}
    if (values.nik && others.some(row => row.nik.toUpperCase() === values.nik)) fields.nik = [employeeMessages.nikTaken]
    if (values.email && (values.email === admin.email.toLowerCase() || others.some(row => row.email.toLowerCase() === values.email))) {
      fields.email = [employeeMessages.emailTaken]
    }
    if (!fields.nik && !fields.email) return
    const message = fields.nik && fields.email ? 'NIK dan email sudah digunakan.' : fields.nik ? 'NIK sudah terdaftar.' : 'Email sudah digunakan.'
    throw new ApiError(409, 'EMPLOYEE_CONFLICT', message, fields)
  }

  // Writes run synchronously after the last await; a failed save restores the previous state.
  function commit(snap: Snapshot, change: (dataset: Dataset) => void): void {
    const before = { employees: clone(snap.dataset.employees), activeIntervals: clone(snap.dataset.activeIntervals) }
    change(snap.dataset)
    try { runtime.store.save(snap.dataset) } catch {
      snap.dataset.employees = before.employees
      snap.dataset.activeIntervals = before.activeIntervals
      throw new ApiError(500, 'STORE_WRITE_FAILED', 'Data karyawan belum tersimpan. Silakan coba lagi.')
    }
  }

  return {
    // Scope (not deleted, division, account status) → search name/NIK/email → sort → page.
    list: (filter, opt) => {
      const snap = snapshot()
      return runtime.transport.request(user => {
        assertCurrent(snap, user)
        const parsed = employeeFilterSchema.safeParse(filter)
        if (!parsed.success) throw new ApiError(422, 'VALIDATION_ERROR', 'Filter karyawan tidak valid.', fieldErrors(parsed.error.issues))
        const { divisionId, active, page, pageSize } = parsed.data
        if (divisionId) divisionOf(snap, divisionId)
        const search = parsed.data.search?.trim().toLocaleLowerCase('id-ID') ?? ''
        const rows = snap.dataset.employees.filter(row => !row.deletedAt
          && (!divisionId || row.division.id === divisionId)
          && (active === undefined || row.active === active)
          && (!search || [row.name, row.nik, row.email].some(value => value.toLocaleLowerCase('id-ID').includes(search))))
        return paginate(rows.sort(compare(parsed.data.sort ?? DEFAULT_SORT)).map(row => view(snap, row)), page, pageSize)
      }, { role: 'ADMIN_HRD', opt })
    },

    detail: (id, opt) => {
      const snap = snapshot()
      return runtime.transport.request(user => {
        assertCurrent(snap, user)
        return view(snap, find(snap, id, { deleted: true }))
      }, { role: 'ADMIN_HRD', opt })
    },

    // A new employee counts from today (eligibleFrom), never on earlier working days.
    create: (input, opt) => {
      const snap = snapshot()
      return runtime.transport.request(async user => {
        const parsed = employeeFieldsSchema.safeParse(input)
        if (!parsed.success) throw new ApiError(422, 'VALIDATION_ERROR', 'Data karyawan belum valid.', fieldErrors(parsed.error.issues))
        const photo = input?.profilePhoto === undefined ? null : await prepareProfilePhoto(input.profilePhoto)
        // ---- No await below: the checks and the write cannot interleave with another request. ----
        assertCurrent(snap, user)
        const values = parsed.data
        checkDomain(values.email)
        const division = divisionOf(snap, values.divisionId)
        assertUnique(snap, values)
        const now = runtime.now()
        const today = wibParts(now).date
        const row: Row = {
          id: nextId(snap.dataset), nik: values.nik, name: values.name, email: values.email,
          divisionId: division.id, division: clone(division), active: values.active, avatarUrl: null, city: null,
          eligibleFrom: today, createdAt: now, updatedAt: now, deletedAt: null,
        }
        commit(snap, dataset => {
          dataset.employees.push(row)
          if (row.active) dataset.activeIntervals.push({ employeeId: row.id, from: today, to: null })
        })
        if (photo) storeProfilePhoto(runtime, snap.scenario, row.id, photo)
        return view(snap, row)
      }, { role: 'ADMIN_HRD', opt })
    },

    // PATCH: at least one field or a new photo. Switching the account opens or closes the active
    // interval; login checks the active flag and deletedAt on every request.
    update: (id, input, opt) => {
      const snap = snapshot()
      return runtime.transport.request(async user => {
        const parsed = employeeFieldsSchema.partial().safeParse(input)
        if (!parsed.success) throw new ApiError(422, 'VALIDATION_ERROR', 'Data karyawan belum valid.', fieldErrors(parsed.error.issues))
        const values = parsed.data
        const photo = input?.profilePhoto === undefined ? null : await prepareProfilePhoto(input.profilePhoto)
        if (!photo && Object.values(values).every(value => value === undefined)) {
          throw new ApiError(422, 'VALIDATION_ERROR', 'Tidak ada perubahan yang dikirim.')
        }
        assertCurrent(snap, user)
        const row = find(snap, id)
        if (values.email !== undefined) checkDomain(values.email)
        const division = values.divisionId === undefined ? null : divisionOf(snap, values.divisionId)
        assertUnique(snap, values, row.id)
        const now = runtime.now()
        const today = wibParts(now).date
        commit(snap, dataset => {
          if (values.name !== undefined) row.name = values.name
          if (values.nik !== undefined) row.nik = values.nik
          if (values.email !== undefined) row.email = values.email
          if (division) { row.divisionId = division.id; row.division = clone(division) }
          if (values.active !== undefined && values.active !== row.active) {
            row.active = values.active
            if (values.active) openInterval(dataset, row.id, today)
            else closeInterval(dataset, row.id, today)
          }
          row.updatedAt = now
        })
        if (photo) storeProfilePhoto(runtime, snap.scenario, row.id, photo)
        return view(snap, row)
      }, { role: 'ADMIN_HRD', opt })
    },

    // Soft delete: deletedAt, account off, interval closed. Records, evidence and the history
    // stay; the employee disappears from the list and can no longer sign in.
    softDelete: (id, opt) => {
      const snap = snapshot()
      return runtime.transport.request(user => {
        assertCurrent(snap, user)
        const row = find(snap, id)
        const now = runtime.now()
        commit(snap, dataset => {
          row.deletedAt = now
          row.active = false
          row.updatedAt = now
          closeInterval(dataset, row.id, wibParts(now).date)
        })
      }, { role: 'ADMIN_HRD', opt })
    },
  }
}
