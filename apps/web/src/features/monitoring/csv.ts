// "Ekspor CSV" of Daftar absensi: every filtered row in the table's order, through the S3A CSV
// helper. Identity, time, status and the coarse location label only: no photo, photo source,
// coordinates or evidence URL.
import { formatWibTime } from '../../lib/date-time/format'
import type { AttendanceDay, Division, LocalDate, MonitoringRow } from '../../types'
import { dayLabel, statusLabels } from '../attendance/labels'
import { csvDocument } from '../employee-history/csv'

const HEADER = ['Tanggal', 'NIK', 'Nama', 'Divisi', 'Waktu absen (WIB)', 'Status', 'Terlambat (menit)', 'Lokasi'] as const

// Table and export wording (04D): "Hadir", "Terlambat", "Belum absen", "Tidak ada catatan" or
// "Absensi ditutup". Late minutes have their own column and appear in the detail.
export function monitoringStatusLabel(day: AttendanceDay): string {
  return day.kind === 'RECORDED' ? statusLabels[day.record.status] : dayLabel(day)
}

export function monitoringCsv(rows: readonly MonitoringRow[]): string {
  return csvDocument(HEADER, rows.map(({ employee, day }) => {
    const record = day.kind === 'RECORDED' ? day.record : null
    return [
      day.date, employee.nik, employee.name, employee.division.name,
      record ? formatWibTime(record.checkedInAt, { seconds: false }).replace('.', ':') : '',
      monitoringStatusLabel(day),
      record ? record.lateMinutes : '',
      record?.locationLabel ?? '',
    ]
  }))
}

export function monitoringCsvName(date: LocalDate, division?: Pick<Division, 'code'>): string {
  return `Monitoring-${date}${division ? `-${division.code}` : ''}.csv`
}
