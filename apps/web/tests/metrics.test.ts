import test from 'node:test'
import assert from 'node:assert/strict'
import { attendanceRules as rules } from '../src/lib/attendance/rules'
import { attendanceMetrics as metrics } from '../src/lib/attendance/metrics'
import { createSeed } from '../src/api/mock/seed'
import { isEligible } from '../src/api/mock/store'
import type { AttendanceDay } from '../src/types'

const date = '2026-12-18'
const seed = createSeed('LATE', `${date}T08:12:00+07:00`)
function rows(serverNow: string) {
  return seed.employees.map(employee => ({ employee, day: rules.classifyDay({ date, serverNow,
    eligible: isEligible(seed, employee.id, date), record: seed.records.find(row => row.employeeId === employee.id && row.date === date) ?? null }) }))
}

test('17 eligible = 10 on-time + 2 late + 5 pending; no premature rounding', () => {
  const asOf = `${date}T08:12:00+07:00`
  const summary = metrics.dashboard({ scope: { date }, asOf, rows: rows(asOf), trend: [] })
  assert.deepEqual({ eligible: summary.eligible, onTime: summary.onTime, late: summary.late, checkedIn: summary.checkedIn, pending: summary.pending },
    { eligible: 17, onTime: 10, late: 2, checkedIn: 12, pending: 5 })
  assert.equal(summary.punctualityPct, 100 * 10 / 12)
})
test('five empty days change categories across closing and midnight without inserts', () => {
  const unchanged = JSON.stringify(seed)
  for (const [asOf, pending, closed, noRecord] of [
    [`${date}T16:59:59+07:00`, 5, 0, 0], [`${date}T17:00:00+07:00`, 0, 5, 0],
    ['2026-12-19T00:00:00+07:00', 0, 0, 5],
  ] as const) {
    const summary = metrics.dashboard({ scope: { date }, asOf, rows: rows(asOf), trend: [] })
    assert.equal(summary.pending, pending)
    assert.equal(summary.closedWithoutRecord, closed)
    assert.equal(summary.noRecord, noRecord)
    assert.equal(summary.eligible, summary.checkedIn + summary.pending + summary.noRecord + summary.closedWithoutRecord)
  }
  assert.equal(JSON.stringify(seed), unchanged)
})
test('dashboard scopes division and date before aggregating the full roster', () => {
  const asOf = `${date}T08:12:00+07:00`
  const summary = metrics.dashboard({ scope: { date, divisionId: 'IT' }, asOf, rows: rows(asOf), trend: [] })
  assert.equal(summary.eligible, 4)
  assert.equal(summary.checkedIn, 3)
  assert.equal(summary.pending, 1)
  assert.equal(metrics.dashboard({ scope: { date: '2026-12-17' }, asOf, rows: rows(asOf), trend: [] }).eligible, 0)
})
test('zero denominator returns null and noneligible kinds are excluded', () => {
  const days: AttendanceDay[] = ['FUTURE', 'LIBUR', 'INELIGIBLE'].map(kind => ({ date, kind }) as AttendanceDay)
  const employee = seed.employees[0]!
  const summary = metrics.dashboard({ scope: { date }, asOf: `${date}T08:12:00+07:00`, rows: days.map(day => ({ employee, day })), trend: [] })
  assert.equal(summary.eligible, 0)
  assert.equal(summary.punctualityPct, null)
  assert.equal(metrics.monthly(employee.id, '2026-12', []).punctualityPct, null)
})
test('monthly summary filters month and employee and counts only records', () => {
  const employeeId = 'EMP-002'
  const records = seed.records.filter(record => record.employeeId === employeeId)
  const days: AttendanceDay[] = seed.records.map(record => ({ date: record.date, kind: 'RECORDED', record }))
  days.push({ date, kind: 'UNRECORDED', status: 'BELUM_ABSEN' })
  const summary = metrics.monthly(employeeId, '2026-12', days)
  assert.equal(summary.checkedIn, records.length)
  assert.equal(summary.onTime, records.filter(record => record.status === 'HADIR').length)
  assert.equal(summary.checkedIn, summary.onTime + summary.late)
  assert.equal(metrics.monthly(employeeId, '2026-11', days).checkedIn, 0)
  assert.throws(() => metrics.monthly(employeeId, '2026-13', days), RangeError)
})

// ---- S2: monthlyBreakdown (dashboard notes) next to the unchanged monthly() ----

type DayRecord = Extract<AttendanceDay, { kind: 'RECORDED' }>['record']
const DECEMBER = Array.from({ length: 31 }, (_, index) => `2026-12-${String(index + 1).padStart(2, '0')}`)
const checkIn = (employeeId: string, day: string, time: string, lateMinutes = 0): DayRecord => {
  const base = { id: `${employeeId}:${day}`, employeeId, date: day, checkedInAt: `${day}T${time}+07:00`, locationLabel: null }
  return lateMinutes ? { ...base, status: 'TERLAMBAT', lateMinutes } : { ...base, status: 'HADIR', lateMinutes: 0 }
}
// One employee's December as attendance.calendar returns it: every date classified by rules.ts.
function classifiedDecember(employeeId: string, serverNow: string, records: readonly DayRecord[], eligibleFrom = '2026-12-05'): AttendanceDay[] {
  return DECEMBER.map(day => rules.classifyDay({ date: day, serverNow, eligible: day >= eligibleFrom,
    record: records.find(record => record.employeeId === employeeId && record.date === day) ?? null }))
}
const EMPLOYEE = 'EMP-901'
const DECEMBER_RECORDS: readonly DayRecord[] = [
  checkIn(EMPLOYEE, '2026-12-07', '07:41:00'), checkIn(EMPLOYEE, '2026-12-08', '06:00:00'),
  checkIn(EMPLOYEE, '2026-12-09', '08:12:30', 12), checkIn(EMPLOYEE, '2026-12-10', '08:00:00'),
  checkIn(EMPLOYEE, '2026-12-11', '08:01:01', 1), checkIn(EMPLOYEE, '2026-12-14', '07:15:00'),
  checkIn(EMPLOYEE, '2026-12-16', '07:59:59'),
]
const AFTER_CLOSING = '2026-12-18T17:30:00+07:00'

test('monthlyBreakdown over a classified month: eligible = checkedIn + pending + noRecord + closedWithoutRecord', () => {
  const days = classifiedDecember(EMPLOYEE, AFTER_CLOSING, DECEMBER_RECORDS)
  // 1–4 before eligibleFrom, weekends free, 15 and 17 missed, today closed, 19–31 not yet.
  assert.deepEqual(days.map(day => day.kind === 'UNRECORDED' ? day.status : day.kind), [
    'INELIGIBLE', 'INELIGIBLE', 'INELIGIBLE', 'INELIGIBLE', 'LIBUR', 'LIBUR',
    'RECORDED', 'RECORDED', 'RECORDED', 'RECORDED', 'RECORDED', 'LIBUR', 'LIBUR',
    'RECORDED', 'TANPA_CATATAN', 'RECORDED', 'TANPA_CATATAN', 'CLOSED_TODAY',
    ...new Array<string>(13).fill('FUTURE'),
  ])
  const breakdown = metrics.monthlyBreakdown(EMPLOYEE, '2026-12', days)
  assert.deepEqual(breakdown, { eligible: 10, checkedIn: 7, onTime: 5, late: 2, pending: 0, noRecord: 2, closedWithoutRecord: 1, punctualityPct: 100 * 5 / 7 })
  assert.equal(breakdown.eligible, breakdown.checkedIn + breakdown.pending + breakdown.noRecord + breakdown.closedWithoutRecord)
  // Before 17:00 today is pending; after today's 08:12 check-in it is a late day.
  assert.deepEqual(metrics.monthlyBreakdown(EMPLOYEE, '2026-12', classifiedDecember(EMPLOYEE, '2026-12-18T07:30:00+07:00', DECEMBER_RECORDS)),
    { eligible: 10, checkedIn: 7, onTime: 5, late: 2, pending: 1, noRecord: 2, closedWithoutRecord: 0, punctualityPct: 100 * 5 / 7 })
  const checkedInToday = [...DECEMBER_RECORDS, checkIn(EMPLOYEE, '2026-12-18', '08:12:00', 12)]
  assert.deepEqual(metrics.monthlyBreakdown(EMPLOYEE, '2026-12', classifiedDecember(EMPLOYEE, '2026-12-18T08:12:05+07:00', checkedInToday)),
    { eligible: 10, checkedIn: 8, onTime: 5, late: 3, pending: 0, noRecord: 2, closedWithoutRecord: 0, punctualityPct: 100 * 5 / 8 })
})

test('monthlyBreakdown excludes other employees, other months and LIBUR/FUTURE/INELIGIBLE days', () => {
  const days = classifiedDecember(EMPLOYEE, AFTER_CLOSING, DECEMBER_RECORDS)
  const expected = metrics.monthlyBreakdown(EMPLOYEE, '2026-12', days)
  const mixed: AttendanceDay[] = [
    ...days,
    { date: '2026-12-15', kind: 'RECORDED', record: checkIn('EMP-902', '2026-12-15', '07:00:00') },
    { date: '2026-12-17', kind: 'RECORDED', record: checkIn('EMP-902', '2026-12-17', '09:00:00', 60) },
    { date: '2026-11-30', kind: 'RECORDED', record: checkIn(EMPLOYEE, '2026-11-30', '07:00:00') },
    { date: '2026-11-27', kind: 'UNRECORDED', status: 'TANPA_CATATAN' },
    { date: '2027-01-04', kind: 'UNRECORDED', status: 'BELUM_ABSEN' },
  ]
  assert.deepEqual(metrics.monthlyBreakdown(EMPLOYEE, '2026-12', mixed), expected)
  const quiet: AttendanceDay[] = [{ date: '2026-12-01', kind: 'INELIGIBLE' }, { date: '2026-12-05', kind: 'LIBUR' }, { date: '2026-12-31', kind: 'FUTURE' }]
  const nothing = { eligible: 0, checkedIn: 0, onTime: 0, late: 0, pending: 0, noRecord: 0, closedWithoutRecord: 0, punctualityPct: null }
  assert.deepEqual(metrics.monthlyBreakdown(EMPLOYEE, '2026-12', quiet), nothing)
  assert.deepEqual(metrics.monthlyBreakdown(EMPLOYEE, '2026-12', []), nothing)
  assert.deepEqual(metrics.monthlyBreakdown(EMPLOYEE, '2026-11', days), nothing)
  // Frozen input: nothing is mutated or sorted in place.
  const frozen = Object.freeze(days.map(day => Object.freeze({ ...day })))
  assert.deepEqual(metrics.monthlyBreakdown(EMPLOYEE, '2026-12', frozen), expected)
  for (const month of ['2026-13', '2026-00', '2026-1', '', '2026-12-01']) {
    assert.throws(() => metrics.monthlyBreakdown(EMPLOYEE, month, days), RangeError, month)
  }
})

test('monthlyBreakdown: punctualityPct is null without check-ins and 0 when every check-in is late', () => {
  const none = metrics.monthlyBreakdown(EMPLOYEE, '2026-12', classifiedDecember(EMPLOYEE, AFTER_CLOSING, []))
  assert.deepEqual(none, { eligible: 10, checkedIn: 0, onTime: 0, late: 0, pending: 0, noRecord: 9, closedWithoutRecord: 1, punctualityPct: null })
  const allLate = metrics.monthlyBreakdown(EMPLOYEE, '2026-12', classifiedDecember(EMPLOYEE, AFTER_CLOSING, [checkIn(EMPLOYEE, '2026-12-09', '08:30:00', 30)]))
  assert.equal(allLate.checkedIn, 1)
  assert.equal(allLate.punctualityPct, 0)
})

test('monthly() still returns exactly the S0 shape and values, consistent with monthlyBreakdown', () => {
  const summary = metrics.monthly(EMPLOYEE, '2026-12', classifiedDecember(EMPLOYEE, AFTER_CLOSING, DECEMBER_RECORDS))
  assert.deepEqual(summary, { employeeId: EMPLOYEE, month: '2026-12', checkedIn: 7, onTime: 5, late: 2, punctualityPct: 100 * 5 / 7 })
  assert.deepEqual(Object.keys(summary).sort(), ['checkedIn', 'employeeId', 'late', 'month', 'onTime', 'punctualityPct'])
  assert.deepEqual(metrics.monthly(EMPLOYEE, '2026-12', []), { employeeId: EMPLOYEE, month: '2026-12', checkedIn: 0, onTime: 0, late: 0, punctualityPct: null })
  // For every seeded employee, monthly() equals the matching breakdown fields.
  const seeded: AttendanceDay[] = seed.records.map(record => ({ date: record.date, kind: 'RECORDED', record }))
  for (const employee of seed.employees) {
    const breakdown = metrics.monthlyBreakdown(employee.id, '2026-12', seeded)
    assert.deepEqual(metrics.monthly(employee.id, '2026-12', seeded), { employeeId: employee.id, month: '2026-12',
      checkedIn: breakdown.checkedIn, onTime: breakdown.onTime, late: breakdown.late, punctualityPct: breakdown.punctualityPct })
  }
})
