import { useEffect, useId, useRef } from 'react'
import { CircleAlert, FlaskConical, LoaderCircle, LocateFixed, MapPin, RefreshCw } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import mapArt from '../../../assets/illustrations/map-demo.svg'
import mapPin from '../../../assets/illustrations/map-pin.svg'
import { formatWibTime } from '../../../lib/date-time/format'
import { accuracyDiameter, formatAccuracy, formatCoordinates, locationChip, locationMessage } from '../capture-model'
import type { GeolocationState } from '../use-geolocation'
import './attendance-dialog.css'

// Statically false outside DEV + mock, so production and HTTP bundles drop the whole
// simulated-location UI (button and labels), not just hide it at runtime.
const DEMO_BUILD = import.meta.env.DEV && import.meta.env.VITE_API_MODE === 'mock'

export interface LocationCardProps {
  state: GeolocationState
  onLocate: () => void
  // DEV + mock only: the label of the explicit simulated location; adds "Gunakan lokasi simulasi".
  simulatedLabel?: string
  onSimulate?: () => void
  simulateDisabled?: boolean
  // Server field error for the location currently shown (422).
  error?: string
  disabled?: boolean
}

// Lokasi requirement (04D .requirement with the map): an illustrative map with an accuracy
// circle (decorative), the text equivalent, and an action that asks for the device location
// only when pressed. The map never shows the real place; the coordinates are the text.
export function LocationCard({ state, onLocate, simulatedLabel, onSimulate, simulateDisabled, error, disabled = false }: LocationCardProps) {
  const headingId = useId()
  const messageId = useId()
  const action = useRef<HTMLButtonElement>(null)
  const { status, location, source, obtainedAtMs } = state
  const locating = status === 'locating'
  const chip = locationChip(status, !!error)
  const message = error ?? locationMessage(status, state.reason)
  const simulated = DEMO_BUILD && source === 'simulated'
  const obtained = obtainedAtMs === null ? null : formatWibTime(obtainedAtMs)
  const title = location
    ? simulated ? simulatedLabel ?? 'Lokasi simulasi' : formatCoordinates(location)
    : locating ? 'Mencari lokasi…' : status === 'unavailable' ? 'Lokasi tidak tersedia' : 'Lokasi belum diambil'
  const meta = location
    ? `${simulated ? 'Bukan lokasi perangkat' : 'GPS perangkat'} · Akurasi\u00a0${formatAccuracy(location.accuracyMeters)}`
    : locating ? 'Izinkan akses lokasi bila browser meminta.' : status === 'idle' && !disabled ? 'Browser akan meminta izin lokasi.' : 'Lokasi belum tersedia.'
  const diameter = location ? accuracyDiameter(location.accuracyMeters) : 0

  // "Gunakan lokasi saat ini" and "Perbarui" sit in different rows; when one replaces the other
  // under keyboard focus, focus moves to the new one instead of falling back to <body>.
  const hasLocation = !!location
  const previous = useRef(hasLocation)
  useEffect(() => {
    if (previous.current === hasLocation) return
    previous.current = hasLocation
    const active = document.activeElement
    if (active && active !== document.body && active.isConnected) return
    action.current?.focus()
  }, [hasLocation])

  // Kept focusable while locating (aria-disabled + spinner, same name and width).
  const locateButton = (label: string, Icon: LucideIcon, fit: boolean) =>
    <button ref={action} type="button" className="evidence-btn" data-size={fit ? 'fit' : undefined} disabled={disabled}
      aria-busy={locating || undefined} aria-disabled={locating || undefined} aria-describedby={message ? messageId : undefined}
      onClick={() => { if (!locating) onLocate() }}>
      {locating && <LoaderCircle aria-hidden="true" className="evidence-btn__spinner" />}
      <span className="evidence-btn__label"><Icon aria-hidden="true" />{label}</span>
    </button>
  const offerSimulation = DEMO_BUILD && !!simulatedLabel && !!onSimulate

  return <section className="evidence-card" aria-labelledby={headingId} data-state={status}>
    <div className="evidence-card__top">
      <h4 id={headingId} className="evidence-card__title"><MapPin aria-hidden="true" />Lokasi</h4>
      <span className="evidence-status" data-tone={chip.tone}>{chip.label}</span>
    </div>
    {/* Decorative: the text below is the equivalent. */}
    <div className="evidence-map" aria-hidden="true" data-stale={location && locating ? '' : undefined}>
      <img className="evidence-map__art" src={mapArt} alt="" draggable={false} />
      {location && <>
        <i className="evidence-map__accuracy" style={{ width: diameter, height: diameter }} />
        <img className="evidence-map__pin" src={mapPin} alt="" draggable={false} />
      </>}
      <span className="evidence-map__chip">Ilustrasi lokasi</span>
    </div>
    <div className="evidence-position">
      <div>
        <b>{title}</b>
        <small>{meta}</small>
        {location && obtained && <small>{simulated ? 'Dipilih' : 'Diambil'} {obtained} WIB</small>}
      </div>
      {location && locateButton('Perbarui', RefreshCw, true)}
    </div>
    {(!location || offerSimulation) && <div className="evidence-actions">
      {!location && locateButton('Gunakan lokasi saat ini', LocateFixed, false)}
      {offerSimulation && <button type="button" className="evidence-btn" disabled={disabled || simulateDisabled} onClick={onSimulate}>
        <span className="evidence-btn__label"><FlaskConical aria-hidden="true" />Gunakan lokasi simulasi</span>
      </button>}
    </div>}
    <div role="alert">
      {message && <p id={messageId} className="evidence-error"><CircleAlert aria-hidden="true" /><span>{message}</span></p>}
    </div>
  </section>
}
