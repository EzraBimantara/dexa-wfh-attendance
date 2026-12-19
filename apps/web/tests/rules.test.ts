import test from 'node:test'
import assert from 'node:assert/strict'
import { attendanceRules as rules } from '../src/lib/attendance/rules'
import { atWib, wibParts } from '../src/lib/date-time/wib'
import type { AttendanceRecord, AttendanceState } from '../src/types'

const date = '2026-12-18'
const vectors: readonly [string, AttendanceState['state'], number | null][] = [
  ['05:59:59', 'BELUM_DIBUKA', null], ['06:00:00', 'TEPAT_WAKTU', 0],
  ['08:00:00', 'TEPAT_WAKTU', 0], ['08:00:01', 'TERLAMBAT', 1],
  ['08:01:01', 'TERLAMBAT', 1], ['08:12:00', 'TERLAMBAT', 12],
  ['16:59:59', 'TERLAMBAT', 539], ['17:00:00', 'DITUTUP', null],
]
for (const [time, expected, minutes] of vectors) {
  test(`WIB boundary ${time}: ${expected}`, () => {
    const state = rules.getAttendanceState(atWib(date, time), null)
    assert.equal(state.state, expected)
    assert.equal(state.canSubmit, minutes !== null)
    if (state.state === 'TERLAMBAT') assert.equal(state.lateMinutes, minutes)
    if (state.state === 'BELUM_DIBUKA') assert.equal(state.opensAt, atWib(date, '06:00:00'))
    if (state.state === 'TEPAT_WAKTU') assert.equal(state.cutoffAt, atWib(date, '08:00:00'))
  })
}

const record: AttendanceRecord = { id: 'test', employeeId: 'EMP-001', date,
  checkedInAt: atWib(date, '07:30:00'), status: 'HADIR', lateMinutes: 0, locationLabel: null }

test('valid record overrides closed state and remains recorded', () => {
  const now = atWib(date, '17:30:00')
  assert.equal(rules.getAttendanceState(now, record).state, 'SUDAH_ABSEN')
  assert.equal(rules.classifyDay({ date, serverNow: now, eligible: true, record }).kind, 'RECORDED')
})
test('future, another-day and out-of-window records do not override clock', () => {
  assert.equal(rules.getAttendanceState(atWib(date, '06:00:00'), record).state, 'TEPAT_WAKTU')
  assert.equal(rules.getAttendanceState('2026-12-21T07:30:00+07:00', record).state, 'TEPAT_WAKTU')
  assert.equal(rules.getAttendanceState(atWib(date, '17:30:00'), { ...record, checkedInAt: atWib(date, '05:30:00') }).state, 'DITUTUP')
})
test('Saturday and Sunday are LIBUR', () => {
  for (const date of ['2026-12-19', '2026-12-20']) {
    const serverNow = atWib(date, '07:30:00')
    assert.equal(rules.getAttendanceState(serverNow, null).state, 'LIBUR')
    assert.equal(rules.classifyDay({ date, serverNow, eligible: true, record: null }).kind, 'LIBUR')
  }
})
test('equivalent UTC and WIB instants produce the same decision', () => {
  const utc = rules.getAttendanceState('2026-12-18T01:00:01Z', null)
  const wib = rules.getAttendanceState('2026-12-18T08:00:01+07:00', null)
  assert.deepEqual({ ...utc, serverNow: '' }, { ...wib, serverNow: '' })
  assert.equal(wibParts('2026-12-17T23:00:00Z').date, date)
})
test('WIB midnight rolls over independently of UTC date', () => {
  assert.equal(wibParts('2026-12-18T16:59:59Z').date, '2026-12-18')
  assert.equal(wibParts('2026-12-18T17:00:00Z').date, '2026-12-19')
  assert.equal(rules.getAttendanceState('2026-12-18T17:00:00Z', record).state, 'LIBUR')
})
test('empty today before opening is pending; closed today has no business status; past is no-record', () => {
  const classify = (now: string) => rules.classifyDay({ date, serverNow: now, eligible: true, record: null })
  assert.deepEqual(classify(atWib(date, '05:30:00')), { date, kind: 'UNRECORDED', status: 'BELUM_ABSEN' })
  assert.deepEqual(classify(atWib(date, '16:59:59')), { date, kind: 'UNRECORDED', status: 'BELUM_ABSEN' })
  assert.deepEqual(classify(atWib(date, '17:00:00')), { date, kind: 'CLOSED_TODAY' })
  assert.deepEqual(classify('2026-12-19T00:00:00+07:00'), { date, kind: 'UNRECORDED', status: 'TANPA_CATATAN' })
})
test('future, inactive historical dates and weekends have no business status', () => {
  const base = { serverNow: atWib(date, '08:12:00'), eligible: true, record: null }
  assert.deepEqual(rules.classifyDay({ ...base, date: '2026-12-21' }), { date: '2026-12-21', kind: 'FUTURE' })
  assert.deepEqual(rules.classifyDay({ ...base, date: '2026-12-17', eligible: false }), { date: '2026-12-17', kind: 'INELIGIBLE' })
  assert.deepEqual(rules.classifyDay({ ...base, date: '2026-12-13' }), { date: '2026-12-13', kind: 'LIBUR' })
})
test('invalid dates and instants without timezone are rejected', () => {
  assert.throws(() => rules.getAttendanceState('2026-12-18T08:00:00', null), RangeError)
  assert.throws(() => rules.getAttendanceState('2026-12-18T24:00:00Z', null), RangeError)
  assert.throws(() => rules.getAttendanceState('2026-02-30T08:00:00+07:00', null), RangeError)
  assert.throws(() => rules.classifyDay({ date: '2026-02-30', serverNow: atWib(date, '08:00:00'), eligible: true, record: null }), RangeError)
})
