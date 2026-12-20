import { useCallback, useEffect, useRef, useState } from 'react'
import type { AttendanceLocation } from '../../types'
import {
  GEOLOCATION_OPTIONS, GEOLOCATION_WATCHDOG_MS, locationFailure, locationFromFix, locationSupport, simulatedFix,
} from './capture-model'
import type { LocationSource, LocationStatus, LocationUnavailable } from './capture-model'

export interface GeolocationState {
  status: LocationStatus
  // The accepted fix. While a refresh runs ('locating') the previous fix stays visible but does
  // not count; any failure clears it, so a denial never satisfies the requirement.
  location: AttendanceLocation | null
  source: LocationSource | null
  reason?: LocationUnavailable
  // Server time (epoch ms) when the fix was accepted: display only.
  obtainedAtMs: number | null
}

export interface GeolocationController {
  state: GeolocationState
  // User action only ("Gunakan lokasi saat ini" / "Perbarui"); the latest request wins.
  locate(): void
  // DEV + mock: the explicit, labelled simulation chosen by the user.
  simulate(source: { latitude: number; longitude: number; accuracyMeters: number }): void
  // Ignore any pending answer and forget the coordinates.
  reset(): void
}

const initial: GeolocationState = { status: 'idle', location: null, source: null, obtainedAtMs: null }

// Location for the attendance dialog. The coordinates live only in this component state; a
// request counter makes every late callback (after a newer request, a reset or unmount) a no-op.
export function useGeolocation(serverNow: { readonly current: number | null }): GeolocationController {
  const [state, setState] = useState<GeolocationState>(initial)
  const run = useRef(0)
  const watchdog = useRef<number | undefined>(undefined)

  const cancel = useCallback(() => {
    run.current++
    window.clearTimeout(watchdog.current)
    watchdog.current = undefined
  }, [])
  // Unmount (dialog closed): answers that arrive later are ignored.
  useEffect(() => cancel, [cancel])

  const locate = useCallback(() => {
    const geolocation = typeof navigator === 'undefined' ? undefined : navigator.geolocation
    const unsupported = locationSupport({ hasApi: !!geolocation, secure: window.isSecureContext })
    cancel()
    if (unsupported || !geolocation) {
      setState({ ...initial, status: 'unavailable', reason: unsupported ?? 'no-api' })
      return
    }
    const id = run.current
    const current = () => id === run.current
    const finish = (next: GeolocationState) => {
      if (!current()) return
      cancel()
      setState(next)
    }
    setState(previous => ({ ...previous, status: 'locating', reason: undefined }))
    watchdog.current = window.setTimeout(() => finish({ ...initial, status: 'timeout' }), GEOLOCATION_WATCHDOG_MS)
    try {
      geolocation.getCurrentPosition(position => {
        if (!current()) return
        const now = serverNow.current
        const location = locationFromFix(position.coords, position.timestamp, now)
        finish(location
          ? { status: 'ready', location, source: 'gps', obtainedAtMs: now }
          : { ...initial, status: 'unavailable', reason: 'position' })
      }, error => {
        const failure = locationFailure(error.code)
        finish({ ...initial, status: failure.status, reason: failure.reason })
      }, GEOLOCATION_OPTIONS)
    } catch {
      finish({ ...initial, status: 'unavailable', reason: 'position' })
    }
  }, [cancel, serverNow])

  const simulate = useCallback((source: { latitude: number; longitude: number; accuracyMeters: number }) => {
    const now = serverNow.current
    const location = now === null ? null : simulatedFix(source, now)
    if (!location) return
    cancel()
    setState({ status: 'ready', location, source: 'simulated', obtainedAtMs: now })
  }, [cancel, serverNow])

  const reset = useCallback(() => {
    cancel()
    setState(initial)
  }, [cancel])

  return { state, locate, simulate, reset }
}
