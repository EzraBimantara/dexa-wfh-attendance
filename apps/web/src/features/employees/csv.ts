// "Ekspor CSV" of Detail Karyawan (04D downloadHistory): every row of the selected month and
// status, in table order. Reuses the S3A document rules (BOM, CRLF, quoted and formula-safe
// cells). No photo, photo source or coordinates. Without a historical division snapshot the
// column holds the employee's current division.
import { historyStatusLabel } from '../../lib/attendance/history'
import { formatWibTime } from '../../lib/date-time/format'
import type { AttendanceDay, Employee, Month } from '../../types'
import { csvDocument } from '../employee-history/csv'

const HEADER = ['NIK', 'Nama', 'Tanggal', 'Waktu absen (WIB)', 'Divisi saat ini', 'Lokasi', 'Status'] as const

export function employeeHistoryCsv(employee: Pick<Employee, 'nik' | 'name' | 'division'>, days: readonly AttendanceDay[]): string {
  return csvDocument(HEADER, days.map(day => {
    const record = day.kind === 'RECORDED' ? day.record : null
    return [
      employee.nik, employee.name, day.date,
      record ? formatWibTime(record.checkedInAt, { seconds: false }).replace('.', ':') : '',
      record ? employee.division.name : '',
      record?.locationLabel ?? '',
      historyStatusLabel(day),
    ]
  }))
}

export function employeeCsvName(nik: string, month: Month, status: string): string {
  const safe = (value: string) => value.replace(/[^A-Za-z0-9_-]/g, '_')
  return `Absensi-${safe(nik)}-${month}${status ? `-${safe(status.toLowerCase())}` : ''}.csv`
}
