import type { DemoScenario, Division, Instant, User } from '../../types'
import { attendanceRules } from '../../lib/attendance/rules'
import { addDays, atWib, instantMs, isWorkday, wibParts } from '../../lib/date-time/wib'
import type { Dataset } from './schema'

export const admin: User = {
  id: 'admin-hrd', name: 'Ratna Wulandari', email: 'ratna.wulandari@dexa.example',
  avatarUrl: null, role: 'ADMIN_HRD', employeeId: null,
}

const roster: readonly [Division['code'], string, readonly string[]][] = [
  ['IT', 'IT', ['Nadia Putri', 'Arya Pratama', 'Dimas Saputra', 'Salsabila Rahma']],
  ['HR', 'Human Resources', ['Rani Maharani', 'Bima Wicaksono']],
  ['FINANCE', 'Finance', ['Melati Sari', 'Kevin Wijaya', 'Indra Nugraha']],
  ['OPERATIONS', 'Operations', ['Rendy Kurniawan', 'Dian Lestari', 'Galih Santoso', 'Ayu Puspita']],
  ['QA', 'Quality Assurance', ['Fajar Hidayat', 'Anisa Safitri']],
  ['RND', 'Research & Development', ['Surya Aditya', 'Tiara Kusuma']],
]

export function createSeed(scenario: DemoScenario, serverNow: Instant): Dataset {
  const today = wibParts(serverNow).date
  const from = addDays(today, -13)
  const divisions = roster.map(([code, name]) => ({ id: code, code, name }))
  const employees: Dataset['employees'] = []
  for (const [code, , names] of roster) {
    const division = divisions.find(item => item.code === code)!
    for (const name of names) {
      const nik = `EMP-${String(employees.length + 1).padStart(3, '0')}`
      employees.push({
        id: nik, nik, name, email: `${name.toLowerCase().replaceAll(' ', '.')}@dexa.example`,
        divisionId: code, division, active: true, avatarUrl: null, city: null,
        eligibleFrom: from, createdAt: atWib(from, '00:00:00'), updatedAt: atWib(from, '00:00:00'), deletedAt: null,
      })
    }
  }
  const records: Dataset['records'] = []
  for (let offset = 0; offset < 14; offset++) {
    const date = addDays(from, offset)
    if (!isWorkday(date)) continue
    employees.forEach((employee, index) => {
      // Today: 10 on-time, 2 late, 5 empty when the scenario permits.
      // Nadia (index 0) always starts without a record today.
      const todaySlot = date === today
      if (todaySlot ? index === 0 || index >= 13 : (index + offset) % 5 === 0) return
      const late = todaySlot ? index >= 11 : (index + offset) % 4 === 0
      const checkedInAt = atWib(date, late ? '08:10:00' : '07:00:00')
      if (instantMs(checkedInAt) > instantMs(serverNow)) return
      const state = attendanceRules.getAttendanceState(checkedInAt, null)
      const base = { id: `${employee.id}:${date}`, employeeId: employee.id, date, checkedInAt, locationLabel: null }
      if (state.state === 'TEPAT_WAKTU') records.push({ ...base, status: 'HADIR', lateMinutes: 0 })
      if (state.state === 'TERLAMBAT') records.push({ ...base, status: 'TERLAMBAT', lateMinutes: state.lateMinutes })
    })
  }
  return { version: 1, scenario, seedFrom: from, seedThrough: today, divisions, employees, records,
    activeIntervals: employees.map(employee => ({ employeeId: employee.id, from, to: null })) }
}
