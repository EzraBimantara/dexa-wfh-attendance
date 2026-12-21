import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { CircleAlert, Info, LoaderCircle, RotateCcw } from 'lucide-react'
import { Badge } from '../../../components/ui/Badge'
import { Button } from '../../../components/ui/Button'
import { Overlay } from '../../../components/ui/Overlay'
import { formatLocalDate, formatWibTime } from '../../../lib/date-time/format'
import { wibParts } from '../../../lib/date-time/wib'
import type { AttendanceLocation, AttendanceRecord, AttendanceState, Employee } from '../../../types'
import { confirmReason, dialogCopy, predictionFor, requirementsLabel } from '../capture-model'
import type { EvidenceReadiness } from '../capture-model'
import { toInstant } from '../clock-sync'
import { submitMessages } from '../submit-flow'
import type { SubmitOutcome } from '../submit-flow'
import { usePhotoCapture } from '../use-camera'
import { useGeolocation } from '../use-geolocation'
import { AttendanceIdentity } from './AttendanceIdentity'
import { CameraCapture } from './CameraCapture'
import { LocationCard } from './LocationCard'
import './attendance-dialog.css'

// Statically false outside DEV + mock: the "Mode demo" label and the simulated location are
// stripped from production and HTTP bundles.
const DEMO_BUILD = import.meta.env.DEV && import.meta.env.VITE_API_MODE === 'mock'

export interface AttendanceDialogProps {
  open: boolean
  onClose: () => void
  employee?: Employee // employees.self for the identity header; undefined while loading
  state?: AttendanceState // live display state from the page (rules.ts on live server time)
  nowMs: number | null // live server time
  busy: boolean // a submit is in flight (page level)
  onSubmit: (photo: File, location: AttendanceLocation) => Promise<SubmitOutcome | null>
  onDone: (result: { kind: 'success' | 'existing'; record: AttendanceRecord }) => void
  simulatedLocation?: { latitude: number; longitude: number; accuracyMeters: number; label: string } // DEV && mock only
  demo?: boolean // DEV && mock: show "Mode demo" in the header
  registerCleanup: (cleanup: () => void) => () => void // auth.onSessionEnd: logout, account or scenario change
}

// "Absensi WFH" (04D wide modal). One session per opening: closing unmounts it, which stops the
// camera, revokes the preview URLs and drops the File and the coordinates.
export function AttendanceDialog(props: AttendanceDialogProps) {
  return props.open ? <AttendanceSession {...props} /> : null
}

type Banner =
  // Bound to the payload it was about; it disappears once the photo or location changes.
  | { kind: 'retry' | 'conflict' | 'invalid'; message: string; photo: File; location: AttendanceLocation }
  | { kind: 'closed' | 'forbidden'; message: string }

interface FieldErrors {
  photo?: { file: File; message: string }
  location?: { location: AttendanceLocation; message: string }
}

const confirmBase = 'relative inline-flex min-h-control items-center justify-center gap-2 rounded-button px-4 py-2 text-small font-semibold disabled:cursor-not-allowed'

function AttendanceSession({
  onClose, employee, state, nowMs, busy, onSubmit, onDone, simulatedLocation, demo = false, registerCleanup,
}: AttendanceDialogProps) {
  const reasonId = useId()
  const serverNow = useRef(nowMs)
  useEffect(() => { serverNow.current = nowMs })
  const geo = useGeolocation(serverNow)
  const camera = usePhotoCapture()
  const [banner, setBanner] = useState<Banner | null>(null)
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [blocked, setBlocked] = useState<string | null>(null)
  const sending = useRef(false)
  const alive = useRef(false)
  const refocus = useRef(false)
  const confirmButton = useRef<HTMLButtonElement>(null)
  const bannerBox = useRef<HTMLDivElement>(null)
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  // Evidence exactly as it will be sent: the same File and location objects until the user
  // retakes, uploads, refreshes or picks again (the page keys idempotency on their identity).
  const location = geo.state.status === 'ready' ? geo.state.location : null
  const photo = camera.state.phase === 'preview' ? camera.state.photo?.file ?? null : null
  const locationError = fieldErrors.location && fieldErrors.location.location === location ? fieldErrors.location.message : undefined
  const photoError = fieldErrors.photo && fieldErrors.photo.file === photo ? fieldErrors.photo.message : undefined
  const locationReadiness: EvidenceReadiness = location ? (locationError ? 'invalid' : 'ready')
    : geo.state.status === 'locating' ? 'pending' : 'missing'
  const photoReadiness: EvidenceReadiness = photo ? (photoError ? 'invalid' : 'ready')
    : camera.state.phase === 'idle' ? 'missing' : 'pending'
  const met = Number(locationReadiness === 'ready') + Number(photoReadiness === 'ready')

  // A WIB date change while open: nothing is sent for the old date.
  const today = state?.date ?? (nowMs === null ? null : wibParts(toInstant(nowMs)).date)
  const [openedOn, setOpenedOn] = useState(today)
  useEffect(() => { if (openedOn === null && today !== null) setOpenedOn(today) }, [openedOn, today])
  const dateChanged = openedOn !== null && today !== null && today !== openedOn

  const locked = blocked !== null || dateChanged || (state !== undefined && !state.canSubmit)
  const reason = confirmReason({ busy, state, blocked, dateChanged, location: locationReadiness, photo: photoReadiness })
  const prediction = predictionFor(state)

  const { reset: resetLocation } = geo
  const { reset: resetPhoto, stop: stopCamera } = camera
  const clearEvidence = useCallback(() => {
    resetPhoto()
    resetLocation()
    setBanner(null)
    setFieldErrors({})
  }, [resetLocation, resetPhoto])

  // Logout, account or scenario change: drop everything and close.
  const closeLatest = useRef(onClose)
  useEffect(() => { closeLatest.current = onClose })
  useEffect(() => registerCleanup(() => {
    clearEvidence()
    closeLatest.current()
  }), [clearEvidence, registerCleanup])

  // Once submitting is impossible (17.00, date change, server said closed) the camera stops.
  useEffect(() => { if (locked) stopCamera() }, [locked, stopCamera])

  // After an attempt that ended in the dialog: bring its message into view (it sits below the
  // cards, possibly under the sticky footer) and keep keyboard focus inside the dialog.
  useEffect(() => {
    if (!refocus.current || busy) return
    refocus.current = false
    bannerBox.current?.scrollIntoView({ block: 'nearest' })
    const active = document.activeElement
    if (active && active !== document.body && active.isConnected) return
    ;(bannerBox.current ?? confirmButton.current)?.focus()
  })

  const close = () => {
    if (busy) return
    clearEvidence()
    onClose()
  }

  const send = async (file: File, place: AttendanceLocation) => {
    if (sending.current || busy) return
    sending.current = true
    setBanner(null)
    let outcome: SubmitOutcome | null
    try {
      outcome = await onSubmit(file, place)
    } catch {
      outcome = { kind: 'retry', message: submitMessages.retry }
    } finally {
      sending.current = false
    }
    if (!alive.current || !outcome) return
    refocus.current = true
    switch (outcome.kind) {
      case 'success':
      case 'existing':
        clearEvidence()
        onDone({ kind: outcome.kind, record: outcome.record })
        return
      case 'invalid':
        setFieldErrors({
          photo: outcome.fields.photo ? { file, message: outcome.fields.photo } : undefined,
          location: outcome.fields.location ? { location: place, message: outcome.fields.location } : undefined,
        })
        setBanner({ kind: 'invalid', message: outcome.message, photo: file, location: place })
        return
      case 'closed':
        setBlocked(outcome.message)
        setBanner({ kind: 'closed', message: outcome.message })
        return
      case 'conflict':
      case 'retry':
        setBanner({ kind: outcome.kind, message: outcome.message, photo: file, location: place })
        return
      case 'forbidden':
        setBanner({ kind: 'forbidden', message: outcome.message })
        return
      case 'unauthenticated':
        clearEvidence()
        onClose()
        return
      case 'aborted':
        return
    }
  }

  const confirm = () => {
    if (busy || reason !== null || !photo || !location) return
    void send(photo, location)
  }

  const shown = banner && ('photo' in banner ? banner.photo === photo && banner.location === location : true) ? banner : null
  const time = nowMs === null
    ? <><span aria-hidden="true">--.--.--</span><span className="sr-only">Jam server belum tersedia</span> WIB</>
    : <><time dateTime={toInstant(nowMs)}>{formatWibTime(nowMs)}</time> WIB</>

  const footer = <>
    <Button variant="secondary" disabled={busy} onClick={close}>Batal</Button>
    <p id={reasonId} className="attendance-dialog__reason" aria-live="polite">{reason}</p>
    {/* Button primitive look; aria-describedby links the visible reason. While sending, the
        button stays focusable (aria-disabled) so focus is not lost. */}
    <button ref={confirmButton} type="button" onClick={confirm} aria-describedby={reasonId}
      aria-busy={busy || undefined} aria-disabled={busy || undefined} disabled={!busy && reason !== null}
      className={`${confirmBase} attendance-dialog__confirm ${!busy && reason !== null ? 'bg-disabled text-secondary' : 'bg-brand text-on-brand enabled:hover:bg-brand-hover enabled:active:bg-brand-pressed'}`}>
      {busy && <LoaderCircle aria-hidden="true" size={18} className="absolute" />}
      <span className={`inline-flex items-center gap-2 ${busy ? 'opacity-0' : ''}`}>Konfirmasi absensi</span>
    </button>
  </>

  return <Overlay open title="Absensi WFH" size="lg" layout="sectioned" dismissOnBackdrop={false} busy={busy}
    onClose={close} footer={footer} className="attendance-dialog">
    <AttendanceIdentity employee={employee} date={today ? formatLocalDate(today, 'long') : 'Memuat tanggal…'} time={time}
      context={DEMO_BUILD && demo ? 'Mode demo' : 'Absensi WFH'}
      status={<Badge label={prediction.label} intent={prediction.intent} dot />} />
    <div className="attendance-dialog__requirements">
      <h3>Syarat absensi</h3>
      <span className="attendance-dialog__progress" aria-hidden="true"><i style={{ width: `${met * 50}%` }} /></span>
      <span role="status">{requirementsLabel(met)}</span>
    </div>
    <div className="attendance-dialog__grid">
      <LocationCard state={geo.state} onLocate={geo.locate} error={locationError} disabled={busy || locked}
        simulatedLabel={DEMO_BUILD ? simulatedLocation?.label : undefined} simulateDisabled={nowMs === null}
        onSimulate={DEMO_BUILD && simulatedLocation ? () => geo.simulate(simulatedLocation) : undefined} />
      <CameraCapture controller={camera} error={photoError} disabled={busy || locked} />
    </div>
    <p className="attendance-dialog__note"><Info aria-hidden="true" /><span>{dialogCopy.note}</span></p>
    <div role="alert">
      {shown && <div ref={bannerBox} tabIndex={-1} className="attendance-dialog__banner">
        <CircleAlert aria-hidden="true" />
        <p>{shown.message}</p>
        {/* No replay of old evidence for a new day; after 17.00 on the same day the replay stays
            allowed so a lost response still returns the committed record. */}
        {shown.kind === 'retry' && <Button variant="secondary" size="sm" icon={RotateCcw} disabled={busy || dateChanged || blocked !== null}
          onClick={() => void send(shown.photo, shown.location)}>Coba lagi</Button>}
      </div>}
    </div>
  </Overlay>
}
