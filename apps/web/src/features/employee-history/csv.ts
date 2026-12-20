// "Ekspor CSV" of Riwayat: the filtered rows in their sort order. UTF-8 with BOM (Excel opens
// it as UTF-8), CRLF, every cell quoted. No photo, photo source or coordinates.
import { historyStatusLabel } from '../../lib/attendance/history'
import { formatWibTime } from '../../lib/date-time/format'
import type { AttendanceDay, Month } from '../../types'

const HEADER = ['Tanggal', 'Jam masuk (WIB)', 'Lokasi', 'Status', 'Terlambat (menit)'] as const

// Spreadsheets evaluate a cell that starts with = + - @, tab or CR as a formula. A leading
// apostrophe keeps such text inert; quotes are doubled inside the quoted cell.
export function csvCell(value: string | number): string {
  const text = String(value)
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return `"${safe.replace(/"/g, '""')}"`
}

// One CSV document: BOM, a header row and the data rows, every cell through csvCell.
export function csvDocument(header: readonly string[], rows: readonly (readonly (string | number)[])[]): string {
  return `\uFEFF${[header, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n')}\r\n`
}

export function historyCsv(days: readonly AttendanceDay[]): string {
  const rows = days.map(day => {
    const record = day.kind === 'RECORDED' ? day.record : null
    return [
      day.date,
      record ? formatWibTime(record.checkedInAt, { seconds: false }).replace('.', ':') : '',
      record?.locationLabel ?? '',
      historyStatusLabel(day),
      record ? record.lateMinutes : '',
    ]
  })
  return csvDocument(HEADER, rows)
}

export function csvFileName(nik: string, month: Month): string {
  return `Riwayat-${nik.replace(/[^A-Za-z0-9_-]/g, '_')}-${month}.csv`
}

export function downloadCsv(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.hidden = true
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
