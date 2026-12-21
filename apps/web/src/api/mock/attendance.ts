import type { ApiClient } from '../client'
import type {
  AttendanceDay, AttendanceLocation, AttendanceRecord, DemoScenario, Employee, HistoryFilter, Instant, LocalDate, Month, User
} from '../../types'
import { queryHistory } from '../../lib/attendance/history'
import { attendanceRules } from '../../lib/attendance/rules'
import { wibParts } from '../../lib/date-time/wib'
import {
  EVIDENCE_MAX_BYTES, evidenceMessages, inspectEvidence, PROFILE_PHOTO_MAX_BYTES, profilePhotoMessages,
  readImageHeader, sniffImageType,
} from '../../lib/files/evidence'
import { attendanceLocationSchema, historyFilterSchema, idempotencyKeySchema } from '../attendance-schema'
import { DEMO_LOCATION } from '../demo-options'
import { ApiError } from '../errors'
import type { Dataset } from './schema'
import { isEligible } from './store'
import type { MockStore } from './store'
import type { createTransport } from './transport'

// Live view of the adapter state. Getters, because a scenario switch or reset replaces the
// dataset and clock while requests are in flight.
export interface MockRuntime {
  store: MockStore
  transport: ReturnType<typeof createTransport>
  scenario(): DemoScenario
  dataset(): Dataset
  revision(): number
  now(): Instant
}

// Every request is bound to the context it started in. A logout, account switch, scenario
// switch or reset bumps the revision or replaces the dataset; the stale request is then
// dropped as an abort instead of reading or writing the new context.
export interface Snapshot { revision: number; scenario: DemoScenario; dataset: Dataset; userId: string | null }

export function contextGuard(runtime: MockRuntime) {
  return {
    snapshot(): Snapshot {
      return { revision: runtime.revision(), scenario: runtime.scenario(), dataset: runtime.dataset(), userId: runtime.store.session?.id ?? null }
    },
    assertCurrent(snap: Snapshot, user: User | null) {
      if (runtime.revision() !== snap.revision || runtime.scenario() !== snap.scenario ||
        runtime.dataset() !== snap.dataset || (user?.id ?? null) !== snap.userId) {
        throw new DOMException('Konteks sesi atau skenario berubah.', 'AbortError')
      }
    },
  }
}

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/

export const clone = <T>(value: T): T => structuredClone(value)

export function monthDates(month: Month): LocalDate[] {
  const match = MONTH.exec(month)
  if (!match) throw new RangeError('Bulan tidak valid.')
  // Day 0 of the next month is the last day of this one. setUTCFullYear keeps the year as
  // written; Date.UTC would map years 0000–0099 to 1900–1999 (0000-02 would lose the 29th).
  const end = new Date(0)
  end.setUTCFullYear(Number(match[1]), Number(match[2]), 0)
  const days = end.getUTCDate()
  return Array.from({ length: days }, (_, day) => `${month}-${String(day + 1).padStart(2, '0')}`)
}

function employeeOf(user: User | null): string {
  if (!user || user.role !== 'EMPLOYEE') throw new ApiError(403, 'FORBIDDEN', 'Akses tidak diizinkan.')
  return user.employeeId
}

export function recordOf(dataset: Dataset, employeeId: string, date: LocalDate): AttendanceRecord | null {
  return dataset.records.find(row => row.employeeId === employeeId && row.date === date) ?? null
}

export function scoped<V>(maps: Map<DemoScenario, Map<string, V>>, scenario: DemoScenario): Map<string, V> {
  let map = maps.get(scenario)
  if (!map) { map = new Map(); maps.set(scenario, map) }
  return map
}

export function parseMonth(month: unknown): Month {
  if (typeof month !== 'string' || !MONTH.test(month)) {
    throw new ApiError(422, 'INVALID_MONTH', 'Bulan tidak valid.', { month: ['Gunakan format YYYY-MM.'] })
  }
  return month
}

// Every date of the month, classified by rules.ts. Days outside the employee's active
// interval (including dates before the seeded period) are INELIGIBLE, never TANPA_CATATAN.
// Shared by the own calendar and Riwayat and by the HRD Detail Karyawan (S4).
export function classifyMonth(runtime: MockRuntime, snap: Snapshot, employeeId: string, month: Month): AttendanceDay[] {
  const now = runtime.now()
  return monthDates(month).map(date => clone(attendanceRules.classifyDay({
    date, serverNow: now,
    eligible: isEligible(snap.dataset, employeeId, date),
    record: recordOf(snap.dataset, employeeId, date),
  })))
}

// History filter of one month: 422 INVALID_MONTH for the month, VALIDATION_ERROR otherwise.
export function parseHistoryFilter(filter: unknown): HistoryFilter {
  const parsed = historyFilterSchema.safeParse(filter)
  if (parsed.success) return parsed.data
  const fields: Record<string, string[]> = {}
  for (const issue of parsed.error.issues) (fields[issue.path.map(String).join('.') || 'filter'] ??= []).push(issue.message)
  if (fields.month) throw new ApiError(422, 'INVALID_MONTH', 'Bulan tidak valid.', fields)
  throw new ApiError(422, 'VALIDATION_ERROR', 'Filter riwayat tidak valid.', fields)
}

// Profile photos stay in memory for this tab: one object URL per scenario and employee, kept
// apart from attendance evidence. Images already painted keep their pixels; only the replaced
// URL stops resolving.
export function storeProfilePhoto(runtime: MockRuntime, scenario: DemoScenario, employeeId: string, photo: Blob): void {
  const photos = scoped(runtime.store.profilePhotos, scenario)
  const previous = photos.get(employeeId)
  photos.set(employeeId, URL.createObjectURL(photo))
  if (previous) URL.revokeObjectURL(previous)
}

// Coarse label only. No geocoding and no invented place names: the explicit DEV simulation
// is named as such, a device fix gets a generic label with its rounded accuracy. Raw
// coordinates never leave the in-memory evidence store.
export function coarseLocationLabel(location: AttendanceLocation): string {
  const simulated = Math.abs(location.latitude - DEMO_LOCATION.latitude) < 1e-9 &&
    Math.abs(location.longitude - DEMO_LOCATION.longitude) < 1e-9
  if (simulated) return DEMO_LOCATION.label
  const accuracy = Math.round(location.accuracyMeters)
  return accuracy <= 9999 ? `Lokasi perangkat · akurasi ±${accuracy} m` : 'Lokasi perangkat'
}

function fnv1a(data: Uint8Array): string {
  // Two FNV-1a 32-bit lanes; used only when Web Crypto is unavailable (insecure origin).
  let a = 0x811c9dc5, b = 0x01000193 ^ data.length
  for (const byte of data) {
    a = Math.imul(a ^ byte, 0x01000193) >>> 0
    b = Math.imul(b ^ byte, 0x01000193 ^ 0x5bd1e995) >>> 0
  }
  return `fnv-${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}-${data.length}`
}

async function fingerprint(bytes: Uint8Array, location: AttendanceLocation): Promise<string> {
  const meta = new TextEncoder().encode(JSON.stringify([location.latitude, location.longitude, location.accuracyMeters, location.capturedAt]))
  const data = new Uint8Array(bytes.length + 1 + meta.length)
  data.set(bytes)
  data.set(meta, bytes.length + 1)
  const subtle = globalThis.crypto?.subtle
  if (!subtle) return fnv1a(data)
  const digest = new Uint8Array(await subtle.digest('SHA-256', data))
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
}

const windowMessages = {
  LIBUR: 'Hari ini libur. Absensi hanya pada hari kerja Senin–Jumat.',
  BELUM_DIBUKA: 'Absensi belum dibuka. Absensi dibuka pukul 06.00 WIB.',
  DITUTUP: 'Absensi hari ini sudah ditutup pukul 17.00 WIB.',
} as const

interface PreparedSubmit {
  key: string
  location: AttendanceLocation
  evidence: Blob
  fingerprint: string
}

// Validation runs before the critical section (it awaits file reads and hashing).
async function prepare(input: unknown): Promise<PreparedSubmit> {
  const value = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const fields: Record<string, string[]> = {}
  const add = (field: string, message: string) => { (fields[field] ??= []).push(message) }
  const key = idempotencyKeySchema.safeParse(value.idempotencyKey)
  if (!key.success) add('idempotencyKey', key.error.issues[0]?.message ?? 'Idempotency key tidak valid.')
  const location = attendanceLocationSchema.safeParse(value.location)
  if (!location.success) {
    for (const issue of location.error.issues) add(['location', ...issue.path.map(String)].join('.'), issue.message)
  }
  const photo = value.photo
  if (!(photo instanceof Blob)) add('photo', 'Foto wajib diisi.')
  else if (photo.size > EVIDENCE_MAX_BYTES) {
    throw new ApiError(413, 'PHOTO_TOO_LARGE', evidenceMessages.TOO_LARGE, { photo: [evidenceMessages.TOO_LARGE] })
  } else if (photo.size === 0) add('photo', evidenceMessages.EMPTY)
  if (Object.keys(fields).length || !(photo instanceof Blob) || !key.success || !location.success) {
    throw new ApiError(422, 'VALIDATION_ERROR', 'Data absensi belum valid.', fields)
  }
  let bytes: Uint8Array
  try { bytes = new Uint8Array(await photo.arrayBuffer()) } catch {
    throw new ApiError(422, 'INVALID_PHOTO', evidenceMessages.UNREADABLE, { photo: [evidenceMessages.UNREADABLE] })
  }
  if (!sniffImageType(bytes)) {
    throw new ApiError(422, 'INVALID_PHOTO', evidenceMessages.UNSUPPORTED_TYPE, { photo: [evidenceMessages.UNSUPPORTED_TYPE] })
  }
  const header = readImageHeader(bytes)
  if (!header) throw new ApiError(422, 'INVALID_PHOTO', evidenceMessages.UNREADABLE, { photo: [evidenceMessages.UNREADABLE] })
  const place: AttendanceLocation = { ...location.data }
  return {
    key: key.data,
    location: place,
    // The store keeps its own copy, detached from the File the UI holds.
    evidence: new Blob([bytes], { type: header.type }),
    fingerprint: await fingerprint(bytes, place),
  }
}

// Validation of a profile photo before it is stored: JPG/PNG by content, readable, 2 MiB.
export async function prepareProfilePhoto(input: unknown): Promise<Blob> {
  if (!(input instanceof Blob)) {
    throw new ApiError(422, 'VALIDATION_ERROR', 'Foto profil wajib diisi.', { photo: ['Foto profil wajib diisi.'] })
  }
  const inspection = await inspectEvidence(input, PROFILE_PHOTO_MAX_BYTES)
  if (!inspection.ok) {
    const message = profilePhotoMessages[inspection.issue]
    throw inspection.issue === 'TOO_LARGE'
      ? new ApiError(413, 'PHOTO_TOO_LARGE', message, { photo: [message] })
      : new ApiError(422, 'INVALID_PHOTO', message, { photo: [message] })
  }
  // The store keeps its own copy, detached from the File the UI holds.
  return new Blob([await input.arrayBuffer()], { type: inspection.type })
}

export function createMockAttendance(runtime: MockRuntime): {
  attendance: Pick<ApiClient['attendance'], 'state' | 'calendar' | 'submit' | 'receipt' | 'history'>
  self: ApiClient['employees']['self']
  updateOwnPhoto: ApiClient['employees']['updateOwnPhoto']
} {
  const { snapshot, assertCurrent } = contextGuard(runtime)
  function activeEmployee(snap: Snapshot, employeeId: string): Employee {
    const employee = snap.dataset.employees.find(row => row.id === employeeId)
    if (!employee || !employee.active || employee.deletedAt) {
      throw new ApiError(401, 'UNAUTHENTICATED', 'Silakan masuk terlebih dahulu.')
    }
    // The in-memory profile photo (if any) replaces the persisted null avatar.
    const photo = runtime.store.profilePhotos.get(snap.scenario)?.get(employeeId)
    return { ...clone(employee), avatarUrl: photo ?? employee.avatarUrl } as Employee
  }

  return {
    attendance: {
      state: opt => {
        const snap = snapshot()
        return runtime.transport.request(user => {
          assertCurrent(snap, user)
          const employeeId = employeeOf(user)
          const now = runtime.now()
          return clone(attendanceRules.getAttendanceState(now, recordOf(snap.dataset, employeeId, wibParts(now).date)))
        }, { role: 'EMPLOYEE', opt })
      },

      calendar: (month, opt) => {
        const snap = snapshot()
        return runtime.transport.request(user => {
          assertCurrent(snap, user)
          const employeeId = employeeOf(user)
          return classifyMonth(runtime, snap, employeeId, parseMonth(month))
        }, { role: 'EMPLOYEE', opt })
      },

      // Own history only (the session decides the employee): eligible working days of one month
      // up to today, filtered, sorted, then paginated (lib/attendance/history.ts).
      history: (filter, opt) => {
        const snap = snapshot()
        return runtime.transport.request(user => {
          assertCurrent(snap, user)
          const employeeId = employeeOf(user)
          const parsed = parseHistoryFilter(filter)
          return queryHistory(classifyMonth(runtime, snap, employeeId, parsed.month), parsed)
        }, { role: 'EMPLOYEE', opt })
      },

      receipt: (id, opt) => {
        const snap = snapshot()
        return runtime.transport.request(user => {
          assertCurrent(snap, user)
          const employeeId = employeeOf(user)
          const record = typeof id === 'string' ? snap.dataset.records.find(row => row.id === id) : undefined
          if (!record) throw new ApiError(404, 'RECEIPT_NOT_FOUND', 'Bukti absensi tidak ditemukan.')
          if (record.employeeId !== employeeId) throw new ApiError(403, 'FORBIDDEN', 'Akses tidak diizinkan.')
          // Metadata only: no photo, photo URL or coordinates ever leave for the employee.
          return clone(record)
        }, { role: 'EMPLOYEE', opt })
      },

      submit: (input, opt) => {
        const snap = snapshot()
        const workday = wibParts(runtime.now()).date
        return runtime.transport.request(async user => {
          const employeeId = employeeOf(user)
          const prepared = await prepare(input)
          // ---- Critical section: no await below, so concurrent submits cannot interleave. ----
          assertCurrent(snap, user)
          const now = runtime.now()
          const date = wibParts(now).date
          if (date !== workday) {
            throw new ApiError(409, 'ATTENDANCE_CONTEXT_CHANGED', 'Tanggal kerja berubah saat absensi dikirim. Muat ulang status absensi.')
          }
          const keys = scoped(runtime.store.idempotency, snap.scenario)
          const entryKey = `${employeeId}:${prepared.key}`
          const previous = keys.get(entryKey)
          // Access was checked by the transport; the idempotency lookup comes before the
          // "already recorded" and "window closed" checks so a lost response can be replayed.
          if (previous) {
            if (previous.fingerprint !== prepared.fingerprint) {
              throw new ApiError(409, 'IDEMPOTENCY_KEY_REUSED', 'Kunci pengiriman sudah dipakai untuk data absensi lain.')
            }
            const original = snap.dataset.records.find(row => row.id === previous.recordId)
            if (original) return clone(original)
            keys.delete(entryKey)
          }
          if (!isEligible(snap.dataset, employeeId, date)) {
            throw new ApiError(422, 'NOT_ELIGIBLE', 'Akun Anda belum terdaftar untuk absensi pada tanggal ini.')
          }
          if (recordOf(snap.dataset, employeeId, date)) {
            throw new ApiError(409, 'ALREADY_CHECKED_IN', 'Anda sudah absen hari ini.')
          }
          // Status and lateness are decided here, at commit time, from the server clock.
          const state = attendanceRules.getAttendanceState(now, null)
          if (state.state !== 'TEPAT_WAKTU' && state.state !== 'TERLAMBAT') {
            const message = state.state === 'SUDAH_ABSEN' ? 'Anda sudah absen hari ini.' : windowMessages[state.state]
            throw new ApiError(422, 'ATTENDANCE_WINDOW_CLOSED', message)
          }
          const base = { id: `${employeeId}:${date}`, employeeId, date, checkedInAt: now, locationLabel: coarseLocationLabel(prepared.location) }
          const record: AttendanceRecord = state.state === 'TEPAT_WAKTU'
            ? { ...base, status: 'HADIR', lateMinutes: 0 }
            : { ...base, status: 'TERLAMBAT', lateMinutes: state.lateMinutes }
          snap.dataset.records.push(record)
          try { runtime.store.save(snap.dataset) } catch {
            snap.dataset.records.pop()
            throw new ApiError(500, 'STORE_WRITE_FAILED', 'Absensi belum tersimpan. Silakan coba lagi.')
          }
          // Evidence stays in memory for HRD (S3); localStorage only ever sees the metadata.
          scoped(runtime.store.photos, snap.scenario).set(record.id, prepared.evidence)
          scoped(runtime.store.locations, snap.scenario).set(record.id, prepared.location)
          keys.set(entryKey, { fingerprint: prepared.fingerprint, recordId: record.id })
          return clone(record)
        }, { role: 'EMPLOYEE', opt })
      },
    },

    self: opt => {
      const snap = snapshot()
      return runtime.transport.request(user => {
        assertCurrent(snap, user)
        return activeEmployee(snap, employeeOf(user))
      }, { role: 'EMPLOYEE', opt })
    },

    // Own profile photo only. The Blob stays in memory for this tab (object URL per scenario and
    // employee); nothing reaches localStorage, so a reload shows the initials again.
    updateOwnPhoto: (file, opt) => {
      const snap = snapshot()
      return runtime.transport.request(async user => {
        const employeeId = employeeOf(user)
        const photo = await prepareProfilePhoto(file)
        assertCurrent(snap, user)
        activeEmployee(snap, employeeId)
        storeProfilePhoto(runtime, snap.scenario, employeeId, photo)
        return activeEmployee(snap, employeeId)
      }, { role: 'EMPLOYEE', opt })
    },
  }
}
