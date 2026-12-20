import { useCallback, useEffect, useRef, useState } from 'react'
import { inspectEvidence } from '../../lib/files/evidence'
import type { EvidenceIssue } from '../../lib/files/evidence'
import { CAPTURE, cameraFailure, cameraSupport, captureSize } from './capture-model'
import type { CameraIssue, PhotoPhase, PhotoSource } from './capture-model'

export interface EvidencePhoto {
  file: File
  url: string // object URL for the local preview; revoked as soon as the photo is dropped
  source: PhotoSource
}

export interface PhotoState {
  phase: PhotoPhase
  photo: EvidencePhoto | null // the accepted photo ('preview')
  retaking: boolean // camera opened from a preview: "Kembali" brings that photo back
  stream: MediaStream | null // 'live' only
  cameraIssue: CameraIssue | null
  uploadIssue: EvidenceIssue | null
}

export interface PhotoController {
  state: PhotoState
  // Camera API present and secure origin. Checked without asking for any permission.
  supported: boolean
  unsupported: 'no-api' | 'insecure' | null
  open(): void // "Buka kamera" (user action only)
  retake(): void // "Ambil ulang": the current photo stays until a new one replaces it
  back(): void // "Kembali": stop the camera; restore the previous photo when retaking
  capture(video: HTMLVideoElement | null): void // "Ambil foto"
  upload(file: File): void // labelled file input
  discard(): void // "Ganti foto"
  stop(): void // stop a requesting or live camera only
  reset(): void // stop the camera, revoke every URL, forget the File
}

const initial: PhotoState = { phase: 'idle', photo: null, retaking: false, stream: null, cameraIssue: null, uploadIssue: null }

function stopTracks(stream: MediaStream | null): void {
  for (const track of stream?.getTracks() ?? []) track.stop()
}

// A real decode, so a file with a valid header but broken image data is refused.
async function decodes(file: Blob): Promise<boolean> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file)
      const ok = bitmap.width > 0 && bitmap.height > 0
      bitmap.close()
      return ok
    } catch { return false }
  }
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    return image.naturalWidth > 0
  } catch { return false } finally { URL.revokeObjectURL(url) }
}

function supportIssue(): 'no-api' | 'insecure' | null {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return 'no-api'
  return cameraSupport({ hasApi: typeof navigator.mediaDevices?.getUserMedia === 'function', secure: window.isSecureContext })
}

// Photo evidence for the attendance dialog: front camera or upload, one File at a time.
// Every async step carries an operation id; a newer operation, a reset or unmount makes the
// step a no-op, and a stream that arrives late is stopped at once. The File and its object
// URL exist only here (component state); nothing is stored, logged or put in a URL.
export function usePhotoCapture(): PhotoController {
  const [state, setState] = useState<PhotoState>(initial)
  const [unsupported] = useState(supportIssue)
  const live = useRef<PhotoState>(initial) // synchronous mirror of the committed state
  const run = useRef(0)
  const stream = useRef<MediaStream | null>(null)
  const previous = useRef<EvidencePhoto | null>(null) // photo kept while retaking
  const urls = useRef(new Set<string>())

  const commit = useCallback((patch: Partial<PhotoState>) => {
    live.current = { ...live.current, ...patch }
    setState(live.current)
  }, [])
  const stopStream = useCallback(() => {
    stopTracks(stream.current)
    stream.current = null
  }, [])
  const keep = useCallback((file: File, source: PhotoSource): EvidencePhoto => {
    const url = URL.createObjectURL(file)
    urls.current.add(url)
    return { file, url, source }
  }, [])
  const release = useCallback((photo: EvidencePhoto | null) => {
    if (photo && urls.current.delete(photo.url)) URL.revokeObjectURL(photo.url)
  }, [])
  const releaseAll = useCallback(() => {
    for (const url of urls.current) URL.revokeObjectURL(url)
    urls.current.clear()
    previous.current = null
  }, [])

  // Dialog closed or unmounted: stop the tracks, revoke the URLs, drop the File, ignore late answers.
  useEffect(() => () => {
    run.current++
    stopStream()
    releaseAll()
    live.current = initial
  }, [releaseAll, stopStream])

  // Back to the photo kept for a retake, or to the idle choice, showing why.
  const fallBack = useCallback((cameraIssue: CameraIssue | null) => {
    stopStream()
    const kept = previous.current
    previous.current = null
    commit(kept
      ? { phase: 'preview', photo: kept, retaking: false, stream: null, cameraIssue }
      : { phase: 'idle', photo: null, retaking: false, stream: null, cameraIssue })
  }, [commit, stopStream])

  const accept = useCallback((file: File, source: PhotoSource) => {
    run.current++
    stopStream()
    release(previous.current)
    previous.current = null
    release(live.current.photo)
    commit({ phase: 'preview', photo: keep(file, source), retaking: false, stream: null, cameraIssue: null, uploadIssue: null })
  }, [commit, keep, release, stopStream])

  const open = useCallback(() => {
    const id = ++run.current
    stopStream()
    if (unsupported) { fallBack(unsupported); return }
    commit({ phase: 'requesting', stream: null, cameraIssue: null, uploadIssue: null })
    let request: Promise<MediaStream>
    try {
      request = navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false })
    } catch (error) {
      fallBack(cameraFailure(error))
      return
    }
    request.then(media => {
      // Permission granted after a reset, close or newer action: stop this stream at once.
      if (id !== run.current) { stopTracks(media); return }
      stream.current = media
      for (const track of media.getVideoTracks()) {
        track.addEventListener('ended', () => { if (id === run.current) { run.current++; fallBack('ended') } })
      }
      commit({ phase: 'live', stream: media })
    }, (error: unknown) => {
      if (id === run.current) fallBack(cameraFailure(error))
    })
  }, [commit, fallBack, stopStream, unsupported])

  const retake = useCallback(() => {
    const { phase, photo } = live.current
    if (phase !== 'preview' || !photo) return
    previous.current = photo
    commit({ photo: null, retaking: true, cameraIssue: null, uploadIssue: null })
    open()
  }, [commit, open])

  const back = useCallback(() => {
    run.current++
    fallBack(null)
  }, [fallBack])

  const capture = useCallback((video: HTMLVideoElement | null) => {
    if (live.current.phase !== 'live' || !video) return
    const size = captureSize(video.videoWidth, video.videoHeight)
    if (!size) { commit({ cameraIssue: 'no-frame' }); return }
    const id = ++run.current
    const canvas = document.createElement('canvas')
    canvas.width = size.width
    canvas.height = size.height
    try {
      const context = canvas.getContext('2d')
      if (!context) throw new Error('2d context unavailable')
      // The file keeps the camera's own orientation; only the live preview is mirrored (CSS).
      context.drawImage(video, 0, 0, size.width, size.height)
    } catch {
      run.current++
      fallBack('capture-failed')
      return
    }
    // The frame is in the canvas: the camera stops right away.
    stopStream()
    commit({ phase: 'checking', stream: null, cameraIssue: null })
    const failed = () => { if (id === run.current) { run.current++; fallBack('capture-failed') } }
    try {
      canvas.toBlob(blob => {
        canvas.width = 0
        canvas.height = 0
        if (id !== run.current) return
        if (!blob) { failed(); return }
        const file = new File([blob], CAPTURE.fileName, { type: CAPTURE.type })
        // Same checks as the API (type by magic bytes, 5 MiB): a frame passes, but UI and API agree.
        void inspectEvidence(file).then(result => {
          if (id !== run.current) return
          if (result.ok) accept(file, 'camera')
          else failed()
        }, failed)
      }, CAPTURE.type, CAPTURE.quality)
    } catch { failed() }
  }, [accept, commit, fallBack, stopStream])

  const upload = useCallback((file: File) => {
    const id = ++run.current
    stopStream()
    commit({ phase: 'checking', stream: null, cameraIssue: null, uploadIssue: null })
    const refuse = (uploadIssue: EvidenceIssue) => {
      if (id !== run.current) return
      run.current++
      const kept = previous.current
      previous.current = null
      commit(kept
        ? { phase: 'preview', photo: kept, retaking: false, uploadIssue }
        : { phase: 'idle', photo: null, retaking: false, uploadIssue })
    }
    void (async () => {
      const result = await inspectEvidence(file)
      if (id !== run.current) return
      if (!result.ok) { refuse(result.issue); return }
      const readable = await decodes(file)
      if (id !== run.current) return
      if (readable) accept(file, 'upload')
      else refuse('UNREADABLE')
    })().catch(() => refuse('UNREADABLE'))
  }, [accept, commit, stopStream])

  const discard = useCallback(() => {
    run.current++
    stopStream()
    release(previous.current)
    previous.current = null
    release(live.current.photo)
    commit({ ...initial })
  }, [commit, release, stopStream])

  const stop = useCallback(() => {
    const { phase } = live.current
    if (phase === 'requesting' || phase === 'live') back()
  }, [back])

  const reset = useCallback(() => {
    run.current++
    stopStream()
    releaseAll()
    commit({ ...initial })
  }, [commit, releaseAll, stopStream])

  return { state, supported: unsupported === null, unsupported, open, retake, back, capture, upload, discard, stop, reset }
}
