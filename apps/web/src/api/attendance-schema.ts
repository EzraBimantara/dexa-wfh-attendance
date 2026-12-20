import { z } from 'zod'
import { assertLocalDate, instantMs } from '../lib/date-time/wib'

// Shared input rules for attendance.submit. The adapter validates with these schemas; the UI
// may reuse them for early feedback. The photo is validated separately (lib/files/evidence).
const finite = (message: string) => z.number({ error: message }).refine(Number.isFinite, message)

export const attendanceLocationSchema = z.object({
  latitude: finite('Latitude tidak valid.').refine(value => value >= -90 && value <= 90, 'Latitude harus antara -90 dan 90.'),
  longitude: finite('Longitude tidak valid.').refine(value => value >= -180 && value <= 180, 'Longitude harus antara -180 dan 180.'),
  accuracyMeters: finite('Akurasi lokasi tidak valid.').refine(value => value >= 0, 'Akurasi lokasi tidak boleh negatif.'),
  capturedAt: z.string({ error: 'Waktu lokasi tidak valid.' })
    .refine(value => { try { instantMs(value); return true } catch { return false } }, 'Waktu lokasi tidak valid.'),
})

// crypto.randomUUID() output (36 chars) fits; opaque keys from other clients are accepted
// when they stay within a conservative token alphabet.
export const idempotencyKeySchema = z.string({ error: 'Idempotency key wajib diisi.' })
  .regex(/^[A-Za-z0-9_-]{16,128}$/, 'Idempotency key tidak valid.')

// attendance.history filter (HistoryFilter). Unknown keys are ignored; values outside these
// bounds are a 422 instead of being guessed. pageSize 100 covers a whole month for exports.
export const historyFilterSchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Gunakan format YYYY-MM.'),
  page: z.number().int().min(1).max(1000),
  pageSize: z.number().int().min(1).max(100),
  search: z.string().max(100).optional(),
  status: z.enum(['HADIR', 'TERLAMBAT', 'BELUM_ABSEN', 'TANPA_CATATAN']).optional(),
  sort: z.object({ field: z.enum(['date', 'lateMinutes']), direction: z.enum(['asc', 'desc']) }).optional(),
})

// monitoring.summary scope and monitoring.list filter (HRD). The date must be a real calendar
// date; the adapter checks it against the available data range. Unknown keys are ignored.
const localDate = z.string({ error: 'Gunakan format YYYY-MM-DD.' })
  .refine(value => { try { assertLocalDate(value); return true } catch { return false } }, 'Gunakan format YYYY-MM-DD.')
const divisionId = z.string().min(1).max(40).optional()

export const monitoringScopeSchema = z.object({ date: localDate.optional(), divisionId })

export const monitoringFilterSchema = z.object({
  date: localDate,
  divisionId,
  page: z.number().int().min(1).max(1000),
  pageSize: z.number().int().min(1).max(100),
  search: z.string().max(100).optional(),
  status: z.enum(['HADIR', 'TERLAMBAT', 'BELUM_ABSEN', 'TANPA_CATATAN']).optional(),
  sort: z.object({ field: z.enum(['name', 'nik', 'checkedInAt']), direction: z.enum(['asc', 'desc']) }).optional(),
})
