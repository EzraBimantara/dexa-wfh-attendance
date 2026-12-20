import test from 'node:test'
import assert from 'node:assert/strict'
import {
  calendarView, calendarWeeks, coverageNote, dayInfo, daysForMonth, daysInMonth, filterNote, initialFocus,
  isDimmed, isGridKey, leadingBlanks, legendCounts, moveFocus, panelPlacement, shiftMonth, weekdays,
} from '../src/features/attendance/calendar-model'
import { attendanceRules as rules } from '../src/lib/attendance/rules'
import { atWib } from '../src/lib/date-time/wib'
import type { AttendanceDay, AttendanceRecord, LocalDate } from '../src/types'

// Days are classified by rules.ts exactly as the API does; the model only reads them.
const TODAY = '2026-12-18'
function checkIn(date: LocalDate, time: string): AttendanceRecord {
  const checkedInAt = atWib(date, time)
  const state = rules.getAttendanceState(checkedInAt, null)
  const base = { id: `EMP-001:${date}`, employeeId: 'EMP-001', date, checkedInAt, locationLabel: null }
  if (state.state === 'TERLAMBAT') return { ...base, status: 'TERLAMBAT', lateMinutes: state.lateMinutes }
  if (state.state === 'TEPAT_WAKTU') return { ...base, status: 'HADIR', lateMinutes: 0 }
  throw new RangeError(time)
}
const history: Record<LocalDate, string | null> = {
  '2026-12-07': '07:00:00', '2026-12-08': '08:10:00', '2026-12-09': '07:00:00', '2026-12-10': null,
  '2026-12-11': '07:05:00', '2026-12-14': '07:38:00', '2026-12-15': '07:49:00', '2026-12-16': '08:03:44',
  '2026-12-17': '07:28:01',
}
function december(serverTime: string, today: AttendanceRecord | null = null): AttendanceDay[] {
  return Array.from({ length: 31 }, (_, index) => {
    const date = `2026-12-${String(index + 1).padStart(2, '0')}`
    const time = history[date]
    const record = date === TODAY ? today : time ? checkIn(date, time) : null
    return rules.classifyDay({ date, serverNow: atWib(TODAY, serverTime), eligible: date >= '2026-12-05', record })
  })
}
const morning = december('07:30:00')
const find = (days: readonly AttendanceDay[], date: LocalDate) => {
  const day = days.find(item => item.date === date)
  assert.ok(day, date)
  return day
}

test('month geometry: Monday-first leading blanks and day counts', () => {
  assert.deepEqual([daysInMonth('2026-12'), leadingBlanks('2026-12')], [31, 1]) // starts on Tuesday
  assert.deepEqual([daysInMonth('2026-11'), leadingBlanks('2026-11')], [30, 6]) // starts on Sunday
  assert.deepEqual([daysInMonth('2027-02'), leadingBlanks('2027-02')], [28, 0]) // starts on Monday
  assert.equal(daysInMonth('2028-02'), 29)
  assert.throws(() => daysInMonth('2026-13'), RangeError)
  assert.throws(() => leadingBlanks('2026-1'), RangeError)
})

test('week rows always hold seven cells with leading and trailing blanks', () => {
  const dec = calendarWeeks('2026-12', morning)
  assert.equal(dec.length, 5)
  assert.ok(dec.every(row => row.length === 7))
  assert.equal(dec[0]?.[0]?.type, 'blank')
  assert.deepEqual(dec[0]?.[1], { type: 'date', key: '2026-12-01', date: '2026-12-01', dayNumber: 1, row: 0, column: 1, day: find(morning, '2026-12-01') })
  assert.deepEqual(dec[4]?.map(cell => cell.type === 'date' ? cell.dayNumber : null), [28, 29, 30, 31, null, null, null])
  const dates = dec.flat().flatMap(cell => cell.type === 'date' ? [cell.date] : [])
  assert.equal(dates.length, 31)
  assert.deepEqual(dates, [...dates].sort())
  assert.equal(calendarWeeks('2026-11').length, 6)
  assert.equal(calendarWeeks('2027-02').length, 4)
  // Without data (loading) every date still has its place, without a day.
  assert.ok(calendarWeeks('2026-12').flat().every(cell => cell.type === 'blank' || cell.day === undefined))
})

test('stale data from another month is never shown under the selected month', () => {
  assert.equal(daysForMonth('2026-12', morning), morning)
  assert.equal(daysForMonth('2026-11', morning), undefined)
  assert.equal(daysForMonth('2026-12', undefined), undefined)
  assert.deepEqual(daysForMonth('2026-12', []), [])
})

test('view: data first, then loading (also a retry), error and empty', () => {
  assert.equal(calendarView(morning, {}), 'ready')
  assert.equal(calendarView(morning, { loading: true, error: true }), 'ready')
  assert.equal(calendarView(undefined, { loading: true }), 'loading')
  assert.equal(calendarView(undefined, {}), 'loading')
  assert.equal(calendarView(undefined, { error: true }), 'error')
  assert.equal(calendarView(undefined, { error: true, loading: true }), 'loading')
  assert.equal(calendarView([], { error: true }), 'error')
  assert.equal(calendarView([], { loading: true }), 'loading')
  assert.equal(calendarView([], {}), 'empty')
})

test('legend counts the whole month before filtering; CLOSED_TODAY counts for no chip', () => {
  assert.deepEqual(legendCounts(morning), { HADIR: 6, TERLAMBAT: 2, BELUM_ABSEN: 1, TANPA_CATATAN: 1 })
  assert.deepEqual(legendCounts(december('17:30:00')), { HADIR: 6, TERLAMBAT: 2, BELUM_ABSEN: 0, TANPA_CATATAN: 1 })
  assert.equal(find(december('17:30:00'), TODAY).kind, 'CLOSED_TODAY')
  assert.deepEqual(legendCounts(december('08:20:00', checkIn(TODAY, '08:12:40'))), { HADIR: 6, TERLAMBAT: 3, BELUM_ABSEN: 0, TANPA_CATATAN: 1 })
})

test('a filter dims every day without the chosen status, CLOSED_TODAY and LIBUR included', () => {
  assert.ok(morning.every(day => !isDimmed(day)))
  const late = morning.filter(day => !isDimmed(day, 'TERLAMBAT')).map(day => day.date)
  assert.deepEqual(late, ['2026-12-08', '2026-12-16'])
  const closed = find(december('17:30:00'), TODAY)
  assert.equal(isDimmed(closed), false)
  for (const status of ['HADIR', 'TERLAMBAT', 'BELUM_ABSEN', 'TANPA_CATATAN'] as const) assert.equal(isDimmed(closed, status), true)
  assert.equal(isDimmed(find(morning, '2026-12-12'), 'HADIR'), true)
  assert.equal(isDimmed(find(morning, TODAY), 'BELUM_ABSEN'), false)
})

test('details and accessible text use the record values, labels.ts and id-ID times', () => {
  const late = dayInfo(find(morning, '2026-12-16'))
  assert.deepEqual(late, {
    title: 'Rabu, 16 Desember 2026', checkIn: '08.03 WIB', late: '3 menit', status: 'Terlambat 3 menit',
    tone: 'terlambat', dot: 'terlambat', muted: false, receiptId: 'EMP-001:2026-12-16',
    label: 'Rabu, 16 Desember 2026, Terlambat, jam masuk 08.03 WIB, keterlambatan 3 menit',
  })
  const onTime = dayInfo(find(morning, '2026-12-17'))
  assert.equal(onTime.label, 'Kamis, 17 Desember 2026, Hadir, jam masuk 07.28 WIB, keterlambatan 0 menit')
  assert.deepEqual([onTime.status, onTime.dot, onTime.receiptId], ['Hadir', 'hadir', 'EMP-001:2026-12-17'])
  const pending = dayInfo(find(morning, TODAY))
  assert.equal(pending.label, 'Jumat, 18 Desember 2026, Belum absen, jam masuk —, keterlambatan —')
  assert.deepEqual([pending.status, pending.dot, pending.tone, pending.receiptId, pending.muted], ['Belum absen', 'belum', 'belum', undefined, false])
  const missing = dayInfo(find(morning, '2026-12-10'))
  assert.deepEqual([missing.status, missing.dot, missing.receiptId], ['Tidak ada catatan', 'tanpa-catatan', undefined])
  const closed = dayInfo(find(december('17:30:00'), TODAY))
  assert.deepEqual([closed.status, closed.dot, closed.tone, closed.muted], ['Absensi ditutup', undefined, 'neutral', false])
  assert.equal(closed.label, 'Jumat, 18 Desember 2026, Absensi ditutup, jam masuk —, keterlambatan —')
  for (const [date, status] of [['2026-12-12', 'Libur'], ['2026-12-21', 'Belum berlangsung'], ['2026-12-02', 'Di luar periode data']] as const) {
    const info = dayInfo(find(morning, date))
    assert.deepEqual([info.status, info.dot, info.muted, info.receiptId, info.checkIn, info.late], [status, undefined, true, undefined, '—', '—'])
  }
})

test('roving focus moves by day, week and week edge without leaving the month', () => {
  const dec = '2026-12'
  assert.equal(moveFocus(dec, '2026-12-16', 'ArrowLeft'), '2026-12-15')
  assert.equal(moveFocus(dec, '2026-12-16', 'ArrowRight'), '2026-12-17')
  assert.equal(moveFocus(dec, '2026-12-16', 'ArrowUp'), '2026-12-09')
  assert.equal(moveFocus(dec, '2026-12-16', 'ArrowDown'), '2026-12-23')
  assert.equal(moveFocus(dec, '2026-12-16', 'Home'), '2026-12-14')
  assert.equal(moveFocus(dec, '2026-12-16', 'End'), '2026-12-20')
  assert.equal(moveFocus(dec, '2026-12-01', 'ArrowLeft'), '2026-12-01')
  assert.equal(moveFocus(dec, '2026-12-03', 'ArrowUp'), '2026-12-03')
  assert.equal(moveFocus(dec, '2026-12-03', 'Home'), '2026-12-01')
  assert.equal(moveFocus(dec, '2026-12-01', 'End'), '2026-12-06')
  assert.equal(moveFocus(dec, '2026-12-31', 'ArrowRight'), '2026-12-31')
  assert.equal(moveFocus(dec, '2026-12-29', 'ArrowDown'), '2026-12-29')
  assert.equal(moveFocus(dec, '2026-12-30', 'End'), '2026-12-31')
  assert.equal(moveFocus(dec, '2026-12-31', 'Home'), '2026-12-28')
  assert.equal(moveFocus('2026-11', '2026-11-01', 'End'), '2026-11-01')
  assert.equal(moveFocus('2026-11', '2026-11-01', 'ArrowRight'), '2026-11-02')
  assert.equal(moveFocus('2026-11', '2026-11-01', 'ArrowDown'), '2026-11-08')
  assert.equal(moveFocus(dec, '2026-11-30', 'ArrowRight'), '2026-11-30')
  assert.ok(isGridKey('Home') && isGridKey('ArrowDown') && !isGridKey('Enter') && !isGridKey('PageUp'))
  assert.equal(initialFocus(dec, TODAY), TODAY)
  assert.equal(initialFocus('2026-11', TODAY), '2026-11-01')
})

test('month helpers, weekday header, placement and notes', () => {
  assert.equal(shiftMonth('2026-12', 1), '2027-01')
  assert.equal(shiftMonth('2027-01', -1), '2026-12')
  assert.equal(shiftMonth('2026-12', -2), '2026-10')
  assert.deepEqual(weekdays.map(day => day.short), ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'])
  assert.deepEqual(weekdays.map(day => day.long), ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'])
  assert.deepEqual(weekdays.map(day => day.weekend), [false, false, false, false, false, true, true])
  assert.deepEqual([0, 1, 2, 3, 4].map(row => panelPlacement(row, 5)), ['below', 'below', 'below', 'above', 'above'])
  assert.deepEqual([0, 2, 3, 5].map(row => panelPlacement(row, 6)), ['below', 'below', 'above', 'above'])
  assert.equal(coverageNote('2026-12', '2026-12-05'), 'Data tersedia mulai 5 Desember 2026')
  assert.equal(coverageNote('2026-11', '2026-12-05'), undefined)
  assert.equal(coverageNote('2026-12', undefined), undefined)
  const counts = legendCounts(december('08:20:00', checkIn(TODAY, '08:12:40')))
  assert.equal(filterNote('2026-12', 'BELUM_ABSEN', counts), 'Tidak ada hari berstatus Belum absen pada Desember 2026.')
  assert.equal(filterNote('2026-12', 'TERLAMBAT', counts), '')
  assert.equal(filterNote('2026-12', undefined, counts), '')
  assert.equal(filterNote('2026-12', 'HADIR', undefined), '')
})
