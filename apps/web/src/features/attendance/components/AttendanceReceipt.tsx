import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Camera, CircleAlert, CircleCheck, ClockAlert, FileSearch, LockKeyhole, MapPin, RotateCw } from 'lucide-react'
import type { AttendanceRecord, Employee } from '../../../types'
import { Badge } from '../../../components/ui/Badge'
import { Button } from '../../../components/ui/Button'
import { Overlay } from '../../../components/ui/Overlay'
import { formatLocalDate, formatWibTime } from '../../../lib/date-time/format'
import { recordLabel } from '../labels'
import { AttendanceIdentity } from './AttendanceIdentity'
import './attendance-results.css'

// Statically false outside DEV + mock, so "Mode demo" never ships in production/HTTP bundles.
const DEMO_BUILD = import.meta.env.DEV && import.meta.env.VITE_API_MODE === 'mock'

export interface AttendanceReceiptProps {
  open: boolean; onClose: () => void; record?: AttendanceRecord; employee?: Employee; loading?: boolean
  missing?: boolean; error?: { message: string }; onRetry?: () => void; demo?: boolean
}

// Status pill of a recorded check-in, shared with AttendanceSuccess: "Hadir" (green, check icon)
// or "Terlambat 12 menit" (sienna). Text and minutes come from the record, never recomputed.
export function RecordStatusBadge({ record }: { record: AttendanceRecord }) {
  return record.status === 'HADIR'
    ? <Badge label={recordLabel(record)} intent="hadir" icon={CircleCheck} />
    : <Badge label={recordLabel(record)} intent="terlambat" icon={ClockAlert} />
}

// "Bukti absensi" (04D receipt, wide modal): read-only METADATA of the employee's own record.
// The employee never sees the photo or coordinates after submit (components.md §11): the
// location card shows only the coarse label and the photo card is a privacy notice.
// View precedence: missing (404) > record (kept during a refetch) > loading > error.
export function AttendanceReceipt({ open, onClose, record, employee, loading, missing, error, onRetry, demo }: AttendanceReceiptProps) {
  const bodyRef = useRef<HTMLDivElement>(null)
  const view = missing ? 'missing' : record ? 'ready' : loading || !error ? 'loading' : 'error'
  // When a state swap removes the focused control (e.g. "Coba lagi"), keep focus in the dialog.
  useEffect(() => {
    const active = document.activeElement
    if (open && (!active || active === document.body)) bodyRef.current?.focus()
  }, [open, view])
  const announcement = view === 'loading' ? 'Memuat bukti absensi…'
    : view === 'missing' ? 'Bukti absensi tidak ditemukan.'
      : view === 'error' ? `Bukti absensi belum dapat dimuat. ${error?.message ?? ''}` : ''
  return <Overlay open={open} title="Bukti absensi" onClose={onClose} size="lg" layout="sectioned"
    footer={<div className="w-full sm:w-auto"><Button fullWidth onClick={onClose}>Tutup</Button></div>}>
    <p className="sr-only" role="status">{announcement}</p>
    <div ref={bodyRef} tabIndex={-1} aria-busy={view === 'loading' || undefined}>
      {view === 'ready' && record && <ReceiptDetails record={record} employee={employee} demo={demo} />}
      {view === 'loading' && <ReceiptSkeleton />}
      {view === 'missing' && <ReceiptState icon={FileSearch} title="Bukti absensi tidak ditemukan"
        description="Catatan absensi ini tidak ada atau sudah tidak tersedia." />}
      {view === 'error' && <ReceiptState icon={CircleAlert} title="Bukti absensi belum dapat dimuat"
        description={error?.message ?? 'Data belum dapat dimuat.'}
        action={onRetry && <Button variant="secondary" icon={RotateCw} onClick={onRetry}>Coba lagi</Button>} />}
    </div>
  </Overlay>
}

// Cards are plain sections (no landmark names): the h3 headings structure the dialog.
function ReceiptDetails({ record, employee, demo }: { record: AttendanceRecord; employee?: Employee; demo?: boolean }) {
  return <>
    <AttendanceIdentity employee={employee} date={formatLocalDate(record.date, 'long')}
      time={<><time dateTime={record.checkedInAt}>{formatWibTime(record.checkedInAt)}</time> WIB</>}
      context={DEMO_BUILD && demo ? 'Mode demo' : 'Absensi WFH'} status={<RecordStatusBadge record={record} />} />
    <div className="attendance-receipt__cards">
      <section className="attendance-receipt__card">
        <h3 className="attendance-receipt__card-title"><MapPin size={17} aria-hidden="true" />Lokasi</h3>
        {/* Where 04D shows the map: the coarse label only (no map, coordinates or link). */}
        <div className="attendance-receipt__panel">
          {record.locationLabel
            ? <p className="attendance-receipt__value">{record.locationLabel}</p>
            : <p className="attendance-receipt__value" data-empty="">Lokasi tidak tersedia</p>}
          <p className="attendance-receipt__hint"><LockKeyhole aria-hidden="true" />Koordinat presisi hanya untuk Admin HRD.</p>
        </div>
      </section>
      <section className="attendance-receipt__card">
        <h3 className="attendance-receipt__card-title"><Camera size={17} aria-hidden="true" />Foto bukti</h3>
        {/* Where 04D shows the photo: a privacy notice (the employee never sees it after submit). */}
        <div className="attendance-receipt__panel attendance-receipt__privacy">
          <LockKeyhole aria-hidden="true" />
          <p>Foto bukti tersimpan untuk verifikasi dan hanya dapat dilihat Admin HRD.</p>
        </div>
      </section>
    </div>
  </>
}

// Skeleton only (aria-hidden); the wrapper carries aria-busy and the status text names the wait.
function ReceiptSkeleton() {
  return <div aria-hidden="true">
    <div className="attendance-receipt__skeleton-head">
      <div className="attendance-receipt__skeleton-who">
        <span className="attendance-receipt__bone attendance-receipt__skeleton-avatar" />
        <div className="min-w-0 flex-1 space-y-2.5">
          <span className="attendance-receipt__bone h-5 w-32 rounded-sm" />
          <span className="attendance-receipt__bone h-3.5 w-48 rounded-sm" />
        </div>
      </div>
      <div className="attendance-receipt__skeleton-stamp">
        <span className="attendance-receipt__bone h-3.5 w-40 rounded-sm" />
        <span className="attendance-receipt__bone h-[22px] w-32 rounded-sm" />
      </div>
      <div className="attendance-receipt__skeleton-bottom">
        <span className="attendance-receipt__bone h-3.5 w-20 rounded-sm" />
        <span className="attendance-receipt__bone attendance-receipt__skeleton-pill w-20" />
      </div>
    </div>
    <div className="attendance-receipt__cards">
      {/* Panel heights follow the ready cards: text wraps to more lines below 640 px. */}
      <div className="attendance-receipt__card">
        <span className="attendance-receipt__bone h-[21px] w-24 rounded-sm" />
        <span className="attendance-receipt__bone mt-3 h-[91px] w-full rounded-button sm:h-[73px]" />
      </div>
      <div className="attendance-receipt__card">
        <span className="attendance-receipt__bone h-[21px] w-28 rounded-sm" />
        <span className="attendance-receipt__bone mt-3 h-[91px] w-full rounded-button sm:h-[73px]" />
      </div>
    </div>
  </div>
}

function ReceiptState({ icon: Icon, title, description, action }: { icon: LucideIcon; title: string; description: string; action?: ReactNode }) {
  return <div className="attendance-receipt__state">
    <span className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-hover text-secondary"><Icon size={24} aria-hidden="true" /></span>
    <h3 className="mt-4 text-card">{title}</h3>
    <p className="mt-2 max-w-md text-secondary">{description}</p>
    {action && <div className="mt-5">{action}</div>}
  </div>
}
