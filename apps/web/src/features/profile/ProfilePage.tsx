import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { LucideIcon } from 'lucide-react'
import {
  ArrowRight, BriefcaseBusiness, Building2, CalendarCheck2, Camera, Check, CircleCheck, ClockAlert, Copy, Eye, House,
  IdCard, LockKeyhole, Mail, MapPin, Minus, RefreshCw, Sunrise,
} from 'lucide-react'
import { ApiError } from '../../api/errors'
import dekaWave from '../../assets/mascot/deka-wave.webp'
import skyline from '../../assets/illustrations/profile-skyline.svg'
import { Avatar } from '../../components/ui/Avatar'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Overlay } from '../../components/ui/Overlay'
import { Skeleton } from '../../components/ui/Skeleton'
import { attendanceRules } from '../../lib/attendance/rules'
import { formatLocalDate, formatWibTime } from '../../lib/date-time/format'
import type { AttendanceDay, AttendanceRecord, Month } from '../../types'
import { useAuth } from '../auth/auth-context'
import { monthOf, shiftMonth } from '../attendance/clock-sync'
import { recordLabel } from '../attendance/labels'
import { useAttendanceCalendar, useAttendanceReceipt, useAttendanceState, useSelfEmployee } from '../attendance/queries'
import { isUnauthorized, queryIssue } from '../attendance/query-issue'
import { ProfilePhotoDialog } from './ProfilePhotoDialog'
import { useProfilePhotoSave } from './use-profile-photo'
import './profile.css'

const AttendanceReceipt = lazy(() => import('../attendance/components/AttendanceReceipt').then(module => ({ default: module.AttendanceReceipt })))

const hhmm = (time: string) => time.slice(0, 5).replace(':', '.')
// Monday first, as in 04D; JS weekday numbers (Sunday 0) are what rules.ts lists.
const WEEK = [['Sen', 1], ['Sel', 2], ['Rab', 3], ['Kam', 4], ['Jum', 5], ['Sab', 6], ['Min', 0]] as const

function latestRecord(days: readonly AttendanceDay[] | undefined): AttendanceRecord | null {
  let latest: AttendanceRecord | null = null
  for (const day of days ?? []) if (day.kind === 'RECORDED' && (!latest || day.record.date > latest.date)) latest = day.record
  return latest
}

function Field({ icon: Icon, label, children, action }: { icon: LucideIcon; label: string; children: ReactNode; action?: ReactNode }) {
  return <div className="profile-field">
    <dt><Icon aria-hidden="true" />{label}</dt>
    <dd>{children}</dd>
    {action}
  </div>
}

type CopyKind = 'nik' | 'email'
const copyNames: Record<CopyKind, { done: string; title: string; button: string }> = {
  nik: { done: 'NIK disalin.', title: 'Salin NIK', button: 'Salin NIK' },
  email: { done: 'Email kantor disalin.', title: 'Salin email kantor', button: 'Salin email kantor' },
}

export function ProfilePage() {
  const { user, demoAvailable, onSessionEnd, retry: recheckSession } = useAuth()
  const self = useSelfEmployee()
  const stateQuery = useAttendanceState()
  const employee = self.data
  const today = stateQuery.data?.date
  const currentMonth = today ? monthOf(today) : null
  const firstMonth = employee ? monthOf(employee.eligibleFrom) : null

  // Absensi terakhir: the latest recorded day of the current month, else of the previous
  // month when it is still inside the employee's period. Never more than two months.
  const current = useAttendanceCalendar(currentMonth)
  const latestCurrent = latestRecord(current.data)
  const previousMonth: Month | null = currentMonth && firstMonth && current.data && !latestCurrent && shiftMonth(currentMonth, -1) >= firstMonth
    ? shiftMonth(currentMonth, -1) : null
  const previous = useAttendanceCalendar(previousMonth)
  const latest = latestCurrent ?? latestRecord(previous.data)
  const lastLoading = !current.data || (!!previousMonth && !previous.data)
  const lastError = queryIssue(!current.data ? current.error ?? (stateQuery.data ? null : stateQuery.error) : previousMonth && !previous.data ? previous.error : null)

  const [photoOpen, setPhotoOpen] = useState(false)
  const [receiptId, setReceiptId] = useState<string | null>(null)
  const [copyFallback, setCopyFallback] = useState<{ kind: CopyKind; value: string } | null>(null)
  const [notice, setNotice] = useState<{ id: number; text: string } | null>(null)
  const receipt = useAttendanceReceipt(receiptId)
  const photo = useProfilePhotoSave()

  useEffect(() => onSessionEnd(() => { setPhotoOpen(false); setReceiptId(null); setCopyFallback(null) }), [onSessionEnd])
  const unauthorized = [self.error, stateQuery.error, current.error, previous.error, receipt.error].some(isUnauthorized)
  useEffect(() => { if (unauthorized) recheckSession() }, [unauthorized, recheckSession])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 2600)
    return () => window.clearTimeout(timer)
  }, [notice])
  const notify = (text: string) => setNotice(previous => ({ id: (previous?.id ?? 0) + 1, text }))

  async function copy(kind: CopyKind, value: string) {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard tidak tersedia.')
      await navigator.clipboard.writeText(value)
      notify(copyNames[kind].done)
    } catch {
      setCopyFallback({ kind, value })
    }
  }

  async function savePhoto(file: File): Promise<string | null> {
    const message = await photo.save(file)
    if (!message) {
      setPhotoOpen(false)
      notify('Foto profil diperbarui.')
    }
    return message
  }

  const historyLink = (month: Month | null) => (month && month !== currentMonth ? `/employee/history?month=${month}` : '/employee/history')
  const workdays = useMemo(() => new Set<number>(attendanceRules.weekdays), [])
  const avatar = employee?.avatarUrl ?? user?.avatarUrl ?? null
  const name = employee?.name ?? user?.name ?? ''
  const selfError = employee ? undefined : queryIssue(self.error)
  const receiptMissing = receipt.error instanceof ApiError && receipt.error.status === 404

  return <div className="employee-profile">
    <h1 id="page-heading" tabIndex={-1} className="sr-only">Profil Saya</h1>

    <section className="profile-cover" aria-labelledby="profile-name">
      <div className="profile-cover__art" aria-hidden="true">
        <img className="profile-cover__skyline" src={skyline} alt="" />
        <img className="profile-cover__deka" src={dekaWave} alt="" />
      </div>
      <div className="profile-summary">
        <button type="button" className="profile-portrait" aria-label="Ubah foto profil" disabled={!employee}
          onClick={() => setPhotoOpen(true)}>
          <Avatar name={name || 'Karyawan'} src={avatar} size="fill" decorative />
          <span className="profile-portrait__badge" aria-hidden="true"><Camera /></span>
        </button>
        <div className="profile-name">
          <div className="profile-name__title">
            <h2 id="profile-name">{name || 'Profil karyawan'}</h2>
            {employee?.active && <Badge label="Aktif" intent="aktif" icon={CircleCheck} />}
          </div>
          {employee
            ? <p>Karyawan <span aria-hidden="true">·</span> <b>{employee.division.name}</b></p>
            : selfError ? <p role="alert">{selfError.message}</p> : <div className="profile-name__loading"><Skeleton variant="line" /></div>}
          {selfError
            ? <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => { void self.refetch() }}>Coba lagi</Button>
            : <button type="button" className="profile-link" disabled={!employee} onClick={() => setPhotoOpen(true)}>Ubah foto profil</button>}
        </div>
      </div>
    </section>

    <div className="profile-columns">
      <section className="profile-panel" aria-labelledby="profile-data-title">
        <div className="profile-panel__title">
          <h2 id="profile-data-title">Data karyawan</h2>
          <span><LockKeyhole aria-hidden="true" />Dikelola HRD</span>
        </div>
        {employee
          ? <dl className="profile-fields">
            <Field icon={IdCard} label="Nomor induk karyawan" action={<button type="button" className="profile-copy"
              aria-label={copyNames.nik.button} onClick={() => { void copy('nik', employee.nik) }}><Copy aria-hidden="true" size={18} /></button>}>
              {employee.nik}
            </Field>
            <Field icon={Mail} label="Email kantor" action={<button type="button" className="profile-copy"
              aria-label={copyNames.email.button} onClick={() => { void copy('email', employee.email) }}><Copy aria-hidden="true" size={18} /></button>}>
              {employee.email}
            </Field>
            <Field icon={Building2} label="Divisi">{employee.division.name}</Field>
            <Field icon={MapPin} label="Kota">{employee.city ?? <span className="profile-empty">Belum diisi</span>}</Field>
          </dl>
          : selfError ? <p className="text-small text-secondary">{selfError.message}</p>
            : <div aria-busy="true" className="py-4"><Skeleton variant="line" count={4} /></div>}
      </section>

      <section className="profile-panel" aria-labelledby="profile-schedule-title">
        <div className="profile-panel__title">
          <h2 id="profile-schedule-title">Jadwal kerja</h2>
          <span className="profile-wfh"><House aria-hidden="true" />WFH</span>
        </div>
        <ul className="profile-week" aria-label="Hari kerja mingguan">
          {WEEK.map(([label, day]) => {
            const work = workdays.has(day)
            return <li key={label} className={work ? 'is-workday' : 'is-restday'}>
              {label}{work ? <Check aria-hidden="true" /> : <Minus aria-hidden="true" />}
              <span className="sr-only">{work ? ', hari kerja' : ', libur'}</span>
            </li>
          })}
        </ul>
        <dl className="profile-fields profile-fields--schedule">
          <Field icon={BriefcaseBusiness} label="Jam kerja">{hhmm(attendanceRules.starts)} – {hhmm(attendanceRules.closes)} WIB</Field>
          <Field icon={Sunrise} label="Absensi dibuka">{hhmm(attendanceRules.opens)} WIB</Field>
          <Field icon={CircleCheck} label="Batas tepat waktu">{hhmm(attendanceRules.cutoff)} WIB</Field>
        </dl>
      </section>
    </div>

    <section className="profile-panel profile-last" aria-labelledby="profile-last-title">
      <div className="profile-panel__title">
        <h2 id="profile-last-title">Absensi terakhir</h2>
        <Link className="profile-link" to={historyLink(latest ? monthOf(latest.date) : currentMonth)}>
          Lihat riwayat <ArrowRight aria-hidden="true" size={16} />
        </Link>
      </div>
      {latest
        ? <div className="profile-last__body">
          <div className="profile-last__when">
            <CalendarCheck2 aria-hidden="true" />
            <div className="min-w-0">
              <strong>{formatLocalDate(latest.date, 'long')}</strong>
              <small>{formatWibTime(latest.checkedInAt, { seconds: false })} WIB · {latest.locationLabel ?? 'Lokasi tidak tersedia'}</small>
            </div>
          </div>
          {latest.status === 'HADIR'
            ? <Badge label={recordLabel(latest)} intent="hadir" icon={CircleCheck} />
            : <Badge label={recordLabel(latest)} intent="terlambat" icon={ClockAlert} />}
          <Button variant="secondary" icon={Eye} onClick={() => setReceiptId(latest.id)}>Lihat bukti</Button>
        </div>
        : lastError
          ? <div role="alert" className="profile-last__state">
            <p>{lastError.message}</p>
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => {
              if (!stateQuery.data) void stateQuery.refetch()
              else if (!current.data) void current.refetch()
              else void previous.refetch()
            }}>Coba lagi</Button>
          </div>
          : lastLoading
            ? <div aria-busy="true"><Skeleton variant="line" count={2} /></div>
            : <p className="profile-last__state">Belum ada absensi yang tercatat.</p>}
    </section>

    <div role="status" aria-live="polite" className={notice ? 'profile-toast' : 'sr-only'}>
      {notice && <span key={notice.id}>{notice.text}</span>}
    </div>

    {photoOpen && <ProfilePhotoDialog open name={name} currentSrc={avatar} busy={photo.busy}
      onClose={() => setPhotoOpen(false)} onSave={savePhoto} />}
    {copyFallback && <Overlay open title={copyNames[copyFallback.kind].title} onClose={() => setCopyFallback(null)}
      footer={<Button variant="secondary" fullWidth onClick={() => setCopyFallback(null)}>Tutup</Button>}>
      <p className="text-small text-secondary">Pilih teks di bawah dan gunakan perintah salin di perangkatmu.</p>
      <input className="profile-copy-field" aria-label="Teks untuk disalin" value={copyFallback.value} readOnly data-autofocus
        onFocus={event => event.currentTarget.select()} />
    </Overlay>}
    <Suspense fallback={receiptId ? <p role="status" className="sr-only">Memuat…</p> : null}>
      {receiptId && <AttendanceReceipt open onClose={() => setReceiptId(null)}
        record={receipt.data} employee={employee} loading={receipt.isPending || (receipt.isFetching && !receipt.data)}
        missing={receiptMissing} error={receiptMissing || receipt.data ? undefined : queryIssue(receipt.error)}
        onRetry={() => { void receipt.refetch() }} demo={demoAvailable} />}
    </Suspense>
  </div>
}
