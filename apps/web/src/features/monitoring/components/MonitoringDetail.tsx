import { useEffect, useRef } from 'react'
import { CircleCheck, Clock3, ClockAlert, ImageOff, MapPin, RefreshCw, UserRound } from 'lucide-react'
import { ApiError } from '../../../api/errors'
import { Avatar } from '../../../components/ui/Avatar'
import { Badge } from '../../../components/ui/Badge'
import { Button } from '../../../components/ui/Button'
import { Overlay } from '../../../components/ui/Overlay'
import { formatLocalDate, formatWibTime } from '../../../lib/date-time/format'
import type { AttendanceRecord, MonitoringRow } from '../../../types'
import { useAuth } from '../../auth/auth-context'
import { recordLabel } from '../../attendance/labels'
import { isUnauthorized, queryIssue } from '../../attendance/query-issue'
import { useMonitoringDetail, useMonitoringPhoto } from '../queries'

export interface DetailTarget { employee: MonitoringRow['employee']; record: AttendanceRecord }

// The evidence Blob becomes an object URL only while this image is mounted. The URL is revoked
// when the Blob changes (another record) or the modal closes; logout unmounts the modal.
function EvidenceImage({ blob, alt }: { blob: Blob; alt: string }) {
  const image = useRef<HTMLImageElement>(null)
  useEffect(() => {
    const node = image.current
    if (!node) return
    const url = URL.createObjectURL(blob)
    node.src = url
    return () => {
      node.removeAttribute('src')
      URL.revokeObjectURL(url)
    }
  }, [blob])
  return <img ref={image} alt={alt} className="monitoring-check__photo" />
}

// Detail absensi (04D "Detail absensi"): read-only white modal. Metadata shows at once from the
// table row and is confirmed by monitoring.detail; the photo is fetched only when the server
// reports one, and a photo failure never hides the metadata. "Detail Karyawan" (S4) closes this
// modal and opens the employee panel of the same employeeId.
export function MonitoringDetail({ target, onClose, onEmployee }: {
  target: DetailTarget; onClose: () => void; onEmployee: (employeeId: string) => void
}) {
  const { retry: recheckSession } = useAuth()
  const detail = useMonitoringDetail(target.record.id)
  const available = !!detail.data?.photoAvailable
  const photo = useMonitoringPhoto(target.record.id, available)
  const missing = detail.error instanceof ApiError && detail.error.status === 404
  const unauthorized = isUnauthorized(detail.error) || isUnauthorized(photo.error)
  useEffect(() => { if (unauthorized) recheckSession() }, [unauthorized, recheckSession])

  const employee = detail.data?.employee ?? target.employee
  const record = detail.data?.record ?? target.record
  const location = detail.data?.location ?? null
  const detailError = detail.data || missing ? undefined : queryIssue(detail.error)
  const photoError = photo.data ? undefined : queryIssue(photo.error)

  return <Overlay open title="Detail absensi" onClose={onClose} size="md" layout="sectioned"
    footer={<>
      <Button variant="secondary" onClick={onClose} autoFocus>Tutup</Button>
      <Button icon={UserRound} onClick={() => onEmployee(employee.id)}>Detail Karyawan</Button>
    </>}>
    {missing ? <p role="alert" className="monitoring-check__note">Data absensi tidak ditemukan. Muat ulang daftar absensi.</p> : <>
      <div className="monitoring-check__id">
        <Avatar name={employee.name} src={employee.avatarUrl} decorative />
        <div className="min-w-0"><b>{employee.name}</b><small>{employee.nik} · {employee.division.name}</small></div>
      </div>
      <dl className="monitoring-check__info">
        <div><dt className="sr-only">Tanggal</dt><dd><b>{formatLocalDate(record.date, 'medium')}</b></dd></div>
        <div><dt className="sr-only">Waktu absen</dt><dd className="monitoring-with-icon"><Clock3 aria-hidden="true" size={15} />
          <time dateTime={record.checkedInAt}>{formatWibTime(record.checkedInAt, { seconds: false })} WIB</time></dd></div>
        <div><dt className="sr-only">Status</dt><dd>{record.status === 'HADIR'
          ? <Badge label={recordLabel(record)} intent="hadir" icon={CircleCheck} />
          : <Badge label={recordLabel(record)} intent="terlambat" icon={ClockAlert} />}</dd></div>
        <div><dt className="sr-only">Lokasi</dt><dd className="monitoring-with-icon"><MapPin aria-hidden="true" size={15} />
          {record.locationLabel ?? <><span aria-hidden="true">—</span><span className="sr-only">Tidak ada</span></>}</dd></div>
      </dl>
      {detailError && <div role="alert" className="monitoring-check__note">
        <p>{detailError.message}</p>
        <Button variant="secondary" size="sm" icon={RefreshCw} loading={detail.isFetching} onClick={() => { void detail.refetch() }}>Coba lagi</Button>
      </div>}
      <figure className="monitoring-check__evidence" aria-busy={detail.isPending || (available && photo.isPending) || undefined}>
        {detail.isPending || (available && photo.isPending && !photo.error)
          ? <div className="monitoring-check__frame" role="status"><span className="sr-only">Memuat foto bukti…</span></div>
          : available && photo.data ? <EvidenceImage blob={photo.data} alt={`Foto bukti absensi ${employee.name}, ${formatLocalDate(record.date, 'medium')}`} />
            : available && photoError ? <div role="alert" className="monitoring-check__frame monitoring-check__frame--note">
              <p>Foto bukti belum dapat dimuat. {photoError.message}</p>
              <Button variant="secondary" size="sm" icon={RefreshCw} loading={photo.isFetching} onClick={() => { void photo.refetch() }}>Coba lagi</Button>
            </div>
              : !detailError && <div className="monitoring-check__frame monitoring-check__frame--note">
                <ImageOff aria-hidden="true" size={22} /><p>Foto bukti tidak tersedia untuk absensi ini.</p>
              </div>}
        {location && <figcaption>
          Koordinat {location.latitude.toFixed(5)}, {location.longitude.toFixed(5)} · akurasi ±{Math.round(location.accuracyMeters)} m
        </figcaption>}
      </figure>
    </>}
  </Overlay>
}
