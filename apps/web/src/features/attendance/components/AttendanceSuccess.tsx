import { useId } from 'react'
import type { AttendanceRecord } from '../../../types'
import dekaSuccess from '../../../assets/mascot/deka-success.webp'
import dekaWorking from '../../../assets/mascot/deka-working.webp'
import { Button } from '../../../components/ui/Button'
import { Overlay } from '../../../components/ui/Overlay'
import { formatLocalDate, formatWibTime } from '../../../lib/date-time/format'
import { RecordStatusBadge } from './AttendanceReceipt'
import './attendance-results.css'

export interface AttendanceSuccessProps { open: boolean; record: AttendanceRecord; onClose: () => void; onReceipt: (id: string) => void }

// "Absensi berhasil" (04D success modal, 462 px): what the server recorded at commit, from the
// record itself (date, check-in time, status and late minutes). No photo is shown here.
// Deka is decorative (DECISIONS 4): success for HADIR, the reminder pose (working) for TERLAMBAT.
export function AttendanceSuccess({ open, record, onClose, onReceipt }: AttendanceSuccessProps) {
  const summaryId = useId()
  return <Overlay open={open} title="Absensi berhasil" onClose={onClose} size="md" layout="sectioned"
    footer={<>
      <Button variant="secondary" onClick={onClose}>Kembali</Button>
      {/* Native button so the Overlay can give it initial focus (Button does not forward
          data attributes); classes mirror Button primary md. aria-describedby reads the result. */}
      <button type="button" data-autofocus aria-describedby={summaryId} onClick={() => onReceipt(record.id)}
        className="relative inline-flex min-h-control flex-1 items-center justify-center gap-2 rounded-button bg-brand px-4 py-2 text-small font-semibold text-on-brand hover:bg-brand-hover active:bg-brand-pressed sm:flex-none">
        Lihat bukti absensi
      </button>
    </>}>
    <div className="attendance-success">
      <img src={record.status === 'HADIR' ? dekaSuccess : dekaWorking} alt="" aria-hidden="true"
        width={138} height={138} className="attendance-success__deka" />
      <div id={summaryId}>
        <h3 className="text-section tracking-tight">Absensimu sudah tercatat!</h3>
        <p className="mt-1 text-small text-secondary sm:text-body">
          <time dateTime={record.date}>{formatLocalDate(record.date, 'long')}</time>
          {' · '}<time dateTime={record.checkedInAt}>{formatWibTime(record.checkedInAt)}</time> WIB
        </p>
        <p className="mt-3.5"><RecordStatusBadge record={record} /></p>
      </div>
    </div>
  </Overlay>
}
