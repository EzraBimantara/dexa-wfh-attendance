import { ApiException } from '../common/errors'
import { hashPassword } from '../common/password'
import { avatarUrl } from './photo'

/** DTO B0 §6, sama dengan apps/web/src/types/employee.ts. */
export interface Division { readonly id: string; readonly code: string; readonly name: string }
export interface Employee {
  readonly id: string
  readonly nik: string
  readonly name: string
  readonly email: string
  readonly divisionId: string
  readonly division: Division
  readonly active: boolean
  readonly avatarUrl: string | null
  readonly city: string | null
  readonly eligibleFrom: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly deletedAt: string | null
}
export interface Page<T> { readonly items: T[]; readonly page: number; readonly pageSize: number; readonly totalItems: number }

/** Baris SELECT karyawan (employees + users + divisions). BIGINT datang sebagai string, DATE sebagai 'YYYY-MM-DD'. */
export interface EmployeeRow {
  readonly id: string | number
  readonly nik: string
  readonly name: string
  readonly email: string
  readonly divisionId: string | number
  readonly divisionCode: string
  readonly divisionName: string
  readonly active: number | string | boolean
  readonly hasAvatar: number | string
  readonly city: string | null
  readonly eligibleFrom: string
  readonly createdAt: Date
  readonly updatedAt: Date
  readonly deletedAt: Date | null
}

export function employeeDto(row: EmployeeRow, apiBaseUrl: string): Employee {
  const id = String(row.id)
  const division = { id: String(row.divisionId), code: row.divisionCode, name: row.divisionName }
  return {
    id, nik: row.nik, name: row.name, email: row.email, divisionId: division.id, division,
    active: Number(row.active) === 1,
    avatarUrl: avatarUrl(apiBaseUrl, id, Number(row.hasAvatar) === 1, row.updatedAt),
    city: row.city, eligibleFrom: row.eligibleFrom,
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(), deletedAt: row.deletedAt?.toISOString() ?? null,
  }
}

/** B0 §4: id path hanya digit kanonik. Selain itu 404 dengan code resource, tanpa query. */
export function isId(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value)
}

// ---- Input form (B0 §8, port apps/web/src/api/employee-schema.ts) -------------------------------------------

export const employeeMessages = {
  name: 'Isi nama lengkap, maksimal 120 karakter.',
  nik: 'Isi NIK, maksimal 32 karakter.',
  nikFormat: 'NIK hanya berisi huruf, angka atau tanda - . / _ tanpa spasi.',
  email: 'Masukkan alamat email kantor yang valid.',
  division: 'Pilih divisi karyawan.',
  active: 'Status akun tidak valid.',
  nikTaken: 'NIK sudah terdaftar. Gunakan NIK lain.',
  emailTaken: 'Email sudah digunakan oleh akun lain.',
} as const

/** Regex email Zod 4 yang dipakai employee-schema.ts (tanda - di akhir kelas karakter tanpa escape). */
const EMAIL = /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/
const NIK = /^[A-Z0-9._/-]+$/

type TextField = 'name' | 'nik' | 'email' | 'divisionId'
const TEXT_FIELDS: Record<TextField, { readonly missing: string; normalize(value: string): string; check(value: string): string[] }> = {
  name: {
    missing: employeeMessages.name,
    normalize: value => value.trim().replace(/\s+/g, ' '),
    check: value => (value.length >= 1 && value.length <= 120 ? [] : [employeeMessages.name]),
  },
  nik: {
    missing: employeeMessages.nik,
    normalize: value => value.trim().toUpperCase(),
    check: value => [
      ...(value.length >= 1 && value.length <= 32 ? [] : [employeeMessages.nik]),
      ...(NIK.test(value) ? [] : [employeeMessages.nikFormat]),
    ],
  },
  email: {
    missing: employeeMessages.email,
    normalize: value => value.trim().toLowerCase(),
    check: value => (value.length <= 254 && EMAIL.test(value) ? [] : [employeeMessages.email]),
  },
  divisionId: {
    missing: employeeMessages.division,
    normalize: value => value.trim(),
    check: value => (value.length >= 1 && value.length <= 40 ? [] : [employeeMessages.division]),
  },
}

export interface EmployeeValues { name?: string; nik?: string; email?: string; divisionId?: string; active?: boolean }
export type NewEmployee = Required<EmployeeValues>
/** JSON memakai boolean untuk active; multipart memakai string persis "true"/"false" (B0 §8). */
export type BodyFormat = 'json' | 'multipart'

export const invalidEmployee = (fields?: Record<string, string[]>): ApiException =>
  new ApiException(422, { code: 'VALIDATION_ERROR', message: 'Data karyawan belum valid.', ...(fields && { fields }) })

/**
 * Field dikenal saja; field lain (role, password, deletedAt, storage key, id pemilik) diabaikan. Field yang
 * tidak dikirim berbeda dengan string kosong: pada PATCH yang pertama berarti tetap, yang kedua 422.
 */
function parseFields(body: Readonly<Record<string, unknown>>, format: BodyFormat, partial: boolean): EmployeeValues {
  const values: EmployeeValues = {}
  const fields: Record<string, string[]> = {}
  const present = (key: string): boolean => Object.hasOwn(body, key) && body[key] !== undefined
  for (const [key, rule] of Object.entries(TEXT_FIELDS) as [TextField, (typeof TEXT_FIELDS)[TextField]][]) {
    if (!present(key)) {
      if (!partial) fields[key] = [rule.missing]
      continue
    }
    const raw = body[key]
    if (typeof raw !== 'string') {
      fields[key] = [rule.missing]
      continue
    }
    const value = rule.normalize(raw)
    const errors = rule.check(value)
    if (errors.length) fields[key] = errors
    else values[key] = value
  }
  if (present('active')) {
    const raw = body.active
    const active = format === 'json'
      ? (typeof raw === 'boolean' ? raw : undefined)
      : (raw === 'true' ? true : raw === 'false' ? false : undefined)
    if (active === undefined) fields.active = [employeeMessages.active]
    else values.active = active
  } else if (!partial) {
    fields.active = [employeeMessages.active]
  }
  if (Object.keys(fields).length) throw invalidEmployee(fields)
  return values
}

export function parseNewEmployee(body: Readonly<Record<string, unknown>>, format: BodyFormat): NewEmployee {
  return parseFields(body, format, false) as NewEmployee
}

export function parseEmployeeChanges(body: Readonly<Record<string, unknown>>, format: BodyFormat): EmployeeValues {
  return parseFields(body, format, true)
}

export const nothingToUpdate = (): ApiException =>
  new ApiException(422, { code: 'VALIDATION_ERROR', message: 'Tidak ada perubahan yang dikirim.' })

/** Domain email kantor dari konfigurasi (B0 §8); hanya untuk email yang dikirim. */
/**
 * password_hash akun karyawan baru: hash scrypt (salt acak per akun) dari password awal konfigurasi, atau null
 * bila tidak dikonfigurasi sehingga akun belum bisa login (B0). Password itu sendiri tidak pernah disimpan.
 */
export function initialPasswordHash(initialPassword: string | null): Promise<string | null> {
  return initialPassword === null ? Promise.resolve(null) : hashPassword(initialPassword)
}

export function assertOfficeEmail(email: string | undefined, domain: string): void {
  if (email === undefined || email.endsWith(`@${domain}`)) return
  const message = `Gunakan email kantor berakhiran @${domain}.`
  throw new ApiException(422, { code: 'VALIDATION_ERROR', message, fields: { email: [message] } })
}

export const employeeNotFound = (): ApiException =>
  new ApiException(404, { code: 'EMPLOYEE_NOT_FOUND', message: 'Karyawan tidak ditemukan.' })
export const avatarNotFound = (): ApiException =>
  new ApiException(404, { code: 'AVATAR_NOT_FOUND', message: 'Foto profil tidak ditemukan.' })
export const invalidDivision = (): ApiException =>
  new ApiException(422, { code: 'INVALID_DIVISION', message: 'Divisi tidak ditemukan.', fields: { divisionId: [employeeMessages.division] } })

export function employeeConflict(nik: boolean, email: boolean): ApiException {
  const message = nik && email ? 'NIK dan email sudah digunakan.' : nik ? 'NIK sudah terdaftar.' : 'Email sudah digunakan.'
  return new ApiException(409, {
    code: 'EMPLOYEE_CONFLICT', message,
    fields: { ...(nik && { nik: [employeeMessages.nikTaken] }), ...(email && { email: [employeeMessages.emailTaken] }) },
  })
}

/**
 * Duplicate key dari unique constraint NIK/email (race setelah pre-check) → field konflik. Duplicate key
 * lain dan error DB lain tidak dipetakan sehingga tetap 500.
 */
export function duplicateFields(error: unknown): { readonly nik: boolean; readonly email: boolean } | null {
  const { code, sqlMessage } = (error ?? {}) as { code?: unknown; sqlMessage?: unknown }
  if (code !== 'ER_DUP_ENTRY' || typeof sqlMessage !== 'string') return null
  const key = /for key '(?:[^']*\.)?([^'.]+)'$/.exec(sqlMessage)?.[1]
  if (key === 'uq_employees_nik') return { nik: true, email: false }
  if (key === 'uq_users_email') return { nik: false, email: true }
  return null
}

// ---- List (B0 §4–5, port mock employees.list) --------------------------------------------------------------

export type SortField = 'name' | 'nik' | 'updatedAt'
export interface EmployeeListQuery {
  readonly page: number
  readonly pageSize: number
  readonly search: string
  readonly divisionId?: string
  readonly active?: boolean
  readonly sortBy: SortField
  readonly direction: 'asc' | 'desc'
}

const SORT_FIELDS: readonly string[] = ['name', 'nik', 'updatedAt'] satisfies SortField[]

/** Query string list. Nilai berulang (array), di luar rentang atau sortBy/direction tidak berpasangan → 422. */
export function parseListQuery(query: Readonly<Record<string, unknown>> = {}): EmployeeListQuery {
  const fields: Record<string, string[]> = {}
  const text = (key: string, message: string): string | undefined => {
    const value = query[key]
    if (value === undefined || typeof value === 'string') return value
    fields[key] = [message]
    return undefined
  }
  const integer = (key: string, max: number, fallback: number): number => {
    const message = `${key} harus bilangan bulat 1–${max}.`
    const value = text(key, message)
    if (value === undefined) return fallback
    const number = /^\d{1,4}$/.test(value) ? Number(value) : 0
    if (number >= 1 && number <= max) return number
    fields[key] = [message]
    return fallback
  }
  const page = integer('page', 1000, 1)
  const pageSize = integer('pageSize', 100, 10)
  const search = text('search', 'Pencarian maksimal 100 karakter.') ?? ''
  if (search.length > 100) fields.search = ['Pencarian maksimal 100 karakter.']
  const divisionId = text('divisionId', employeeMessages.division)?.trim()
  if (divisionId !== undefined && (divisionId.length < 1 || divisionId.length > 40)) fields.divisionId = [employeeMessages.division]
  const active = text('active', 'active harus true atau false.')
  if (active !== undefined && active !== 'true' && active !== 'false') fields.active = ['active harus true atau false.']
  const sortBy = text('sortBy', 'sortBy harus name, nik atau updatedAt.')
  const direction = text('direction', 'direction harus asc atau desc.')
  if (sortBy !== undefined && !SORT_FIELDS.includes(sortBy)) fields.sortBy = ['sortBy harus name, nik atau updatedAt.']
  if (direction !== undefined && direction !== 'asc' && direction !== 'desc') fields.direction = ['direction harus asc atau desc.']
  if ((sortBy === undefined) !== (direction === undefined) && !fields.sortBy && !fields.direction) {
    fields[sortBy === undefined ? 'sortBy' : 'direction'] = ['sortBy dan direction harus dikirim berpasangan.']
  }
  if (Object.keys(fields).length) {
    throw new ApiException(422, { code: 'VALIDATION_ERROR', message: 'Filter karyawan tidak valid.', fields })
  }
  return {
    page, pageSize, search,
    ...(divisionId !== undefined && { divisionId }),
    ...(active !== undefined && { active: active === 'true' }),
    sortBy: (sortBy ?? 'updatedAt') as SortField,
    direction: (direction ?? 'desc') as 'asc' | 'desc',
  }
}

/** Urutan teks B0 §4 (nama, NIK): EMP-2 sebelum EMP-10, tanpa beda huruf besar/aksen. Dipakai juga monitoring HRD. */
export const collator = new Intl.Collator('id-ID', { numeric: true, sensitivity: 'base' })
/** ID BIGINT kanonik sebagai string: urut numerik tanpa konversi Number. */
export const compareIds = (a: string, b: string): number => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0)

/**
 * Search → sort → paginate atas seluruh scope yang sudah difilter DB (B0 §4). Collator numerik sama dengan
 * mock: EMP-2 sebelum EMP-10. Tie-breaker NIK lalu id, sehingga halaman tidak saling tumpang tindih.
 */
export function employeePage(scope: readonly Employee[], query: EmployeeListQuery): Page<Employee> {
  const search = query.search.trim().toLocaleLowerCase('id-ID')
  const sign = query.direction === 'asc' ? 1 : -1
  const field = query.sortBy
  const rows = scope
    .filter(row => !search || [row.name, row.nik, row.email].some(value => value.toLocaleLowerCase('id-ID').includes(search)))
    .sort((a, b) => (field === 'updatedAt'
      ? sign * (Date.parse(a.updatedAt) - Date.parse(b.updatedAt))
      : sign * collator.compare(a[field], b[field]))
      || collator.compare(a.nik, b.nik) || compareIds(a.id, b.id))
  const pages = Math.max(1, Math.ceil(rows.length / query.pageSize))
  const page = Math.min(query.page, pages)
  return { items: rows.slice((page - 1) * query.pageSize, page * query.pageSize), page, pageSize: query.pageSize, totalItems: rows.length }
}
