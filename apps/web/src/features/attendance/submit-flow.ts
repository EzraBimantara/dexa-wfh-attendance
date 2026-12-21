// Framework-free submit logic: idempotency keys per payload and the classification of every
// outcome. The File and coordinates are only held by the caller (the open dialog); nothing
// here puts them in a cache, URL, storage or log.
import { ApiError } from '../../api/errors'
import type { AttendanceLocation, AttendanceRecord, AttendanceState } from '../../types'

export function newIdempotencyKey(): string {
  const source = globalThis.crypto
  // randomUUID exists only in secure contexts; getRandomValues works everywhere.
  if (typeof source?.randomUUID === 'function') return source.randomUUID()
  const bytes = source.getRandomValues(new Uint8Array(16))
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

// The same photo object and the same location object keep their key, so a retry is an
// idempotent replay. A retaken/uploaded photo or a refreshed location gets a fresh key.
export function createKeyManager(generate: () => string = newIdempotencyKey) {
  let current: { photo: Blob; location: AttendanceLocation; key: string } | null = null
  return {
    keyFor(photo: Blob, location: AttendanceLocation): string {
      if (!current || current.photo !== photo || current.location !== location) current = { photo, location, key: generate() }
      return current.key
    },
    // Drops the references to the evidence as well as the key.
    clear() { current = null },
  }
}

export type SubmitFieldErrors = { photo?: string; location?: string }

export type SubmitOutcome =
  // Committed. `recovered` means the response was lost but the server has the record.
  | { kind: 'success'; record: AttendanceRecord; recovered: boolean }
  // 409: the server already holds a valid record for today; show its receipt.
  | { kind: 'existing'; record: AttendanceRecord }
  | { kind: 'invalid'; message: string; fields: SubmitFieldErrors }
  // 422 window closed / not eligible: the dialog cannot succeed any more.
  | { kind: 'closed'; message: string }
  // 409 without a valid record (e.g. key reused for another payload): start a new attempt.
  | { kind: 'conflict'; message: string }
  // Network/5xx and the server does not have the record: same payload may be retried.
  | { kind: 'retry'; message: string }
  | { kind: 'unauthenticated' }
  | { kind: 'forbidden'; message: string }
  | { kind: 'aborted' }

export const submitMessages = {
  retry: 'Absensi belum terkirim karena gangguan koneksi. Foto dan lokasi masih ada di formulir, silakan coba lagi.',
  conflict: 'Data absensi berubah saat dikirim. Muat ulang status lalu coba lagi.',
  invalid: 'Periksa kembali foto dan lokasi Anda.',
  forbidden: 'Akun ini tidak dapat mengirim absensi.',
} as const

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

function fieldErrors(fields: ApiError['fields']): SubmitFieldErrors {
  const result: SubmitFieldErrors = {}
  for (const [field, messages] of Object.entries(fields ?? {})) {
    const message = messages[0]
    if (!message) continue
    if (field === 'photo') result.photo ??= message
    else if (field === 'location' || field.startsWith('location.')) result.location ??= message
  }
  return result
}

// Runs one attempt. `resync` re-reads attendance.state from the server; it is called when the
// result is uncertain or conflicting, and only a valid SUDAH_ABSEN record counts as done.
export async function settleSubmit(
  attempt: () => Promise<AttendanceRecord>,
  resync: () => Promise<AttendanceState | null>,
): Promise<SubmitOutcome> {
  const recorded = async (): Promise<AttendanceRecord | null> => {
    try {
      const state = await resync()
      return state?.state === 'SUDAH_ABSEN' ? state.record : null
    } catch { return null }
  }
  try {
    return { kind: 'success', record: await attempt(), recovered: false }
  } catch (error) {
    if (isAbort(error)) return { kind: 'aborted' }
    if (error instanceof ApiError) {
      if (error.status === 401) return { kind: 'unauthenticated' }
      // Rejected CSRF token (the HTTP transport already refreshed it once): nothing was committed,
      // so the same payload may be retried explicitly.
      if (error.status === 403 && error.code === 'CSRF_TOKEN_INVALID') return { kind: 'retry', message: error.message }
      if (error.status === 403) return { kind: 'forbidden', message: submitMessages.forbidden }
      if (error.status === 413) return { kind: 'invalid', message: error.message, fields: { photo: error.message, ...fieldErrors(error.fields) } }
      if (error.status === 422) {
        if (error.code === 'ATTENDANCE_WINDOW_CLOSED' || error.code === 'NOT_ELIGIBLE') return { kind: 'closed', message: error.message }
        return { kind: 'invalid', message: submitMessages.invalid, fields: fieldErrors(error.fields) }
      }
      if (error.status === 409) {
        const record = await recorded()
        return record ? { kind: 'existing', record } : { kind: 'conflict', message: submitMessages.conflict }
      }
      if (error.status !== 0 && error.status < 500) return { kind: 'conflict', message: error.message }
    }
    // Network, 5xx or an unknown failure: the commit may or may not have happened.
    const record = await recorded()
    return record ? { kind: 'success', record, recovered: true } : { kind: 'retry', message: submitMessages.retry }
  }
}
