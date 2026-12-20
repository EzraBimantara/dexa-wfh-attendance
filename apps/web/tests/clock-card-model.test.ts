import test from 'node:test'
import assert from 'node:assert/strict'
import { attendanceRules as rules } from '../src/lib/attendance/rules'
import { atWib, instantMs } from '../src/lib/date-time/wib'
import type { AttendanceRecord, AttendanceState } from '../src/types'
import {
  actionFor, badgeFor, clockHeading, clockTime, dateLine, poseFor, railDescription, railFraction, railNowLabel,
  railSegments, requirementsFor, scheduleTexts, scheduleTime,
} from '../src/features/attendance/clock-card-model'

const FRIDAY = '2026-12-18'
const SATURDAY = '2026-12-19'
const ms = (date: string, time: string) => instantMs(atWib(date, time))
const stateAt = (time: string, record: AttendanceRecord | null = null, date = FRIDAY) => rules.getAttendanceState(atWib(date, time), record)

function record(time: string): AttendanceRecord {
  const state = rules.getAttendanceState(atWib(FRIDAY, time), null)
  const base = { id: `EMP-001:${FRIDAY}`, employeeId: 'EMP-001', date: FRIDAY, checkedInAt: atWib(FRIDAY, time), locationLabel: null }
  if (state.state === 'TERLAMBAT') return { ...base, status: 'TERLAMBAT', lateMinutes: state.lateMinutes }
  if (state.state === 'TEPAT_WAKTU') return { ...base, status: 'HADIR', lateMinutes: 0 }
  throw new RangeError(time)
}

const states = {
  beforeOpen: stateAt('05:30:00'),
  onTime: stateAt('07:30:00'),
  late: stateAt('08:12:00'),
  closed: stateAt('17:30:00'),
  weekend: stateAt('07:30:00', null, SATURDAY),
  submittedOnTime: stateAt('07:45:10', record('07:30:03')),
  submittedLate: stateAt('08:20:00', record('08:12:40')),
} satisfies Record<string, AttendanceState>

test('fixture states cover every ClockCard state', () => {
  assert.deepEqual(Object.values(states).map(state => state.state),
    ['BELUM_DIBUKA', 'TEPAT_WAKTU', 'TERLAMBAT', 'DITUTUP', 'LIBUR', 'SUDAH_ABSEN', 'SUDAH_ABSEN'])
})

test('poseFor follows the components.md §10.1 table', () => {
  assert.equal(poseFor(states.beforeOpen), 'rest')
  assert.equal(poseFor(states.onTime), 'wave')
  assert.equal(poseFor(states.late), 'working')
  assert.equal(poseFor(states.closed), 'rest')
  assert.equal(poseFor(states.weekend), 'rest')
  assert.equal(poseFor(states.submittedOnTime), 'success')
  assert.equal(poseFor(states.submittedLate), 'success')
})

test('poseFor uses working while loading or on error, error winning over a stale state', () => {
  assert.equal(poseFor(undefined), 'working')
  assert.equal(poseFor(undefined, { loading: true }), 'working')
  assert.equal(poseFor(undefined, { error: true }), 'working')
  assert.equal(poseFor(states.onTime, { error: true }), 'working')
  // A refetch with data keeps the state's pose.
  assert.equal(poseFor(states.onTime, { loading: true }), 'wave')
})

test('requirementsFor waits before a record, in the order Lokasi, Foto, Kirim', () => {
  for (const state of [states.beforeOpen, states.onTime, states.late, states.closed, states.weekend, undefined]) {
    assert.deepEqual(requirementsFor(state), [
      { kind: 'location', state: 'waiting', detail: 'Belum diperbarui' },
      { kind: 'photo', state: 'waiting', detail: 'Belum ada' },
      { kind: 'send', state: 'waiting', detail: 'Menunggu' },
    ])
  }
})

test('requirementsFor marks all tiles done with the record time and no evidence', () => {
  assert.deepEqual(requirementsFor(states.submittedOnTime), [
    { kind: 'location', state: 'done', detail: 'Terkirim' },
    { kind: 'photo', state: 'done', detail: 'Terkirim' },
    { kind: 'send', state: 'done', detail: 'Tercatat 07.30' },
  ])
  assert.equal(requirementsFor(states.submittedLate)[2]?.detail, 'Tercatat 08.12')
})

test('requirementsFor shows loading tiles only while the first state loads', () => {
  assert.deepEqual(requirementsFor(undefined, { loading: true }).map(tile => [tile.kind, tile.state, tile.detail]),
    [['location', 'loading', 'Memuat…'], ['photo', 'loading', 'Memuat…'], ['send', 'loading', 'Memuat…']])
  assert.equal(requirementsFor(undefined, { loading: true, error: true })[0]?.state, 'waiting')
  assert.equal(requirementsFor(states.onTime, { loading: true })[0]?.state, 'waiting')
})

test('schedule texts come from attendanceRules in id-ID format', () => {
  assert.equal(scheduleTime('06:00:00'), '06.00')
  assert.throws(() => scheduleTime('6:00'))
  assert.deepEqual(scheduleTexts, { opens: '06.00', cutoff: '08.00', closes: '17.00', workdays: 'Senin–Jumat' })
  assert.deepEqual(railSegments.map(segment => [segment.title, segment.range]),
    [['Tepat waktu', '06.00–08.00'], ['Terlambat', 'Setelah 08.00'], ['Ditutup', '17.00–06.00']])
})

test('badgeFor texts and tones per DECISIONS 5', () => {
  const at = (time: string, date = FRIDAY) => ms(date, time)
  assert.deepEqual(badgeFor(states.beforeOpen, at('05:30:00')), { text: 'Belum dibuka · Buka 06.00 WIB', tone: 'neutral', pulse: true })
  assert.deepEqual(badgeFor(states.onTime, at('07:30:00')),
    { text: 'Tepat waktu · 00.30.00', tone: 'neutral', pulse: true, hint: ' menuju batas 08.00 WIB' })
  assert.deepEqual(badgeFor(states.late, at('08:12:00')), { text: 'Terlambat 12 menit', tone: 'late', pulse: true })
  assert.deepEqual(badgeFor(states.closed, at('17:30:00')), { text: 'Ditutup · Batas waktu terlewati', tone: 'neutral', pulse: true })
  assert.deepEqual(badgeFor(states.weekend, at('07:30:00', SATURDAY)), { text: 'Libur · Hari kerja Senin–Jumat', tone: 'neutral', pulse: true })
  assert.deepEqual(badgeFor(states.submittedOnTime, at('07:45:10')), { text: 'Sudah absen · Tepat waktu', tone: 'done', pulse: true })
  // The late minutes come from the record (12), never from the current time (20 at 08:20).
  assert.deepEqual(badgeFor(states.submittedLate, at('08:20:00')), { text: 'Sudah absen · Terlambat 12 menit', tone: 'late', pulse: true })
  assert.deepEqual(badgeFor(undefined, null), { text: 'Sinkronisasi', tone: 'neutral', pulse: true })
  assert.deepEqual(badgeFor(undefined, null, { error: true }), { text: 'Belum tersinkron', tone: 'neutral', pulse: false })
  assert.equal(badgeFor(states.onTime, at('07:30:00'), { error: true }).text, 'Belum tersinkron')
})

test('the TEPAT_WAKTU countdown runs to cutoffAt on the displayed whole second', () => {
  const countdown = (time: string, extraMs = 0) => badgeFor(stateAt(time), ms(FRIDAY, time) + extraMs).text
  assert.equal(countdown('07:30:01'), 'Tepat waktu · 00.29.59')
  // 07.30.00.999 still shows 07.30.00 on the clock, so the badge must still read 00.30.00.
  assert.equal(countdown('07:30:00', 999), 'Tepat waktu · 00.30.00')
  assert.equal(countdown('06:00:00'), 'Tepat waktu · 02.00.00')
  assert.equal(countdown('08:00:00'), 'Tepat waktu · 00.00.00')
  // Without a live time the state's own serverNow is used.
  assert.equal(badgeFor(states.onTime, null).text, 'Tepat waktu · 00.30.00')
})

test('railFraction places each window in its own third', () => {
  const at = (time: string) => railFraction(stateAt(time).state, ms(FRIDAY, time))
  const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`)
  close(at('06:00:00'), 0)
  close(at('07:30:00'), 0.25)
  close(at('08:00:00'), 1 / 3)
  close(at('08:12:00'), (1 + 720 / 32400) / 3)
  close(at('12:30:00'), 0.5)
  close(at('16:59:59'), (1 + 32399 / 32400) / 3)
  close(at('17:00:00'), 2 / 3)
  close(at('17:30:00'), (2 + 1800 / 46800) / 3)
  close(at('23:00:00'), (2 + 21600 / 46800) / 3)
  close(at('05:30:00'), (2 + 45000 / 46800) / 3)
  close(at('00:00:00'), (2 + 25200 / 46800) / 3)
  // Never a full rail: the latest instant before opening stays below 1.
  assert.ok(at('05:59:59') < 1)
  // The weekend parks the marker in the middle of the closed third, whatever the time.
  close(railFraction('LIBUR', ms(SATURDAY, '07:30:00')), 5 / 6)
  close(railFraction('LIBUR', ms(SATURDAY, '20:00:00')), 5 / 6)
  // SUDAH_ABSEN keeps tracking the current time.
  close(railFraction('SUDAH_ABSEN', ms(FRIDAY, '12:30:00')), 0.5)
})

test('rail label and text alternative name the current minute and all windows', () => {
  assert.equal(railNowLabel(ms(FRIDAY, '07:30:59')), 'Sekarang 07.30')
  assert.equal(railDescription(ms(FRIDAY, '08:12:00')),
    'Sekarang 08.12 WIB. Jadwal absensi: tepat waktu pukul 06.00 sampai 08.00, terlambat setelah 08.00, ditutup pukul 17.00 sampai 06.00.')
})

test('clockHeading, clockTime and dateLine', () => {
  assert.equal(clockHeading(states.onTime), 'Absensi hari ini')
  assert.equal(clockHeading(undefined), 'Absensi hari ini')
  assert.equal(clockHeading(states.submittedLate), 'Waktu masuk')
  // SUDAH_ABSEN freezes the record time; other states show live server time.
  assert.deepEqual(clockTime(states.submittedOnTime, ms(FRIDAY, '07:45:10')), { text: '07.30.03', dateTime: atWib(FRIDAY, '07:30:03') })
  assert.deepEqual(clockTime(states.onTime, ms(FRIDAY, '07:30:05') + 900), { text: '07.30.05', dateTime: '2026-12-18T00:30:05.000Z' })
  assert.deepEqual(clockTime(undefined, null), { text: '--.--.--' })
  assert.equal(dateLine(states.onTime, ms(FRIDAY, '07:30:00')), 'Jumat, 18 Desember 2026')
  assert.equal(dateLine(states.weekend, ms(SATURDAY, '07:30:00')), 'Sabtu, 19 Desember 2026')
  // 18 Dec 23:30 UTC is already Saturday in WIB.
  assert.equal(dateLine(undefined, Date.parse('2026-12-18T23:30:00Z')), 'Sabtu, 19 Desember 2026')
  assert.equal(dateLine(undefined, null), 'Waktu Indonesia Barat')
})

test('actionFor follows DECISIONS 6 and canSubmit', () => {
  assert.deepEqual(actionFor(states.onTime), { kind: 'start', label: 'Absen sekarang', icon: 'camera' })
  assert.deepEqual(actionFor(states.late), { kind: 'start', label: 'Absen sekarang', icon: 'camera' })
  assert.deepEqual(actionFor(states.beforeOpen), { kind: 'none', label: 'Belum dibuka', icon: 'lock' })
  assert.deepEqual(actionFor(states.closed), { kind: 'none', label: 'Absensi ditutup', icon: 'lock' })
  assert.deepEqual(actionFor(states.weekend), { kind: 'none', label: 'Hari ini libur', icon: 'lock' })
  assert.deepEqual(actionFor(states.submittedLate), { kind: 'receipt', label: 'Lihat bukti', icon: 'receipt', recordId: `EMP-001:${FRIDAY}` })
  assert.deepEqual(actionFor(undefined), { kind: 'none', label: 'Memuat status…', icon: 'retry' })
  assert.deepEqual(actionFor(undefined, { error: true }), { kind: 'retry', label: 'Coba lagi', icon: 'retry' })
  assert.equal(actionFor(states.onTime, { error: true }).kind, 'retry')
})
