import { useCallback, useState } from 'react'
import { Check, LockKeyhole, Pencil } from 'lucide-react'
import { ApiError } from '../../../api/errors'
import type { EmployeeFields } from '../../../api/employee-schema'
import { Button } from '../../../components/ui/Button'
import { Overlay } from '../../../components/ui/Overlay'
import type { Employee, UpdateEmployeeInput } from '../../../types'
import { queryIssue } from '../../attendance/query-issue'
import { useDivisions } from '../../monitoring/queries'
import { useEmployeeActions, useEmployeeDetail, useNextNik } from '../queries'
import { EmployeeDetail } from './EmployeeDetail'
import { EMPLOYEE_FORM_ID, EmployeeForm } from './EmployeeForm'
import '../employees.css'

export type PanelRequest =
  | { mode: 'create' }
  | { mode: 'detail'; id: string; employee?: Employee }
  | { mode: 'edit'; id: string; employee?: Employee; fromDetail?: boolean }

// Only the fields that changed are sent (PATCH); an unchanged form sends nothing.
function changes(employee: Employee, values: EmployeeFields): UpdateEmployeeInput {
  const input: UpdateEmployeeInput = {}
  if (values.name !== employee.name) input.name = values.name
  if (values.nik !== employee.nik) input.nik = values.nik
  if (values.email !== employee.email) input.email = values.email
  if (values.divisionId !== employee.division.id) input.divisionId = values.divisionId
  if (values.active !== employee.active) input.active = values.active
  return input
}

// The one 04D employee panel (Master Karyawan and Monitoring): Detail (lg, full height) and
// Tambah/Ubah (md, fits the form) swap inside the same dialog, so Detail → Ubah never stacks
// a second dialog. Batal from an Ubah opened in Detail returns to Detail. A save closes the
// panel and the host shows the notice; Escape, X and the backdrop wait while saving.
export function EmployeePanel({ request, onClose, onNotice, onCreated }: {
  request: PanelRequest; onClose: () => void; onNotice: (text: string) => void; onCreated?: (employee: Employee) => void
}) {
  const [view, setView] = useState<PanelRequest>(request)
  const id = view.mode === 'create' ? null : view.id
  const detail = useEmployeeDetail(id, view.mode === 'create' ? undefined : view.employee)
  const divisions = useDivisions()
  const nextNik = useNextNik(view.mode === 'create')
  const actions = useEmployeeActions()
  const [checkingPhoto, setCheckingPhoto] = useState(false)
  const onCheckingPhoto = useCallback((checking: boolean) => setCheckingPhoto(checking), [])

  const employee = detail.data
  const missing = detail.error instanceof ApiError && detail.error.status === 404
  const deleted = !!employee?.deletedAt

  async function save(values: EmployeeFields, photo: File | null) {
    if (view.mode === 'create') {
      const outcome = await actions.create({ ...values, ...(photo ? { profilePhoto: photo } : {}) })
      if (outcome?.ok) {
        onNotice(`${outcome.data.name} berhasil ditambahkan.`)
        onCreated?.(outcome.data)
        onClose()
      }
      return outcome
    }
    if (!employee) return null
    const input: UpdateEmployeeInput = { ...changes(employee, values), ...(photo ? { profilePhoto: photo } : {}) }
    if (Object.keys(input).length === 0) {
      cancel()
      return null
    }
    const outcome = await actions.update(employee.id, input)
    if (outcome?.ok) {
      onNotice(`${outcome.data.name} berhasil diperbarui.`)
      onClose()
    }
    return outcome
  }
  function cancel() {
    if (view.mode === 'edit' && view.fromDetail) setView({ mode: 'detail', id: view.id })
    else onClose()
  }

  const title = view.mode === 'detail' ? 'Detail Karyawan' : view.mode === 'edit' ? 'Ubah Karyawan' : 'Tambah Karyawan'
  const formReady = view.mode === 'create' || (!!employee && !deleted)
  const footer = view.mode === 'detail'
    ? <>
      <span className="employee-panel-hint"><LockKeyhole aria-hidden="true" />{deleted ? 'Karyawan sudah dihapus · absensi hanya dapat dilihat' : 'Absensi hanya dapat dilihat'}</span>
      <Button variant="secondary" onClick={onClose} autoFocus>Tutup</Button>
      {!deleted && <Button icon={Pencil} disabled={!employee || missing}
        onClick={() => setView({ mode: 'edit', id: view.id, fromDetail: true })}>Ubah Data</Button>}
    </>
    : <>
      <Button variant="secondary" onClick={cancel} disabled={actions.busy}>Batal</Button>
      <Button type="submit" form={EMPLOYEE_FORM_ID} icon={Check} loading={actions.busy} disabled={!formReady || checkingPhoto || !divisions.data}>
        {view.mode === 'edit' ? 'Simpan Perubahan' : 'Simpan Karyawan'}
      </Button>
    </>

  return <Overlay open title={title} onClose={onClose} busy={actions.busy} variant="panel" layout="sectioned"
    size={view.mode === 'detail' ? 'lg' : 'md'} view={view.mode} dismissOnBackdrop={view.mode === 'detail'} footer={footer}>
    {view.mode === 'detail'
      ? <EmployeeDetail employee={employee} loading={detail.isPending} missing={missing}
        error={queryIssue(detail.error)} onRetry={() => { void detail.refetch() }} />
      : view.mode === 'create'
        ? <EmployeeForm divisions={divisions.data} nikSuggestion={nextNik.data} onSave={save} onCheckingPhoto={onCheckingPhoto} />
        : employee && !deleted
          ? <EmployeeForm key={employee.id} employee={employee} divisions={divisions.data} onSave={save} onCheckingPhoto={onCheckingPhoto} />
          : <EmployeeDetail employee={undefined} loading={detail.isPending} missing={missing || deleted}
            error={queryIssue(detail.error)} onRetry={() => { void detail.refetch() }} />}
  </Overlay>
}
