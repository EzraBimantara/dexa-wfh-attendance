import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { useLocation } from 'react-router-dom'
import { Input } from '../../components/ui/Input'
import type { LoginInput, Role } from '../../types'
import { useAuth } from './auth-context'
import { loginResolver } from './login-resolver'
import { loginFailure } from './session'
import deka from '../../assets/mascot/deka-peek.png'
import botanical from '../../assets/illustrations/login-botanical.svg'

type Attempt = { kind: 'form' } | { kind: 'demo'; role: Role }
// The control that started the running attempt; only it reads "Memeriksa…".
type Action = 'form' | 'retry' | Role
const PENDING = 'Memeriksa…'
const messages = {
  credentials: 'Email atau kata sandi salah. Periksa huruf besar dan kecil, lalu coba lagi. Jika masih gagal, hubungi Admin HRD.',
  network: 'Server absensi tidak dapat dihubungi. Periksa koneksi Anda, lalu pilih Coba lagi.',
  unavailable: 'Layanan masuk sedang tidak tersedia. Coba lagi beberapa menit lagi.',
} as const

// Login · mockup 06: one white card, no decorative icons, placeholders or arrow. While an attempt
// runs the fields turn readOnly and every action is aria-disabled (never disabled), so focus
// stays where it was; the handlers ignore clicks, Enter and demo shortcuts until it settles.
export function LoginPage() {
  const auth = useAuth()
  const location = useLocation()
  const signedOut = !!(location.state && typeof location.state === 'object' && 'signedOut' in location.state)
  const arrivedInApp = location.key !== 'default'
  const [failure, setFailure] = useState<keyof typeof messages | null>(null)
  const [action, setAction] = useState<Action | null>(null)
  const [notice, setNotice] = useState('')
  const lastAttempt = useRef<Attempt>({ kind: 'form' })
  // Synchronous guard: a second click in the same frame must not start a second attempt.
  const inFlight = useRef(false)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const retryRef = useRef<HTMLButtonElement>(null)
  const { control, handleSubmit, setFocus, formState } = useForm<LoginInput>({
    defaultValues: { email: '', password: '' }, resolver: loginResolver,
  })
  const busy = auth.busy || formState.isSubmitting || action !== null

  useEffect(() => { document.title = 'Masuk · Dexa WFH' }, [])
  // In-app arrivals (logout, guard redirect, ended session) move focus to the heading. The
  // notice is set after mount so the always-present live region announces it.
  useEffect(() => {
    if (arrivedInApp) headingRef.current?.focus()
    if (signedOut) setNotice('Anda sudah keluar.')
  }, [arrivedInApp, signedOut])
  useEffect(() => {
    if (failure === 'network') retryRef.current?.focus()
    else if (failure) setFocus('password', { shouldSelect: true })
  }, [failure, setFocus])

  async function attempt(next: Attempt, by: Action, run: () => Promise<unknown>) {
    if (inFlight.current) return
    inFlight.current = true
    lastAttempt.current = next
    setNotice('')
    // A retry keeps its alert (and the focused "Coba lagi") until the new answer arrives.
    if (by !== 'retry') setFailure(null)
    setAction(by)
    try { await run(); setFailure(null) } catch (reason) { setFailure(loginFailure(reason)) } finally {
      inFlight.current = false
      setAction(null)
    }
  }
  // Credentials stay in react-hook-form memory only: never in URL, storage or logs.
  const submitAs = (by: Action) => handleSubmit(input => attempt({ kind: 'form' }, by, () => auth.login(input)))
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy || inFlight.current) return
    void submitAs('form')(event)
  }
  // Quick login bypasses form validation entirely and never submits the form.
  const demo = (role: Role, by: Action = role) => {
    if (busy || inFlight.current) return
    void attempt({ kind: 'demo', role }, by, () => auth.demoLogin(role))
  }
  const retry = () => {
    if (busy || inFlight.current) return
    const last = lastAttempt.current
    if (last.kind === 'demo') demo(last.role, 'retry')
    else void submitAs('retry')()
  }
  const label = (by: Action, text: string) => (action === by ? PENDING : text)

  return <main id="main" className="login-page">
    <img src={botanical} className="login-botanical" alt="" aria-hidden="true" />
    <section aria-labelledby="login-heading" className="login-card max-w-login rounded-login bg-surface p-login shadow-login">
      <span className="deka-peek" aria-hidden="true"><img src={deka} alt="" width="480" height="264" draggable={false} /></span>
      <p className="wordmark flex items-center justify-center gap-2">
        <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width="28" height="28" />
        <span><b>Dexa</b> Group</span>
      </p>
      <h1 ref={headingRef} id="login-heading" tabIndex={-1} className="login-title">Masuk ke Absensi WFH</h1>
      <div role="status">{notice && <p className="login-notice">{notice}</p>}</div>
      <form noValidate onSubmit={onSubmit} aria-busy={busy || undefined} className="login-form">
        <div className="space-y-4">
          <Controller name="email" control={control} render={({ field, fieldState }) =>
            <Input id="login-email" label="Email kantor" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false}
              value={field.value} onChange={field.onChange} onBlur={field.onBlur} inputRef={field.ref}
              error={fieldState.error?.message} readOnly={busy} required requiredMark={false} />} />
          <Controller name="password" control={control} render={({ field, fieldState }) =>
            <Input id="login-password" label="Kata sandi" type="password" autoComplete="current-password"
              value={field.value} onChange={field.onChange} onBlur={field.onBlur} inputRef={field.ref}
              error={fieldState.error?.message} readOnly={busy} required requiredMark={false} />} />
        </div>
        <div role="alert" aria-atomic="true">
          {failure && <div className="login-issue">
            <p>{messages[failure]}</p>
            {failure === 'network' && <button ref={retryRef} type="button" className="login-retry" onClick={retry}
              aria-disabled={busy || undefined} aria-busy={action === 'retry' || undefined}>{label('retry', 'Coba lagi')}</button>}
          </div>}
        </div>
        <button type="submit" className="login-submit" aria-disabled={busy || undefined} aria-busy={action === 'form' || undefined}>
          {label('form', 'Masuk')}
        </button>
        <p className="login-help">Lupa kata sandi atau akun terkunci?<br />Hubungi Admin HRD.</p>
      </form>
      {/* DEV is statically false in production builds, so this markup is removed there. */}
      {import.meta.env.DEV && auth.demoAvailable && <section className="login-demo" aria-labelledby="login-demo-heading">
        <h2 id="login-demo-heading">Akun demo · mode mock</h2>
        <div className="login-roles">
          <button type="button" onClick={() => demo('EMPLOYEE')} aria-disabled={busy || undefined}
            aria-busy={action === 'EMPLOYEE' || undefined}>{label('EMPLOYEE', 'Akun Karyawan')}</button>
          <button type="button" onClick={() => demo('ADMIN_HRD')} aria-disabled={busy || undefined}
            aria-busy={action === 'ADMIN_HRD' || undefined}>{label('ADMIN_HRD', 'Akun HRD')}</button>
        </div>
      </section>}
      <span className="sr-only" role="status">{busy ? PENDING : ''}</span>
    </section>
  </main>
}
