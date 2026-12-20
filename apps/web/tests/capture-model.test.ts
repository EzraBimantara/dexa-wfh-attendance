import test from 'node:test'
import assert from 'node:assert/strict'
import {
  accuracyDiameter, cameraFailure, cameraSupport, cameraView, captureSize, confirmReason, confirmReasons, formatAccuracy,
  formatCoordinates, GEOLOCATION_OPTIONS, locationChip, locationFailure, locationFromFix, locationMessage, locationSupport,
  photoChip, predictionFor, requirementsLabel, simulatedFix,
} from '../src/features/attendance/capture-model'
import { attendanceRules } from '../src/lib/attendance/rules'
import { atWib } from '../src/lib/date-time/wib'
import type { AttendanceRecord, AttendanceState } from '../src/types'

const at = (time: string, record: AttendanceRecord | null = null, date = '2026-12-18'): AttendanceState =>
  attendanceRules.getAttendanceState(atWib(date, time), record)

test('geolocation options: fresh, precise, 9 s', () => {
  assert.deepEqual(GEOLOCATION_OPTIONS, { enableHighAccuracy: true, timeout: 9000, maximumAge: 0 })
})

test('geolocation errors map to denied / unavailable / timeout; support needs API and a secure origin', () => {
  assert.deepEqual(locationFailure(1), { status: 'denied' })
  assert.deepEqual(locationFailure(2), { status: 'unavailable', reason: 'position' })
  assert.deepEqual(locationFailure(3), { status: 'timeout' })
  assert.deepEqual(locationFailure(99), { status: 'unavailable', reason: 'position' })
  assert.equal(locationSupport({ hasApi: false, secure: true }), 'no-api')
  assert.equal(locationSupport({ hasApi: true, secure: false }), 'insecure')
  assert.equal(locationSupport({ hasApi: true, secure: true }), null)
  assert.match(locationMessage('denied') ?? '', /^Akses lokasi ditolak\. Izinkan lokasi/)
  assert.match(locationMessage('unavailable', 'insecure') ?? '', /HTTPS atau localhost/)
  assert.equal(locationMessage('ready'), null)
  assert.equal(locationMessage('idle'), null)
})

test('a device fix becomes a valid submit location; out-of-range or non-finite fixes are refused', () => {
  const fix = locationFromFix({ latitude: -7.2575, longitude: 112.7521, accuracy: 18 }, Date.UTC(2026, 11, 18, 0, 30), null)
  assert.deepEqual(fix, { latitude: -7.2575, longitude: 112.7521, accuracyMeters: 18, capturedAt: '2026-12-18T00:30:00.000Z' })
  // A missing device timestamp falls back to the server clock, never to the device clock.
  assert.equal(locationFromFix({ latitude: 0, longitude: 0, accuracy: 5 }, Number.NaN, Date.UTC(2026, 11, 18))?.capturedAt, '2026-12-18T00:00:00.000Z')
  assert.equal(locationFromFix({ latitude: 0, longitude: 0, accuracy: 5 }, 0, null), null)
  assert.equal(locationFromFix({ latitude: 91, longitude: 0, accuracy: 5 }, 1, null), null)
  assert.equal(locationFromFix({ latitude: 0, longitude: -181, accuracy: 5 }, 1, null), null)
  assert.equal(locationFromFix({ latitude: 0, longitude: 0, accuracy: -1 }, 1, null), null)
  assert.equal(locationFromFix({ latitude: Number.NaN, longitude: 0, accuracy: 5 }, 1, null), null)
  assert.equal(locationFromFix({ latitude: 0, longitude: 0, accuracy: Number.POSITIVE_INFINITY }, 1, null), null)
  assert.equal(locationFromFix({ latitude: 0, longitude: 0, accuracy: 5 }, 9e15, null), null)
})

test('the simulated fix is stamped with the server clock and keeps the given coordinates', () => {
  const nowMs = Date.UTC(2026, 11, 18, 0, 30, 5)
  const fix = simulatedFix({ latitude: -7.2575, longitude: 112.7521, accuracyMeters: 18 }, nowMs)
  assert.deepEqual(fix, { latitude: -7.2575, longitude: 112.7521, accuracyMeters: 18, capturedAt: '2026-12-18T00:30:05.000Z' })
  assert.notEqual(simulatedFix({ latitude: -7.2575, longitude: 112.7521, accuracyMeters: 18 }, nowMs), fix, 'every choice is a new object')
})

test('accuracy circle follows 04D: 42 + 1.6 px per metre, between 52 and 108 px', () => {
  assert.equal(accuracyDiameter(20), 74)
  assert.ok(Math.abs(accuracyDiameter(18) - 70.8) < 1e-9)
  assert.equal(accuracyDiameter(0), 52)
  assert.equal(accuracyDiameter(6.25), 52)
  assert.equal(accuracyDiameter(41.25), 108)
  assert.equal(accuracyDiameter(5000), 108)
  assert.equal(accuracyDiameter(Number.NaN), 108)
  assert.equal(accuracyDiameter(-3), 108)
})

test('text equivalents: 5-decimal coordinates and rounded accuracy', () => {
  assert.equal(formatCoordinates({ latitude: -7.2575, longitude: 112.7521 }), '-7.25750, 112.75210')
  assert.equal(formatAccuracy(17.6), '±18\u00a0m')
  assert.equal(formatAccuracy(1250), '±1.250\u00a0m')
})

test('capture size: at most 1280 px on the long edge, never upscaled, invalid frames refused', () => {
  assert.deepEqual(captureSize(1920, 1080), { width: 1280, height: 720 })
  assert.deepEqual(captureSize(960, 1280), { width: 960, height: 1280 })
  assert.deepEqual(captureSize(640, 480), { width: 640, height: 480 })
  assert.deepEqual(captureSize(4000, 3000), { width: 1280, height: 960 })
  assert.equal(captureSize(0, 480), null)
  assert.equal(captureSize(640, Number.NaN), null)
})

test('camera support and getUserMedia failures', () => {
  assert.equal(cameraSupport({ hasApi: false, secure: true }), 'no-api')
  assert.equal(cameraSupport({ hasApi: true, secure: false }), 'insecure')
  assert.equal(cameraSupport({ hasApi: true, secure: true }), null)
  assert.equal(cameraFailure({ name: 'NotAllowedError' }), 'denied')
  assert.equal(cameraFailure({ name: 'SecurityError' }), 'denied')
  assert.equal(cameraFailure({ name: 'NotFoundError' }), 'no-camera')
  assert.equal(cameraFailure({ name: 'OverconstrainedError' }), 'no-camera')
  assert.equal(cameraFailure({ name: 'NotReadableError' }), 'failed')
  assert.equal(cameraFailure(new TypeError('x')), 'failed')
  assert.equal(cameraFailure(null), 'failed')
})

test('camera view names every components.md §10.4 state', () => {
  const base = { phase: 'idle' as const, retaking: false, disabled: false, supported: true, cameraIssue: null, uploadIssue: false, fieldError: false }
  assert.equal(cameraView(base), 'idle')
  assert.equal(cameraView({ ...base, phase: 'requesting' }), 'requesting')
  assert.equal(cameraView({ ...base, phase: 'live' }), 'live')
  assert.equal(cameraView({ ...base, phase: 'live', retaking: true }), 'retake')
  assert.equal(cameraView({ ...base, phase: 'preview' }), 'preview')
  assert.equal(cameraView({ ...base, phase: 'preview', fieldError: true }), 'invalid')
  assert.equal(cameraView({ ...base, uploadIssue: true }), 'invalid')
  assert.equal(cameraView({ ...base, cameraIssue: 'denied' }), 'denied')
  assert.equal(cameraView({ ...base, cameraIssue: 'no-camera' }), 'unavailable')
  assert.equal(cameraView({ ...base, supported: false }), 'unavailable')
  assert.equal(cameraView({ ...base, phase: 'preview', disabled: true }), 'disabled')
  assert.equal(cameraView({ ...base, phase: 'checking' }), 'checking')
})

test('requirement chips and count', () => {
  assert.deepEqual(locationChip('idle', false), { label: 'Diperlukan', tone: 'idle' })
  assert.deepEqual(locationChip('locating', false), { label: 'Mencari…', tone: 'busy' })
  assert.deepEqual(locationChip('ready', false), { label: 'Tersedia', tone: 'ready' })
  assert.deepEqual(locationChip('ready', true), { label: 'Perlu diperbarui', tone: 'idle' })
  assert.deepEqual(locationChip('denied', false), { label: 'Diperlukan', tone: 'idle' })
  assert.deepEqual(photoChip('preview', true), { label: 'Siap', tone: 'ready' })
  assert.deepEqual(photoChip('live', false), { label: 'Kamera aktif', tone: 'busy' })
  assert.deepEqual(photoChip('requesting', false), { label: 'Memuat…', tone: 'busy' })
  assert.deepEqual(photoChip('invalid', false, true), { label: 'Perlu diganti', tone: 'idle' })
  assert.deepEqual(photoChip('invalid', false), { label: 'Diperlukan', tone: 'idle' })
  assert.equal(requirementsLabel(0), '0 dari 2 terpenuhi')
  assert.equal(requirementsLabel(2), '2 dari 2 terpenuhi')
})

test('prediction pill follows the live state from rules.ts (boundaries 08:00:00 / 08:00:01 / 17:00)', () => {
  assert.deepEqual(predictionFor(undefined), { label: 'Memuat status…', intent: 'neutral', loading: true })
  assert.deepEqual(predictionFor(at('08:00:00')), { label: 'Akan tercatat: Hadir', intent: 'hadir' })
  assert.deepEqual(predictionFor(at('08:00:01')), { label: 'Akan tercatat: Terlambat 1 menit', intent: 'terlambat' })
  assert.deepEqual(predictionFor(at('08:12:00')), { label: 'Akan tercatat: Terlambat 12 menit', intent: 'terlambat' })
  assert.deepEqual(predictionFor(at('17:00:00')), { label: 'Absensi ditutup', intent: 'neutral' })
  assert.equal(predictionFor(at('05:59:59')).intent, 'neutral')
  assert.equal(predictionFor(at('07:30:00', null, '2026-12-19')).label, 'Hari libur')
})

test('confirm reason: busy, blocked, date change, state, then missing evidence', () => {
  const open = at('07:30:00')
  const ready = { busy: false, state: open, blocked: null, dateChanged: false, location: 'ready', photo: 'ready' } as const
  assert.equal(confirmReason(ready), null)
  assert.equal(confirmReason({ ...ready, busy: true }), confirmReasons.busy)
  assert.equal(confirmReason({ ...ready, blocked: 'Absensi hari ini sudah ditutup pukul 17.00 WIB.' }), 'Absensi hari ini sudah ditutup pukul 17.00 WIB.')
  assert.equal(confirmReason({ ...ready, dateChanged: true }), confirmReasons.dateChanged)
  assert.equal(confirmReason({ ...ready, state: undefined }), confirmReasons.loading)
  assert.equal(confirmReason({ ...ready, state: at('17:00:00') }), 'Absensi sedang tidak dibuka.')
  assert.equal(confirmReason({ ...ready, state: at('05:59:59') }), 'Absensi sedang tidak dibuka.')
  assert.equal(confirmReason({ ...ready, location: 'missing', photo: 'missing' }), 'Lengkapi lokasi dan foto terlebih dahulu.')
  assert.equal(confirmReason({ ...ready, location: 'pending', photo: 'missing' }), 'Lengkapi lokasi dan foto terlebih dahulu.')
  assert.equal(confirmReason({ ...ready, location: 'missing' }), confirmReasons.location)
  assert.equal(confirmReason({ ...ready, location: 'pending' }), confirmReasons.locating)
  assert.equal(confirmReason({ ...ready, location: 'invalid' }), confirmReasons.locationInvalid)
  assert.equal(confirmReason({ ...ready, photo: 'missing' }), confirmReasons.photo)
  assert.equal(confirmReason({ ...ready, photo: 'pending' }), confirmReasons.photo)
  assert.equal(confirmReason({ ...ready, photo: 'invalid' }), confirmReasons.photoInvalid)
  const recorded: AttendanceRecord = { id: 'EMP-001:2026-12-18', employeeId: 'EMP-001', date: '2026-12-18', checkedInAt: atWib('2026-12-18', '07:30:03'), locationLabel: null, status: 'HADIR', lateMinutes: 0 }
  assert.equal(at('07:45:00', recorded).state, 'SUDAH_ABSEN')
  assert.equal(confirmReason({ ...ready, state: at('07:45:00', recorded) }), confirmReasons.recorded)
  assert.equal(predictionFor(at('07:45:00', recorded)).label, 'Sudah absen')
  // A boundary passing while the form is complete blocks it without touching the evidence.
  assert.equal(confirmReason({ ...ready, state: at('16:59:59') }), null)
})
