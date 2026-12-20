import { useEffect, useId, useRef } from 'react'
import { Camera, CircleAlert, LoaderCircle, RotateCcw, ScanFace, Upload } from 'lucide-react'
import { evidenceMessages } from '../../../lib/files/evidence'
import { cameraMessages, cameraView, photoChip, photoSourceLabels } from '../capture-model'
import type { PhotoController } from '../use-camera'
import './attendance-dialog.css'

export interface CameraCaptureProps {
  controller: PhotoController
  // Submitting or the dialog cannot submit any more: every action is off.
  disabled?: boolean
  // Server field error for the photo currently shown (413/422).
  error?: string
}

const hints = {
  choose: 'JPG atau PNG, maksimal 5 MB.',
  requesting: 'Izinkan kamera bila browser meminta.',
  live: 'Kamera akan berhenti setelah foto diambil.',
  checking: 'Memeriksa foto…',
} as const

// Foto requirement (04D .requirement.photo): front camera or upload. Only the live camera
// viewport is dark. The camera starts on "Buka kamera" only; every track stops after the
// capture and when the dialog closes (usePhotoCapture).
export function CameraCapture({ controller, disabled = false, error }: CameraCaptureProps) {
  const { state, supported } = controller
  const { phase, photo, stream, cameraIssue, uploadIssue } = state
  const headingId = useId()
  const hintId = useId()
  const messageId = useId()
  const uploadId = useId()
  const noticeId = useId()
  const video = useRef<HTMLVideoElement>(null)
  const openButton = useRef<HTMLButtonElement>(null)
  const uploadInput = useRef<HTMLInputElement>(null)
  const backButton = useRef<HTMLButtonElement>(null)
  const captureButton = useRef<HTMLButtonElement>(null)
  const changeButton = useRef<HTMLButtonElement>(null)
  const retakeButton = useRef<HTMLButtonElement>(null)

  const view = cameraView({ phase, retaking: state.retaking, disabled, supported, cameraIssue, uploadIssue: !!uploadIssue, fieldError: !!error })
  const flagged = phase === 'preview' && !!photo && !!error
  const ready = phase === 'preview' && !!photo && !error
  const chip = photoChip(view, ready, flagged)
  // Errors of the last action (announced) and the static notice when no camera can be offered.
  const message = error ?? (uploadIssue ? evidenceMessages[uploadIssue] : cameraIssue ? cameraMessages[cameraIssue] : null)
  const notice = controller.unsupported && cameraIssue !== controller.unsupported ? cameraMessages[controller.unsupported] : null
  const hint = phase === 'preview' && photo ? `${photoSourceLabels[photo.source]} · Periksa foto sebelum konfirmasi.`
    : phase === 'requesting' ? hints.requesting : phase === 'live' ? hints.live : phase === 'checking' ? hints.checking : hints.choose

  // The live stream is shown mirrored (CSS); srcObject cannot be set through a React prop.
  useEffect(() => {
    const element = video.current
    if (!element || !stream) return
    element.muted = true
    element.srcObject = stream
    element.play().catch(() => { /* autoplay muted; the stream keeps playing once allowed */ })
    return () => { element.srcObject = null }
  }, [stream])

  // When a phase change removed the focused control, move focus to the next sensible action
  // instead of leaving it on <body>. Focus elsewhere is never taken.
  const previousPhase = useRef(phase)
  useEffect(() => {
    if (previousPhase.current === phase) return
    previousPhase.current = phase
    const active = document.activeElement
    if (active && active !== document.body && active.isConnected) return
    const target = phase === 'requesting' ? backButton.current
      : phase === 'live' ? captureButton.current
        : phase === 'preview' ? (photo?.source === 'upload' || !retakeButton.current ? changeButton.current : retakeButton.current)
          : phase === 'idle' ? (supported && !uploadIssue ? openButton.current : uploadInput.current) : null
    target?.focus()
  }, [phase, photo, supported, uploadIssue])

  const blank = phase !== 'live' && !(phase === 'preview' && photo)
  const ids = (...list: (string | false)[]) => list.filter(Boolean).join(' ') || undefined
  const cameraDescribedBy = ids(!!message && messageId, !!notice && noticeId)
  const uploadDescribedBy = ids(hintId, !!message && messageId)

  return <section className="evidence-card" aria-labelledby={headingId} data-state={view}>
    <div className="evidence-card__top">
      <h4 id={headingId} className="evidence-card__title"><Camera aria-hidden="true" />Foto</h4>
      <span className="evidence-status" data-tone={chip.tone}>{chip.label}</span>
    </div>
    <div className="evidence-stage" data-variant={phase === 'live' ? 'live' : blank ? 'blank' : 'photo'}>
      {phase === 'live' && <video ref={video} autoPlay muted playsInline aria-label="Tampilan kamera depan" />}
      {phase === 'preview' && photo && <img src={photo.url} alt="Pratinjau foto absensi" />}
      {(phase === 'requesting' || phase === 'checking') && <div className="evidence-stage__placeholder" role="status">
        <LoaderCircle aria-hidden="true" />
        <span>{phase === 'requesting' ? 'Menunggu izin kamera…' : 'Memeriksa foto…'}</span>
      </div>}
      {phase === 'idle' && <div className="evidence-stage__placeholder">
        <ScanFace aria-hidden="true" />
        <button ref={openButton} type="button" className="evidence-btn" data-size="fit" disabled={disabled || !supported}
          aria-describedby={cameraDescribedBy} onClick={controller.open}>
          <span className="evidence-btn__label"><Camera aria-hidden="true" />Buka kamera</span>
        </button>
      </div>}
    </div>
    <div className="evidence-actions">
      {(phase === 'idle' || phase === 'checking') && <>
        <input ref={uploadInput} id={uploadId} type="file" accept="image/jpeg,image/png" className="evidence-upload sr-only"
          disabled={disabled || phase === 'checking'} aria-describedby={uploadDescribedBy} aria-invalid={uploadIssue ? true : undefined}
          onChange={event => {
            const input = event.currentTarget
            const file = input.files?.[0]
            input.value = ''
            if (file) controller.upload(file)
          }} />
        <label htmlFor={uploadId} className="evidence-btn"><span className="evidence-btn__label"><Upload aria-hidden="true" />Unggah foto</span></label>
      </>}
      {(phase === 'requesting' || phase === 'live') && <>
        <button ref={backButton} type="button" className="evidence-btn" disabled={disabled} onClick={controller.back}>
          <span className="evidence-btn__label">Kembali</span>
        </button>
        {phase === 'live' && <button ref={captureButton} type="button" className="evidence-btn" data-variant="primary" disabled={disabled}
          aria-describedby={message ? messageId : undefined} onClick={() => controller.capture(video.current)}>
          <span className="evidence-btn__label"><Camera aria-hidden="true" />Ambil foto</span>
        </button>}
      </>}
      {phase === 'preview' && photo && <>
        <button ref={changeButton} type="button" className="evidence-btn" disabled={disabled} onClick={controller.discard}>
          <span className="evidence-btn__label"><RotateCcw aria-hidden="true" />Ganti foto</span>
        </button>
        {supported && <button ref={retakeButton} type="button" className="evidence-btn" disabled={disabled} onClick={controller.retake}>
          <span className="evidence-btn__label"><Camera aria-hidden="true" />Ambil ulang</span>
        </button>}
      </>}
    </div>
    {notice && <p id={noticeId} className="evidence-notice"><CircleAlert aria-hidden="true" /><span>{notice}</span></p>}
    <div role="alert">
      {message && <p id={messageId} className="evidence-error"><CircleAlert aria-hidden="true" /><span>{message}</span></p>}
    </div>
    <p id={hintId} className="evidence-foot">{hint}</p>
  </section>
}
