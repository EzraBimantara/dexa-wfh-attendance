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
