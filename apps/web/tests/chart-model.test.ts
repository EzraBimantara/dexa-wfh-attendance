import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_INTERVALS, arrivalChartModel, arrivalScale, formatMinutes, formatScheduleTime, pillAlign, scheduleMinutes,
} from '../src/features/employee-dashboard/chart-model'
import { attendanceRules } from '../src/lib/attendance/rules'
import { atWib } from '../src/lib/date-time/wib'
import { TODAY, classify, crossMonthWorkdays, record, sevenWorkdays, todayLate } from '../src/dev/s2-lab/fixtures'
import type { AttendanceDay, AttendanceRecord, LocalDate } from '../src/types'

const cutoff = attendanceRules.cutoff
const minutes = (time: string) => scheduleMinutes(time)
const window = ['2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', TODAY]
// Classified days for the December window with chosen check-in times (null = no record).
function days(times: Record<LocalDate, string | null>, serverNow = atWib(TODAY, '17:30:00')): AttendanceDay[] {
  return window.map(date => {
    const time = times[date] ?? null
    const own: AttendanceRecord | null = time ? record(date, time) : null
    return attendanceRules.classifyDay({ date, serverNow, eligible: true, record: own })
  })
}

test('schedule strings format with the id-ID dot separator', () => {
  assert.equal(scheduleMinutes('08:00:00'), 480)
  assert.equal(scheduleMinutes('07:28:30'), 448.5)
  assert.equal(formatMinutes(448.5), '07.28')
  assert.equal(formatScheduleTime(cutoff), '08.00')
  assert.throws(() => scheduleMinutes('8.00'), RangeError)
})

test('default window: half-hour axis 07.00–08.30 with 08.00 as the reference', () => {
  const model = arrivalChartModel(sevenWorkdays(), TODAY, cutoff)
  assert.deepEqual(model.scale.ticks.map(tick => tick.label), ['07.00', '07.30', '08.00', '08.30'])
  assert.deepEqual(model.scale.ticks.filter(tick => tick.reference).map(tick => tick.label), ['08.00'])
  assert.equal(model.scale.step, 30)
  assert.ok(Math.abs((model.scale.ticks[2]?.position ?? 0) - 200 / 3) < 1e-9)
  assert.equal(model.subtitle, '10 Des – 18 Des · WIB')
  assert.equal(model.caption, 'Jam masuk 7 hari kerja terakhir')
  assert.equal(model.recorded, 6)
})

test('columns: tones, labels, heights and accessible names come from the classified days', () => {
  const model = arrivalChartModel(sevenWorkdays(), TODAY, cutoff)
  assert.deepEqual(model.columns.map(column => column.tone), ['empty', 'normal', 'normal', 'normal', 'late', 'normal', 'today'])
  assert.deepEqual(model.columns.map(column => `${column.weekday} ${column.dayNumber}`),
    ['Kam 10', 'Jum 11', 'Sen 14', 'Sel 15', 'Rab 16', 'Kam 17', 'Jum 18'])
  assert.deepEqual(model.columns.map(column => column.isToday), [false, false, false, false, false, false, true])
  const thursday = model.columns[5]!
  assert.equal(thursday.name, 'Kamis, 17 Desember 2026, masuk 07.28, Hadir')
  assert.equal(thursday.pill, '07.28')
  // 07.28.01 on a 07.00–08.30 axis (seconds count, as in 04D).
  assert.ok(Math.abs((thursday.height ?? 0) - (100 * (28 + 1 / 60)) / 90) < 1e-9)
  const wednesday = model.columns[4]!
  assert.equal(wednesday.name, 'Rabu, 16 Desember 2026, masuk 08.03, Terlambat 3 menit')
  assert.equal(wednesday.status, 'Terlambat 3 menit')
  const empty = model.columns[0]!
  assert.equal(empty.height, null)
  assert.equal(empty.time, null)
  assert.equal(empty.pill, 'Tidak ada catatan')
  assert.equal(empty.name, 'Kamis, 10 Desember 2026, Tidak ada catatan')
  // Later check-in = taller bar.
  const heights = model.columns.map(column => column.height ?? 0)
  assert.ok(heights[4]! > heights[3]! && heights[3]! > heights[2]! && heights[2]! > heights[5]!)
})

// classify() without a record: sevenWorkdays(now, undefined) would still apply its default record.
test('today with a record is the crimson bar even when late; without a record it is neutral', () => {
  const late = arrivalChartModel(sevenWorkdays(atWib(TODAY, '08:20:00'), todayLate), TODAY, cutoff)
  assert.equal(late.columns[6]!.tone, 'today')
  assert.equal(late.columns[6]!.status, 'Terlambat 12 menit')
  assert.equal(late.columns[6]!.name, 'Jumat, 18 Desember 2026, masuk 08.12, Terlambat 12 menit')
  const pending = arrivalChartModel(classify(window, atWib(TODAY, '07:30:00')), TODAY, cutoff)
  assert.equal(pending.columns[6]!.tone, 'empty')
  assert.equal(pending.columns[6]!.height, null)
  assert.equal(pending.columns[6]!.pill, 'Belum absen')
  assert.equal(pending.columns[6]!.isToday, true)
  const closed = arrivalChartModel(classify(window, atWib(TODAY, '17:30:00')), TODAY, cutoff)
  assert.equal(closed.columns[6]!.tone, 'empty')
  assert.equal(closed.columns[6]!.status, 'Absensi ditutup')
})

test('table rows list every day with time and status as text', () => {
  const model = arrivalChartModel(sevenWorkdays(), TODAY, cutoff)
  assert.equal(model.rows.length, 7)
  assert.deepEqual(model.rows[0], { date: '2026-12-10', dateLabel: 'Kamis, 10 Desember 2026', time: 'Tidak ada', status: 'Tidak ada catatan' })
  assert.deepEqual(model.rows[6], { date: TODAY, dateLabel: 'Jumat, 18 Desember 2026', time: '07.30 WIB', status: 'Hadir' })
})

test('a window across the month boundary keeps its order and shows no year', () => {
  const model = arrivalChartModel(crossMonthWorkdays, '2027-01-04', cutoff)
  assert.deepEqual(model.columns.map(column => column.date),
    ['2026-12-25', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-04'])
  assert.equal(model.subtitle, '25 Des – 4 Jan · WIB')
  assert.equal(model.recorded, 0)
  assert.equal(model.columns[6]!.isToday, true)
  assert.equal(model.columns[6]!.pill, 'Belum absen')
})

test('an all-empty window has no bars and keeps the default axis', () => {
  const model = arrivalChartModel(days({}), TODAY, cutoff)
  assert.equal(model.recorded, 0)
  assert.ok(model.columns.every(column => column.tone === 'empty' && column.height === null))
  assert.deepEqual(model.scale.ticks.map(tick => tick.label), ['07.00', '07.30', '08.00', '08.30'])
})

test('outliers widen the axis on half-hour multiples instead of crowding labels', () => {
  const late = arrivalChartModel(days({ '2026-12-14': '07:38:00', '2026-12-17': '16:40:00' }), TODAY, cutoff)
  assert.equal(late.scale.step, 180)
  assert.deepEqual(late.scale.ticks.map(tick => tick.label), ['05.00', '08.00', '11.00', '14.00', '17.00'])
  const early = arrivalChartModel(days({ '2026-12-14': '06:00:00', '2026-12-15': '07:49:00' }), TODAY, cutoff)
  assert.equal(early.scale.step, 60)
  assert.deepEqual(early.scale.ticks.map(tick => tick.label), ['05.00', '06.00', '07.00', '08.00', '09.00'])
  const atSeven = arrivalChartModel(days({ '2026-12-14': '07:00:00' }), TODAY, cutoff)
  assert.deepEqual(atSeven.scale.ticks.map(tick => tick.label), ['06.30', '07.00', '07.30', '08.00', '08.30'])
  const allLate = arrivalChartModel(days({ '2026-12-14': '08:10:00', '2026-12-15': '08:40:00' }), TODAY, cutoff)
  assert.deepEqual(allLate.scale.ticks.map(tick => tick.label), ['07.00', '07.30', '08.00', '08.30', '09.00'])
})

test('the scale covers every check-in in the attendance window and 08.00, with visible bars', () => {
  const reference = minutes(cutoff)
  for (let first = 6 * 60; first < 17 * 60; first += 7) {
    for (const second of [6 * 60, 7 * 60 + 59, 8 * 60, 8 * 60 + 1, 12 * 60 + 13, 16 * 60 + 59 + 59 / 60]) {
      const scale = arrivalScale([first, second], reference)
      const steps = scale.ticks.length - 1
      assert.ok(scale.low < Math.min(first, second), `floor under ${first}/${second}`)
      assert.ok(scale.high >= Math.max(first, second, reference), `ceiling over ${first}/${second}`)
      assert.ok(scale.low < reference && scale.high > reference)
      assert.ok(steps <= MAX_INTERVALS, `${steps} intervals for ${first}/${second}`)
      assert.ok(scale.ticks.every(tick => tick.minutes % 30 === 0), 'ticks on half hours')
      assert.equal(scale.ticks.filter(tick => tick.reference).length, 1)
      assert.equal(scale.ticks[0]!.minutes, scale.low)
      assert.equal(scale.ticks[scale.ticks.length - 1]!.minutes, scale.high)
      // The earliest bar keeps at least a sixth of a step above the floor.
      assert.ok(Math.min(first, second) - scale.low >= scale.step / 6 - 1e-9)
    }
  }
})

test('pill anchoring keeps the first and last pills inside the card', () => {
  assert.deepEqual(Array.from({ length: 7 }, (_, index) => pillAlign(index, 7)), ['start', 'start', 'center', 'center', 'end', 'end', 'end'])
  assert.deepEqual(Array.from({ length: 3 }, (_, index) => pillAlign(index, 3)), ['start', 'start', 'end'])
  assert.equal(pillAlign(0, 1), 'start')
})
