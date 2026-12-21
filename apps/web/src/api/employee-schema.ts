import { z } from 'zod'

// Master Karyawan input rules, shared by EmployeeForm (early feedback) and the mock adapter (the
// authoritative check). Values are normalised: trimmed, single spaces in names, NIK in upper case
// and email in lower case. Uniqueness and the office domain are checked by the adapter only.
export const EMPLOYEE_LIMITS = { name: 120, nik: 32, email: 254 } as const

export const employeeMessages = {
  name: 'Isi nama lengkap, maksimal 120 karakter.',
  nik: 'Isi NIK, maksimal 32 karakter.',
  nikFormat: 'NIK hanya berisi huruf, angka atau tanda - . / _ tanpa spasi.',
  email: 'Masukkan alamat email kantor yang valid.',
  division: 'Pilih divisi karyawan.',
  nikTaken: 'NIK sudah terdaftar. Gunakan NIK lain.',
  emailTaken: 'Email sudah digunakan oleh akun lain.',
} as const

const text = (message: string) => z.string({ error: message })

export const employeeFieldsSchema = z.object({
  name: text(employeeMessages.name).transform(value => value.trim().replace(/\s+/g, ' '))
    .pipe(z.string().min(1, employeeMessages.name).max(EMPLOYEE_LIMITS.name, employeeMessages.name)),
  nik: text(employeeMessages.nik).transform(value => value.trim().toUpperCase())
    .pipe(z.string().min(1, employeeMessages.nik).max(EMPLOYEE_LIMITS.nik, employeeMessages.nik)
      .regex(/^[A-Z0-9._/-]+$/, employeeMessages.nikFormat)),
  email: text(employeeMessages.email).transform(value => value.trim().toLowerCase())
    .pipe(z.string().min(1, employeeMessages.email).max(EMPLOYEE_LIMITS.email, employeeMessages.email).email(employeeMessages.email)),
  divisionId: text(employeeMessages.division).transform(value => value.trim())
    .pipe(z.string().min(1, employeeMessages.division).max(40, employeeMessages.division)),
  active: z.boolean({ error: 'Status akun tidak valid.' }),
})
export type EmployeeFields = z.output<typeof employeeFieldsSchema>

export const employeeFilterSchema = z.object({
  page: z.number().int().min(1).max(1000),
  pageSize: z.number().int().min(1).max(100),
  search: z.string().max(100).optional(),
  divisionId: z.string().min(1).max(40).optional(),
  active: z.boolean().optional(),
  sort: z.object({ field: z.enum(['name', 'nik', 'updatedAt']), direction: z.enum(['asc', 'desc']) }).optional(),
})
