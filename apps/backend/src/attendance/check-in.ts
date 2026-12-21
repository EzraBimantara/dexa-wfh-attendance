import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { ApiException } from '../common/errors'
import { wibDate } from '../common/wib'
import { payloadSha256 } from '../database/seed-data'
import { inspectPhoto, type PhotoMime } from '../employees/photo'

/**
 * Input submit absensi (B0 §7): multipart `photo` + `latitude`, `longitude`, `accuracyMeters`, `capturedAt`
 * sebagai string, header `Idempotency-Key`. Identitas, waktu resmi, status dan menit telat tidak pernah
 * dibaca dari client. Error disusun per nama field wire; adapter B6 memetakan ke `location.<nama>`.
 */
export const EVIDENCE_FIELD = 'photo'
/** 5 MiB (5.242.880 byte), sama dengan CHECK ck_attendances_photo. Foto profil tetap 2 MiB (B3). */
export const EVIDENCE_MAX_BYTES = 5 * 1024 * 1024
export const IDEMPOTENCY_HEADER = 'Idempotency-Key'
export const REPLAYED_HEADER = 'Idempotency-Replayed'

/** Sama dengan evidenceMessages di apps/web/src/lib/files/evidence.ts. */
export const evidenceMessages = {
  REQUIRED: 'Foto wajib diisi.',
  EMPTY: 'File foto kosong. Ambil ulang atau pilih file lain.',
  TOO_LARGE: 'Ukuran foto maksimal 5 MB.',
  UNSUPPORTED_TYPE: 'Gunakan foto berformat JPG atau PNG.',
  UNREADABLE: 'Foto tidak dapat dibaca. Ambil ulang atau pilih file lain.',
} as const

export interface CheckInInput {
  readonly idempotencyKey: string
  readonly latitude: number
  readonly longitude: number
  readonly accuracyMeters: number
  readonly capturedAt: Date
  readonly locationLabel: string
  readonly photo: Buffer
  readonly mime: PhotoMime
  /** payload_sha256 kontrak §7, dari nilai yang sudah diparse; boundary multipart tidak ikut. */
  readonly fingerprint: string
}

export const evidenceTooLarge = (): ApiException =>
  new ApiException(413, { code: 'PHOTO_TOO_LARGE', message: evidenceMessages.TOO_LARGE, fields: { [EVIDENCE_FIELD]: [evidenceMessages.TOO_LARGE] } })
export const invalidCheckIn = (fields?: Record<string, string[]>): ApiException =>
  new ApiException(422, { code: 'VALIDATION_ERROR', message: 'Data absensi belum valid.', ...(fields && { fields }) })

// String(number) dari adapter: digit, pecahan dan eksponen opsional. Kosong, spasi, NaN, Infinity, hex, '+' ditolak.
const DECIMAL = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/
// Instant ISO 8601 dengan zona (port instantMs apps/web/src/lib/date-time/wib.ts).
const INSTANT = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/
const KEY = /^[A-Za-z0-9_-]{16,128}$/

function calendarDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

/** Instant valid yang muat di DATETIME(3) (tahun 1000–9999 UTC). Bukan batas usia lokasi. */
function instant(value: string): Date | null {
  if (!INSTANT.test(value) || !calendarDate(value.slice(0, 10))) return null
  const parsed = new Date(Date.parse(value))
  const year = parsed.getUTCFullYear()
  return Number.isFinite(parsed.getTime()) && year >= 1000 && year <= 9999 ? parsed : null
}

/** Label kasar tanpa geocoding (B0 §7): akurasi dibulatkan, ≤ 9999 m; selain itu "Lokasi perangkat". */
export function coarseLocationLabel(accuracyMeters: number): string {
  const accuracy = Math.round(accuracyMeters)
  return accuracy <= 9999 ? `Lokasi perangkat · akurasi ±${accuracy} m` : 'Lokasi perangkat'
}

/**
 * Validasi penuh sebelum side effect: 413 bila lebih dari 5 MiB, 422 VALIDATION_ERROR untuk field (semua sekaligus),
 * lalu 422 INVALID_PHOTO untuk isi foto (helper foto B3: magic byte, struktur container dan decode piksel sharp).
 */
export async function parseCheckIn(body: unknown, idempotencyKey: unknown, file: { readonly buffer: Buffer } | undefined): Promise<CheckInInput> {
  if (file && file.buffer.length > EVIDENCE_MAX_BYTES) throw evidenceTooLarge()
  const values = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const fields: Record<string, string[]> = {}
  const fail = (field: string, message: string): undefined => { fields[field] = [message] }

  const key = typeof idempotencyKey !== 'string' || idempotencyKey === ''
    ? fail(IDEMPOTENCY_HEADER, 'Idempotency key wajib diisi.')
    : KEY.test(idempotencyKey) ? idempotencyKey : fail(IDEMPOTENCY_HEADER, 'Idempotency key tidak valid.')

  // Field berulang tiba sebagai array dari multer dan ditolak seperti nilai yang tidak valid.
  const decimal = (field: string, invalid: string, range: string, accept: (value: number) => boolean): number | undefined => {
    const raw = values[field]
    const value = typeof raw === 'string' && DECIMAL.test(raw) ? Number(raw) : Number.NaN
    if (!Number.isFinite(value)) return fail(field, invalid)
    return accept(value) ? value : fail(field, range)
  }
  const latitude = decimal('latitude', 'Latitude tidak valid.', 'Latitude harus antara -90 dan 90.', value => value >= -90 && value <= 90)
  const longitude = decimal('longitude', 'Longitude tidak valid.', 'Longitude harus antara -180 dan 180.', value => value >= -180 && value <= 180)
  const accuracyMeters = decimal('accuracyMeters', 'Akurasi lokasi tidak valid.', 'Akurasi lokasi tidak boleh negatif.', value => value >= 0)
  const rawCapturedAt = values.capturedAt
  const capturedAt = (typeof rawCapturedAt === 'string' ? instant(rawCapturedAt) : null) ?? fail('capturedAt', 'Waktu lokasi tidak valid.')

  if (!file) fail(EVIDENCE_FIELD, evidenceMessages.REQUIRED)
  else if (file.buffer.length === 0) fail(EVIDENCE_FIELD, evidenceMessages.EMPTY)
  if (Object.keys(fields).length || !file || key === undefined || latitude === undefined || longitude === undefined
    || accuracyMeters === undefined || capturedAt === undefined) throw invalidCheckIn(fields)

  const inspection = await inspectPhoto(file.buffer)
  if (!inspection.ok) {
    const message = evidenceMessages[inspection.issue]
    throw new ApiException(422, { code: 'INVALID_PHOTO', message, fields: { [EVIDENCE_FIELD]: [message] } })
  }
  return {
    idempotencyKey: key, latitude, longitude, accuracyMeters, capturedAt,
    locationLabel: coarseLocationLabel(accuracyMeters),
    photo: file.buffer, mime: inspection.mime,
    fingerprint: payloadSha256(file.buffer, { latitude, longitude, accuracyMeters, locationCapturedAt: capturedAt }),
  }
}

/**
 * Key storage bukti dibuat server: `attendance/YYYY/MM/<uuid>.<ext>` relatif terhadap root storage (B0 §7),
 * terpisah dari `avatars/`. Hanya key berpola ini yang pernah dihapus oleh API.
 */
const EVIDENCE_KEY = /^attendance\/\d{4}\/(?:0[1-9]|1[0-2])\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|png)$/

export function newEvidenceKey(mime: PhotoMime, now: Date): string {
  const date = wibDate(now)
  return `attendance/${date.slice(0, 4)}/${date.slice(5, 7)}/${randomUUID()}.${mime === 'image/png' ? 'png' : 'jpg'}`
}

export function isEvidenceKey(key: unknown): key is string {
  return typeof key === 'string' && EVIDENCE_KEY.test(key)
}

/** File bukti untuk key server (sudah lolos isEvidenceKey). Path client tidak pernah dipakai. */
export function evidencePath(storageRoot: string, key: string): string {
  return join(storageRoot, ...key.split('/'))
}

/** Duplicate key absensi (race setelah pre-check). UNIQUE foto dan error DB lain tidak dipetakan sehingga tetap 500. */
export function duplicateAttendance(error: unknown): 'date' | 'key' | null {
  const { code, sqlMessage } = (error ?? {}) as { code?: unknown; sqlMessage?: unknown }
  if (code !== 'ER_DUP_ENTRY' || typeof sqlMessage !== 'string') return null
  const key = /for key '(?:[^']*\.)?([^'.]+)'$/.exec(sqlMessage)?.[1]
  if (key === 'uq_attendances_employee_date') return 'date'
  if (key === 'uq_attendances_employee_idempotency') return 'key'
  return null
}
