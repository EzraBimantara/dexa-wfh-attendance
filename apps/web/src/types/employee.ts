// DRAFT v0 - sinkron dengan kontrak
import type { Instant, ListQuery, LocalDate } from './common'

export interface Division {
  id: string
  code: 'IT' | 'HR' | 'FINANCE' | 'OPERATIONS' | 'QA' | 'RND' | 'OTHER'
  name: string
}
export interface CreateEmployeeInput {
  nik: string
  name: string
  email: string
  divisionId: string
  active: boolean
  profilePhoto?: File
}
export type UpdateEmployeeInput = Partial<CreateEmployeeInput>
export interface Employee extends Omit<CreateEmployeeInput, 'profilePhoto'> {
  id: string
  division: Division
  avatarUrl: string | null
  city: string | null
  eligibleFrom: LocalDate
  createdAt: Instant
  updatedAt: Instant
  deletedAt: Instant | null
}
export interface EmployeeFilter extends ListQuery<'name' | 'nik' | 'updatedAt'> {
  divisionId?: string
  active?: boolean
}
