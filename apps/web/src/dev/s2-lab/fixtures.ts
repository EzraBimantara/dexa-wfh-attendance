// Synthetic DEV-only fixtures for the S2 component lab. Statuses are produced by rules.ts
// (never hand-written), so the lab shows exactly what the API would classify.
import type { AttendanceDay, AttendanceRecord, AttendanceState, Employee, Instant, LocalDate, Month } from '../../types'
import { attendanceRules } from '../../lib/attendance/rules'
import { addDays, atWib } from '../../lib/date-time/wib'

export const TODAY: LocalDate = '2026-12-18' // Friday
export const SATURDAY: LocalDate = '2026-12-19'
export const ELIGIBLE_FROM: LocalDate = '2026-12-05'
export const SIMULATED_LABEL = 'Lokasi simulasi (Surabaya)'

export const employee: Employee = {
  id: 'EMP-001', nik: 'EMP-001', name: 'Nadia Putri', email: 'nadia.putri@dexa.example',
  divisionId: 'IT', division: { id: 'IT', code: 'IT', name: 'IT' }, active: true,
  avatarUrl: null, city: null, eligibleFrom: ELIGIBLE_FROM,
  createdAt: atWib(ELIGIBLE_FROM, '00:00:00'), updatedAt: atWib(ELIGIBLE_FROM, '00:00:00'), deletedAt: null,
}

export function record(date: LocalDate, time: string, locationLabel: string | null = SIMULATED_LABEL): AttendanceRecord {
  const checkedInAt = atWib(date, time)
  const state = attendanceRules.getAttendanceState(checkedInAt, null)
  const base = { id: `EMP-001:${date}`, employeeId: 'EMP-001', date, checkedInAt, locationLabel }
  if (state.state === 'TERLAMBAT') return { ...base, status: 'TERLAMBAT', lateMinutes: state.lateMinutes }
  if (state.state === 'TEPAT_WAKTU') return { ...base, status: 'HADIR', lateMinutes: 0 }
  throw new RangeError(`Jam ${time} di luar jendela absensi.`)
}

export const todayOnTime = record(TODAY, '07:30:03')
export const todayLate = record(TODAY, '08:12:40')

// Every ClockCard state, as the API returns it.
export const states = {
  beforeOpen: attendanceRules.getAttendanceState(atWib(TODAY, '05:30:00'), null),
  onTime: attendanceRules.getAttendanceState(atWib(TODAY, '07:30:00'), null),
  late: attendanceRules.getAttendanceState(atWib(TODAY, '08:12:00'), null),
  closed: attendanceRules.getAttendanceState(atWib(TODAY, '17:30:00'), null),
  weekend: attendanceRules.getAttendanceState(atWib(SATURDAY, '07:30:00'), null),
  submittedOnTime: attendanceRules.getAttendanceState(atWib(TODAY, '07:45:10'), todayOnTime),
  submittedLate: attendanceRules.getAttendanceState(atWib(TODAY, '08:20:00'), todayLate),
} satisfies Record<string, AttendanceState>

// Past check-ins (null = working day without a record → TANPA_CATATAN).
const history: Record<LocalDate, string | null> = {
  '2026-12-07': '07:00:00', '2026-12-08': '08:10:00', '2026-12-09': '07:00:00', '2026-12-10': null,
  '2026-12-11': '07:05:00', '2026-12-14': '07:38:00', '2026-12-15': '07:49:00', '2026-12-16': '08:03:44',
  '2026-12-17': '07:28:01',
}

export function monthDates(month: Month): LocalDate[] {
  const days = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()
  return Array.from({ length: days }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`)
}

// Classified days for any dates at a given server time; today's record is optional.
export function classify(dates: readonly LocalDate[], serverNow: Instant, today?: AttendanceRecord, eligibleFrom = ELIGIBLE_FROM): AttendanceDay[] {
  return dates.map(date => {
    const time = history[date]
    const own = today && today.date === date ? today : time ? record(date, time) : null
    return attendanceRules.classifyDay({ date, serverNow, eligible: date >= eligibleFrom, record: own })
  })
}

export const calendars = {
  onTime: classify(monthDates('2026-12'), atWib(TODAY, '07:30:00')),
  submittedOnTime: classify(monthDates('2026-12'), atWib(TODAY, '07:45:10'), todayOnTime),
  submittedLate: classify(monthDates('2026-12'), atWib(TODAY, '08:20:00'), todayLate),
  closed: classify(monthDates('2026-12'), atWib(TODAY, '17:30:00')),
  november: classify(monthDates('2026-11'), atWib(TODAY, '07:30:00')),
}

// The last 7 working days up to today (Dec 10–18), oldest first.
// Pass null for a window without today's record.
export const sevenWorkdays = (serverNow: Instant = atWib(TODAY, '07:45:10'), today: AttendanceRecord | null = todayOnTime) =>
  classify(['2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', TODAY], serverNow, today ?? undefined)

// A window that crosses a month boundary (Mon 4 Jan 2027 back to Fri 25 Dec 2026).
export const crossMonthWorkdays = (() => {
  const dates: LocalDate[] = []
  for (let date: LocalDate = '2027-01-04'; dates.length < 7; date = addDays(date, -1)) {
    const day = new Date(`${date}T00:00:00Z`).getUTCDay()
    if (day >= 1 && day <= 5) dates.unshift(date)
  }
  return classify(dates, atWib('2027-01-04', '07:40:00'), undefined, '2026-12-05')
})()
