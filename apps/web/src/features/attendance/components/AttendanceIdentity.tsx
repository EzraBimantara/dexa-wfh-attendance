import type { ReactNode } from 'react'
import type { Employee } from '../../../types'
import { Avatar } from '../../../components/ui/Avatar'
import './attendance-identity.css'

// Tinted identity header shared by the attendance dialog and the receipt (04D .person-head):
// employee and the time stamp on top; a context label and a status pill below a divider.
// Flat brand-tint only (no gradient, no extra pink).
export function AttendanceIdentity({ employee, date, time, context, status }: {
  employee?: Employee
  date: string           // e.g. formatLocalDate(..., 'long')
  time: ReactNode        // e.g. <><time>07.30.02</time> WIB</>
  context?: ReactNode    // left of the bottom row, e.g. "Mode demo" (DEV + mock only) or "Absensi WFH"
  status?: ReactNode     // right of the bottom row: prediction pill or status Badge
}) {
  return <div className="attendance-identity">
    <div className="attendance-identity__who">
      {employee
        ? <Avatar name={employee.name} src={employee.avatarUrl} size="lg" decorative />
        : <span className="rounded-full bg-surface-hover" aria-hidden="true" />}
      <div className="min-w-0">
        <h3 className="attendance-identity__name">{employee?.name ?? 'Memuat identitas…'}</h3>
        <p className="text-small text-secondary">{employee ? `${employee.nik} · ${employee.division.name}` : '\u00a0'}</p>
      </div>
    </div>
    <div className="attendance-identity__stamp">
      <p className="text-small text-secondary">{date}</p>
      <p className="attendance-identity__time">{time}</p>
    </div>
    {(context || status) && <div className="attendance-identity__bottom">
      <span className="min-w-0">{context}</span>
      {status}
    </div>}
  </div>
}
