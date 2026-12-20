import { z } from 'zod'
import { assertLocalDate, instantMs } from '../../lib/date-time/wib'

export const scenarios = ['BEFORE_OPEN', 'ON_TIME', 'LATE', 'CLOSED', 'WEEKEND', 'REAL'] as const
export const scenarioSchema = z.enum(scenarios)
const date = z.string().refine(value => { try { assertLocalDate(value); return true } catch { return false } })
const instant = z.string().refine(value => { try { instantMs(value); return true } catch { return false } })
const id = z.string().min(1).max(100)
const text = z.string().max(200)
const division = z.object({ id, code: z.enum(['IT', 'HR', 'FINANCE', 'OPERATIONS', 'QA', 'RND', 'OTHER']), name: text })
// Synthetic office domain of every mock account (no real addresses in fixtures or local data).
export const OFFICE_EMAIL_DOMAIN = '@dexa.example'

// Explicit allowlist: unknown fields are stripped at read AND write boundaries.
// Evidence, session, credentials, avatar data URLs and raw coordinates cannot persist.
const employee = z.object({
  id, nik: id, name: text, email: z.string().email().endsWith(OFFICE_EMAIL_DOMAIN),
  divisionId: id, division, active: z.boolean(), avatarUrl: z.null(), city: text.nullable(),
  eligibleFrom: date, createdAt: instant, updatedAt: instant, deletedAt: instant.nullable(),
})
// locationLabel is a coarse, human label only (e.g. "Surabaya (simulasi)"); raw
// coordinates stay in the in-memory evidence store and never reach this schema.
const recordBase = z.object({
  id, employeeId: id, date, checkedInAt: instant,
  // Rejects anything that looks like a coordinate (digits with 3+ decimals) so a precise fix can
  // never be persisted through the label.
  locationLabel: z.string().min(1).max(80).refine(value => !/\d[.,]\d{3,}/.test(value), 'Label lokasi tidak boleh memuat koordinat.').nullable(),
})
const record = z.discriminatedUnion('status', [
  recordBase.extend({ status: z.literal('HADIR'), lateMinutes: z.literal(0) }),
  recordBase.extend({ status: z.literal('TERLAMBAT'), lateMinutes: z.number().int().positive() }),
])
const interval = z.object({ employeeId: id, from: date, to: date.nullable() })
export const datasetSchema = z.object({
  version: z.literal(1), scenario: scenarioSchema, seedFrom: date, seedThrough: date,
  divisions: z.array(division), employees: z.array(employee), records: z.array(record),
  activeIntervals: z.array(interval),
}).superRefine((data, ctx) => {
  const keys = data.records.map(row => `${row.employeeId}:${row.date}`)
  if (new Set(keys).size !== keys.length || new Set(data.employees.map(row => row.id)).size !== data.employees.length) {
    ctx.addIssue({ code: 'custom', message: 'Dataset memiliki duplikasi.' })
  }
  if (data.records.some(row => !data.employees.some(employee => employee.id === row.employeeId))) {
    ctx.addIssue({ code: 'custom', message: 'Record tanpa karyawan.' })
  }
})
export type Dataset = z.infer<typeof datasetSchema>
export const envelopeSchema = z.object({ version: z.literal(1), scenarios: z.partialRecord(scenarioSchema, datasetSchema) })
export type Envelope = z.infer<typeof envelopeSchema>
