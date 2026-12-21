import { useEffect, useRef, useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import type { FieldErrors, Resolver } from 'react-hook-form'
import { Building2, Camera, IdCard, Info, LoaderCircle, Mail, UserRound } from 'lucide-react'
import { ApiError } from '../../../api/errors'
import { EMPLOYEE_LIMITS, employeeFieldsSchema, employeeMessages } from '../../../api/employee-schema'
import type { EmployeeFields } from '../../../api/employee-schema'
import { Input } from '../../../components/ui/Input'
import { Select } from '../../../components/ui/Select'
import { inspectEvidence, PROFILE_PHOTO_MAX_BYTES, profilePhotoMessages } from '../../../lib/files/evidence'
import type { Division, Employee } from '../../../types'
import { queryIssue } from '../../attendance/query-issue'
import type { ActionOutcome } from '../queries'
import { EmployeeFace } from './EmployeeDetail'

export const EMPLOYEE_FORM_ID = 'employee-form'
// In the mock the profile photo lives in memory for this tab only; HTTP decides its own storage.
const SESSION_ONLY = import.meta.env.VITE_API_MODE === 'mock'
const FIELDS = ['name', 'nik', 'email', 'divisionId'] as const
type FieldName = (typeof FIELDS)[number]

const resolver: Resolver<EmployeeFields> = values => {
  const result = employeeFieldsSchema.safeParse(values)
  if (result.success) return { values: result.data, errors: {} }
  const errors: FieldErrors<EmployeeFields> = {}
  for (const issue of result.error.issues) {
    const key = FIELDS.find(field => field === issue.path[0])
    if (key && !errors[key]) errors[key] = { type: 'validate', message: issue.message }
  }
  return { values: {}, errors }
}

export interface EmployeeFormProps {
  employee?: Employee; divisions: readonly Division[] | undefined; nikSuggestion?: string | null
  onSave: (values: EmployeeFields, photo: File | null) => Promise<ActionOutcome<Employee> | null>
  onCheckingPhoto: (checking: boolean) => void
}

// Tambah/Ubah Karyawan (04D editEmployee): live profile preview with the photo picker, "Data
// karyawan" in two columns and "Akses akun". The preview follows the typing without touching
// the store. The photo is checked by content (JPG/PNG, ≤ 2 MB) and must decode; Batalkan foto
// restores the previous preview and every unused object URL is revoked. Server errors land next
// to their field (focus on the first); other failures keep the values and show one alert.
export function EmployeeForm({ employee, divisions, nikSuggestion, onSave, onCheckingPhoto }: EmployeeFormProps) {
  const editing = !!employee
  const { control, handleSubmit, setError, resetField, getFieldState } = useForm<EmployeeFields>({
    resolver,
    defaultValues: employee
      ? { name: employee.name, nik: employee.nik, email: employee.email, divisionId: employee.division.id, active: employee.active }
      : { name: '', nik: '', email: '', divisionId: '', active: true },
  })
  const [name, nik, divisionId] = useWatch({ control, name: ['name', 'nik', 'divisionId'] })
  const [formError, setFormError] = useState<string | null>(null)

  // The suggested NIK fills an untouched, empty field once; it stays editable.
  useEffect(() => {
    if (editing || !nikSuggestion || getFieldState('nik').isDirty) return
    resetField('nik', { defaultValue: nikSuggestion })
  }, [editing, nikSuggestion, getFieldState, resetField])

  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null)
  const [photoError, setPhotoError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const preview = useRef<string | null>(null)
  const request = useRef(0)
  useEffect(() => () => {
    request.current++
    if (preview.current) URL.revokeObjectURL(preview.current)
    preview.current = null
  }, [])
  useEffect(() => { onCheckingPhoto(checking) }, [checking, onCheckingPhoto])

  const choose = (next: { file: File; url: string } | null) => {
    if (preview.current) URL.revokeObjectURL(preview.current)
    preview.current = next?.url ?? null
    setPhoto(next)
  }
  async function pick(file: File | undefined) {
    if (!file) return
    const ticket = ++request.current
    setChecking(true)
    setPhotoError(null)
    const result = await inspectEvidence(file, PROFILE_PHOTO_MAX_BYTES)
    let url: string | null = null
    if (result.ok) {
      url = URL.createObjectURL(file)
      const image = new Image()
      image.src = url
      try { await image.decode() } catch { URL.revokeObjectURL(url); url = null }
    }
    if (ticket !== request.current) {
      if (url) URL.revokeObjectURL(url)
      return
    }
    setChecking(false)
    if (!url) setPhotoError(profilePhotoMessages[result.ok ? 'UNREADABLE' : result.issue])
    else choose({ file, url })
  }
  const revert = () => {
    request.current++
    setChecking(false)
    setPhotoError(null)
    choose(null)
  }

  const submit = handleSubmit(async values => {
    if (checking) return
    setFormError(null)
    const outcome = await onSave(values, photo?.file ?? null)
    if (!outcome || outcome.ok) return
    const error = outcome.error
    const fields = error instanceof ApiError ? error.fields : undefined
    let first = true
    for (const key of FIELDS) {
      const message = fields?.[key]?.[0]
      if (!message) continue
      const text = error instanceof ApiError && error.code === 'EMPLOYEE_CONFLICT'
        ? key === 'nik' ? employeeMessages.nikTaken : key === 'email' ? employeeMessages.emailTaken : message
        : message
      setError(key as FieldName, { type: 'server', message: text }, { shouldFocus: first })
      first = false
    }
    const photoIssue = fields?.profilePhoto?.[0] ?? (error instanceof ApiError && error.code === 'INVALID_PHOTO' ? error.message : undefined)
    if (photoIssue) setPhotoError(photoIssue)
    if (first && !photoIssue) setFormError(queryIssue(error)?.message ?? 'Data karyawan belum tersimpan.')
  })

  const division = divisions?.find(item => item.id === divisionId)
  const draftName = name.trim().replace(/\s+/g, ' ')
  const options = (divisions ?? []).map(item => ({ value: item.id, label: item.name }))
  const hasPhoto = !!photo || !!employee?.avatarUrl

  return <form id={EMPLOYEE_FORM_ID} noValidate autoComplete="off" onSubmit={event => { void submit(event) }} className="employee-form">
    {formError && <p role="alert" className="employee-inline-alert">{formError}</p>}
    <section className="employee-draft" aria-label="Pratinjau profil">
      <EmployeeFace name={draftName || (editing ? employee.name : '')} src={photo?.url ?? employee?.avatarUrl ?? null} />
      <div className="employee-draft__copy">
        <p className="employee-id">{nik.trim().toUpperCase() || 'NIK'}</p>
        <h3 className="employee-name">{draftName || 'Nama karyawan'}</h3>
        <p className="employee-mail">{division?.name ?? 'Divisi belum dipilih'}</p>
      </div>
      <div className="employee-upload">
        <input ref={fileInput} type="file" accept="image/jpeg,image/png" hidden
          onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void pick(file) }} />
        <button type="button" className="employee-control employee-control--button" disabled={checking}
          aria-describedby="employee-photo-hint" aria-busy={checking || undefined} onClick={() => fileInput.current?.click()}>
          {checking ? <LoaderCircle aria-hidden="true" /> : <Camera aria-hidden="true" />}{hasPhoto ? 'Ganti Foto' : 'Pilih Foto'}
        </button>
        <small id="employee-photo-hint">JPG atau PNG, maks. 2 MB</small>
        {photo && <button type="button" className="employee-revert" onClick={revert}>Batalkan foto</button>}
      </div>
    </section>
    {photoError && <p role="alert" className="employee-photo-error">{photoError}</p>}

    <section className="employee-fields" aria-labelledby="employee-fields-title">
      <div className="employee-section-line">
        <h3 id="employee-fields-title">Data karyawan</h3>
        <span><b aria-hidden="true">*</b> Wajib diisi</span>
      </div>
      <div className="employee-field-grid">
        <Controller control={control} name="name" render={({ field, fieldState }) =>
          <Input id="employee-name" label="Nama lengkap" required icon={UserRound} placeholder="Contoh: Dian Pratiwi"
            maxLength={EMPLOYEE_LIMITS.name} autoComplete="off" autoFocus value={field.value} onChange={field.onChange}
            onBlur={field.onBlur} inputRef={field.ref} error={fieldState.error?.message} />} />
        <Controller control={control} name="nik" render={({ field, fieldState }) =>
          <Input id="employee-nik" label="Nomor induk karyawan (NIK)" required icon={IdCard} placeholder="Contoh: EMP-129"
            maxLength={EMPLOYEE_LIMITS.nik} autoComplete="off" spellCheck={false} autoCapitalize="none" value={field.value}
            onChange={field.onChange} onBlur={field.onBlur} inputRef={field.ref} error={fieldState.error?.message} />} />
        <Controller control={control} name="email" render={({ field, fieldState }) =>
          <Input id="employee-email" type="email" label="Email kantor" required icon={Mail} placeholder="nama@perusahaan.co.id"
            maxLength={EMPLOYEE_LIMITS.email} autoComplete="off" spellCheck={false} autoCapitalize="none" value={field.value}
            onChange={field.onChange} onBlur={field.onBlur} inputRef={field.ref} error={fieldState.error?.message} />} />
        <Controller control={control} name="divisionId" render={({ field, fieldState }) =>
          <Select id="employee-division" label="Divisi" required icon={Building2} placeholder="Pilih divisi" options={options}
            loading={!divisions} value={field.value} onChange={field.onChange} onBlur={field.onBlur} selectRef={field.ref}
            error={fieldState.error?.message} />} />
      </div>
    </section>

    <section className="employee-account" aria-labelledby="employee-account-title">
      <h3 id="employee-account-title">Akses akun</h3>
      <Controller control={control} name="active" render={({ field }) =>
        <label className="employee-switch">
          <span>
            <strong>{field.value ? 'Akun aktif' : 'Akun nonaktif'}</strong>
            <small id="employee-active-hint">{field.value
              ? 'Karyawan dapat masuk dan mencatat absensi.'
              : 'Karyawan tidak dapat masuk. Riwayat absensi tetap tersedia.'}</small>
          </span>
          <input ref={field.ref} type="checkbox" role="switch" aria-label="Akun aktif" aria-describedby="employee-active-hint"
            checked={field.value} onChange={event => field.onChange(event.target.checked)} onBlur={field.onBlur} />
        </label>} />
    </section>
    <p className="employee-note">
      <Info aria-hidden="true" />
      <span>Karyawan masuk dengan email kantor ini; kata sandi tidak diatur di formulir ini.
        {SESSION_ONLY && ' Foto profil hanya tersimpan di tab ini dan hilang saat halaman dimuat ulang.'}</span>
    </p>
  </form>
}
