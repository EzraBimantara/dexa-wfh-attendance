import { useEffect, useRef, useState } from 'react'
import { ImagePlus, Info } from 'lucide-react'
import { Avatar } from '../../components/ui/Avatar'
import { Button } from '../../components/ui/Button'
import { Overlay } from '../../components/ui/Overlay'
import { inspectEvidence, PROFILE_PHOTO_MAX_BYTES, profilePhotoMessages } from '../../lib/files/evidence'

// In the mock the photo lives in memory for this tab only; HTTP decides its own persistence.
const SESSION_ONLY = import.meta.env.VITE_API_MODE === 'mock'

export interface ProfilePhotoDialogProps {
  open: boolean; name: string; currentSrc: string | null; busy: boolean
  onClose: () => void; onSave: (file: File) => Promise<string | null>
}

// "Ubah foto profil" (04D portrait editor): 168 px preview, Pilih foto, Batal and Simpan foto.
// The file is checked by content (JPG/PNG, readable, ≤ 2 MB) with the same validator as the
// attendance evidence. Batal changes nothing; the preview URL is revoked when replaced or closed.
export function ProfilePhotoDialog({ open, name, currentSrc, busy, onClose, onSave }: ProfilePhotoDialogProps) {
  const input = useRef<HTMLInputElement>(null)
  const preview = useRef<string | null>(null)
  const alive = useRef(true)
  const [choice, setChoice] = useState<{ file: File; url: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      if (preview.current) URL.revokeObjectURL(preview.current)
      preview.current = null
    }
  }, [])

  const choose = (next: { file: File; url: string } | null) => {
    if (preview.current) URL.revokeObjectURL(preview.current)
    preview.current = next?.url ?? null
    setChoice(next)
  }

  async function pick(file: File | undefined) {
    if (!file) return
    setChecking(true)
    setError(null)
    const result = await inspectEvidence(file, PROFILE_PHOTO_MAX_BYTES)
    if (!alive.current) return
    setChecking(false)
    if (!result.ok) {
      choose(null)
      setError(profilePhotoMessages[result.issue])
      return
    }
    choose({ file, url: URL.createObjectURL(file) })
  }

  async function save() {
    if (!choice || busy) return
    setError(null)
    const message = await onSave(choice.file)
    if (alive.current && message) setError(message)
  }

  return <Overlay open={open} title="Ubah foto profil" onClose={onClose} busy={busy} size="md" layout="sectioned"
    footer={<>
      <Button variant="secondary" onClick={onClose} disabled={busy}>Batal</Button>
      <Button onClick={() => { void save() }} loading={busy} disabled={!choice || checking}>Simpan foto</Button>
    </>}>
    <div className="profile-photo">
      <figure className="profile-photo__preview">
        <Avatar name={name} src={choice?.url ?? currentSrc} size="fill" />
        <figcaption className="sr-only">{choice ? 'Pratinjau foto baru' : 'Foto profil saat ini'}</figcaption>
      </figure>
      <input ref={input} type="file" accept="image/jpeg,image/png" hidden
        onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void pick(file) }} />
      <Button variant="secondary" icon={ImagePlus} loading={checking} disabled={busy} autoFocus
        describedBy="profile-photo-hint" onClick={() => input.current?.click()}>Pilih foto</Button>
      <p id="profile-photo-hint" className="text-small text-secondary">JPG atau PNG, maksimal 2 MB</p>
      {error && <p role="alert" className="text-small text-error">{error}</p>}
      {SESSION_ONLY && <p className="profile-photo__info"><Info aria-hidden="true" size={18} />
        <span>Perubahan foto hanya berlaku di tab ini dan hilang saat halaman dimuat ulang.</span></p>}
    </div>
  </Overlay>
}
