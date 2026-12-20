// Pure helpers for the "Absensi WFH" dialog (AttendanceDialog, LocationCard, CameraCapture):
// copy, geometry and the mapping of device answers and dialog facts to what the UI shows.
// No browser API and no attendance rule lives here: the attendance state comes from rules.ts
// through the page, the evidence checks from lib/files/evidence.ts and the location rules from
// the shared submit schema. Nothing here stores or logs a File or coordinates.
import { attendanceLocationSchema } from '../../api/attendance-schema'
import type { AttendanceLocation, AttendanceState } from '../../types'
import { lateLabel } from './labels'

// ---------------------------------------------------------------------------------------------
// Location

// Fresh, precise fix only; the browser answers with TIMEOUT after 9 s once permission is given.
export const GEOLOCATION_OPTIONS: PositionOptions = { enableHighAccuracy: true, timeout: 9000, maximumAge: 0 }
// Safety net for browsers that never answer a dismissed permission prompt.
export const GEOLOCATION_WATCHDOG_MS = 30_000

export type LocationStatus = 'idle' | 'locating' | 'denied' | 'timeout' | 'unavailable' | 'ready'
export type LocationUnavailable = 'no-api' | 'insecure' | 'position'
export type LocationSource = 'gps' | 'simulated'

// GeolocationPositionError codes: 1 PERMISSION_DENIED, 2 POSITION_UNAVAILABLE, 3 TIMEOUT.
export function locationFailure(code: number): { status: 'denied' | 'timeout' | 'unavailable'; reason?: LocationUnavailable } {
  if (code === 1) return { status: 'denied' }
  if (code === 3) return { status: 'timeout' }
  return { status: 'unavailable', reason: 'position' }
}

export function locationSupport(env: { hasApi: boolean; secure: boolean }): LocationUnavailable | null {
  if (!env.hasApi) return 'no-api'
  return env.secure ? null : 'insecure'
}

export const locationMessages = {
  denied: 'Akses lokasi ditolak. Izinkan lokasi untuk situs ini lewat ikon di samping alamat browser, lalu tekan Gunakan lokasi saat ini.',
  timeout: 'Lokasi belum didapat dalam 9 detik. Pastikan layanan lokasi perangkat aktif, lalu coba lagi.',
  'no-api': 'Browser ini tidak mendukung lokasi. Buka aplikasi di browser lain untuk absensi.',
  insecure: 'Lokasi hanya dapat diminta melalui HTTPS atau localhost. Buka aplikasi lewat alamat yang aman.',
  position: 'Perangkat belum dapat menentukan lokasi. Aktifkan layanan lokasi, lalu coba lagi.',
} as const

export function locationMessage(status: LocationStatus, reason?: LocationUnavailable): string | null {
  if (status === 'denied') return locationMessages.denied
  if (status === 'timeout') return locationMessages.timeout
  if (status === 'unavailable') return locationMessages[reason ?? 'position']
  return null
}

// A device fix as the submit payload. capturedAt is metadata only (the server decides the
// attendance time); a missing or odd device timestamp falls back to the server clock.
// Anything the shared submit schema would reject is not a usable fix.
export function locationFromFix(
  coords: { latitude: number; longitude: number; accuracy: number }, timestamp: number, fallbackMs: number | null,
): AttendanceLocation | null {
  const at = Number.isFinite(timestamp) && timestamp > 0 ? timestamp : fallbackMs
  if (at === null) return null
  let capturedAt: string
  try { capturedAt = new Date(at).toISOString() } catch { return null }
  const candidate: AttendanceLocation = { latitude: coords.latitude, longitude: coords.longitude, accuracyMeters: coords.accuracy, capturedAt }
  return attendanceLocationSchema.safeParse(candidate).success ? candidate : null
}

// The explicit DEV + mock simulation, stamped with the server clock.
export function simulatedFix(source: { latitude: number; longitude: number; accuracyMeters: number }, nowMs: number): AttendanceLocation | null {
  return locationFromFix({ latitude: source.latitude, longitude: source.longitude, accuracy: source.accuracyMeters }, nowMs, null)
}

// 04D: the accuracy circle grows 1.6 px per metre from 42 px, kept between 52 and 108 px
// (±20 m → 74 px, ±18 m → 70.8 px).
export const ACCURACY_CIRCLE = { min: 52, max: 108 } as const
export function accuracyDiameter(accuracyMeters: number): number {
  const metres = Number.isFinite(accuracyMeters) && accuracyMeters >= 0 ? accuracyMeters : Number.POSITIVE_INFINITY
  return Math.min(ACCURACY_CIRCLE.max, Math.max(ACCURACY_CIRCLE.min, 42 + metres * 1.6))
}

// "-7.25750, 112.75210" (5 decimals, as in 04D).
export function formatCoordinates(location: Pick<AttendanceLocation, 'latitude' | 'longitude'>): string {
  return `${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)}`
}

// "±18 m", "±1.250 m" (non-breaking space: the value never wraps away from its unit)
export function formatAccuracy(accuracyMeters: number): string {
  return `±${Math.round(accuracyMeters).toLocaleString('id-ID')}\u00a0m`
}

// ---------------------------------------------------------------------------------------------
// Camera and photo

export const CAPTURE = { maxEdge: 1280, type: 'image/jpeg', quality: 0.9, fileName: 'foto-absensi.jpg' } as const

// Canvas size for a captured frame: at most 1280 px on the long edge, never upscaled.
export function captureSize(width: number, height: number, maxEdge: number = CAPTURE.maxEdge): { width: number; height: number } | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null
  const scale = Math.min(1, maxEdge / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

export type CameraIssue = 'denied' | 'no-api' | 'insecure' | 'no-camera' | 'failed' | 'ended' | 'no-frame' | 'capture-failed'

export function cameraSupport(env: { hasApi: boolean; secure: boolean }): 'no-api' | 'insecure' | null {
  if (!env.hasApi) return 'no-api'
  return env.secure ? null : 'insecure'
}

// getUserMedia rejections (DOMException names, including legacy Chrome names).
export function cameraFailure(error: unknown): CameraIssue {
  const name = typeof error === 'object' && error !== null && 'name' in error ? String((error as { name: unknown }).name) : ''
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') return 'denied'
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') return 'no-camera'
  return 'failed'
}

export const cameraMessages: Record<CameraIssue, string> = {
  denied: 'Akses kamera ditolak. Izinkan kamera atau unggah foto.',
  'no-api': 'Kamera tidak didukung browser ini. Unggah foto sebagai gantinya.',
  insecure: 'Kamera hanya tersedia melalui HTTPS atau localhost. Unggah foto sebagai gantinya.',
  'no-camera': 'Kamera tidak ditemukan di perangkat ini. Unggah foto sebagai gantinya.',
  failed: 'Kamera tidak bisa dibuka. Tutup aplikasi lain yang memakai kamera, lalu coba lagi atau unggah foto.',
  ended: 'Kamera terputus. Coba lagi atau unggah foto.',
  'no-frame': 'Tunggu sampai gambar kamera terlihat.',
  'capture-failed': 'Foto belum dapat diambil. Silakan coba lagi.',
}

// Unavailable means the camera cannot be offered here at all (upload stays available).
export function cameraUnavailable(issue: CameraIssue | null): boolean {
  return issue === 'no-api' || issue === 'insecure' || issue === 'no-camera'
}

export type PhotoPhase = 'idle' | 'requesting' | 'live' | 'checking' | 'preview'
export type PhotoSource = 'camera' | 'upload'
// The states named by components.md §10.4 (plus 'checking' while an upload is decoded).
export type CameraView = 'idle' | 'requesting' | 'live' | 'retake' | 'checking' | 'preview' | 'denied' | 'unavailable' | 'invalid' | 'disabled'

export function cameraView(input: {
  phase: PhotoPhase; retaking: boolean; disabled: boolean; supported: boolean
  cameraIssue: CameraIssue | null; uploadIssue: boolean; fieldError: boolean
}): CameraView {
  if (input.disabled) return 'disabled'
  if (input.phase === 'preview') return input.fieldError ? 'invalid' : 'preview'
  if (input.phase === 'requesting' || input.phase === 'live') return input.retaking ? 'retake' : input.phase
  if (input.phase === 'checking') return 'checking'
  if (input.uploadIssue) return 'invalid'
  if (!input.supported || cameraUnavailable(input.cameraIssue)) return 'unavailable'
  if (input.cameraIssue === 'denied') return 'denied'
  return 'idle'
}

export const photoSourceLabels: Record<PhotoSource, string> = { camera: 'Kamera', upload: 'Unggahan' }

// ---------------------------------------------------------------------------------------------
// Requirement chips, prediction and the confirm reason

export type Tone = 'ready' | 'busy' | 'idle'

export function locationChip(status: LocationStatus, invalid: boolean): { label: string; tone: Tone } {
  if (status === 'locating') return { label: 'Mencari…', tone: 'busy' }
  if (status === 'ready') return invalid ? { label: 'Perlu diperbarui', tone: 'idle' } : { label: 'Tersedia', tone: 'ready' }
  return { label: 'Diperlukan', tone: 'idle' }
}

// `flagged`: the server refused the photo that is shown (it has to be replaced).
export function photoChip(view: CameraView, ready: boolean, flagged = false): { label: string; tone: Tone } {
  if (ready) return { label: 'Siap', tone: 'ready' }
  if (view === 'live' || view === 'retake') return { label: 'Kamera aktif', tone: 'busy' }
  if (view === 'requesting' || view === 'checking') return { label: 'Memuat…', tone: 'busy' }
  if (flagged) return { label: 'Perlu diganti', tone: 'idle' }
  return { label: 'Diperlukan', tone: 'idle' }
}

export function requirementsLabel(count: number): string {
  return `${count} dari 2 terpenuhi`
}

export type PredictionIntent = 'hadir' | 'terlambat' | 'neutral'

// Display-only prediction from the live state the page derives with rules.ts. The server
// decides the recorded status at commit.
export function predictionFor(state: AttendanceState | undefined): { label: string; intent: PredictionIntent; loading?: true } {
  if (!state) return { label: 'Memuat status…', intent: 'neutral', loading: true }
  switch (state.state) {
    case 'TEPAT_WAKTU': return { label: 'Akan tercatat: Hadir', intent: 'hadir' }
    case 'TERLAMBAT': return { label: `Akan tercatat: ${lateLabel(state.lateMinutes)}`, intent: 'terlambat' }
    case 'DITUTUP': return { label: 'Absensi ditutup', intent: 'neutral' }
    case 'BELUM_DIBUKA': return { label: 'Absensi belum dibuka', intent: 'neutral' }
    case 'LIBUR': return { label: 'Hari libur', intent: 'neutral' }
    case 'SUDAH_ABSEN': return { label: 'Sudah absen', intent: 'neutral' }
  }
}

export const confirmReasons = {
  busy: 'Mengirim absensi…',
  loading: 'Memuat status absensi…',
  notOpen: 'Absensi sedang tidak dibuka.',
  recorded: 'Absensi hari ini sudah tercatat.',
  dateChanged: 'Tanggal sudah berganti. Tutup dialog, lalu mulai absensi lagi.',
  both: 'Lengkapi lokasi dan foto terlebih dahulu.',
  location: 'Lengkapi lokasi terlebih dahulu.',
  locating: 'Menunggu lokasi…',
  locationInvalid: 'Perbarui lokasi terlebih dahulu.',
  photo: 'Lengkapi foto terlebih dahulu.',
  photoInvalid: 'Ganti foto terlebih dahulu.',
} as const

export type EvidenceReadiness = 'ready' | 'missing' | 'pending' | 'invalid'

// The first reason that blocks "Konfirmasi absensi", or null when it may be pressed.
// `blocked` is a server answer that ends this attempt (window closed, not eligible).
export function confirmReason(input: {
  busy: boolean; state: AttendanceState | undefined; blocked: string | null; dateChanged: boolean
  location: EvidenceReadiness; photo: EvidenceReadiness
}): string | null {
  if (input.busy) return confirmReasons.busy
  if (input.blocked) return input.blocked
  if (input.dateChanged) return confirmReasons.dateChanged
  if (!input.state) return confirmReasons.loading
  if (input.state.state === 'SUDAH_ABSEN') return confirmReasons.recorded
  if (!input.state.canSubmit) return confirmReasons.notOpen
  const location = input.location === 'ready', photo = input.photo === 'ready'
  if (!location && !photo) return confirmReasons.both
  if (!location) return input.location === 'pending' ? confirmReasons.locating : input.location === 'invalid' ? confirmReasons.locationInvalid : confirmReasons.location
  if (!photo) return input.photo === 'invalid' ? confirmReasons.photoInvalid : confirmReasons.photo
  return null
}

export const dialogCopy = {
  note: 'Status dan jam absensi ditentukan server saat Anda menekan Konfirmasi absensi. Foto dan lokasi presisi hanya dapat dilihat Admin HRD.',
} as const
