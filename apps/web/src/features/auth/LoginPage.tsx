import { useEffect, useRef, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { useLocation } from 'react-router-dom'
import { ArrowRight, CircleAlert, LockKeyhole, Mail, ShieldCheck, UserRound } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Input } from '../../components/ui/Input'
import type { LoginInput, Role } from '../../types'
import { useAuth } from './auth-context'
import { loginResolver } from './login-resolver'
import { loginFailure } from './session'
import deka from '../../assets/mascot/deka-peek.png'
import botanical from '../../assets/illustrations/login-botanical.svg'

type Attempt = { kind: 'form' } | { kind: 'demo'; role: Role }
const messages = {
  credentials: 'Email atau kata sandi tidak sesuai, atau akun tidak tersedia.',
  network: 'Tidak dapat masuk karena gangguan koneksi. Silakan coba lagi.',
  unavailable: 'Layanan masuk belum tersedia. Silakan coba lagi nanti.',
} as const

export function LoginPage() {
  const auth = useAuth()
  const location = useLocation()
  const signedOut = !!(location.state && typeof location.state === 'object' && 'signedOut' in location.state)
  const arrivedInApp = location.key !== 'default'
  const [failure, setFailure] = useState<keyof typeof messages | null>(null)
  const [pending, setPending] = useState<Attempt | null>(null)
  const [notice, setNotice] = useState('')
  const lastAttempt = useRef<Attempt>({ kind: 'form' })
  const headingRef = useRef<HTMLHeadingElement>(null)
  const retryRef = useRef<HTMLButtonElement>(null)
  const { control, handleSubmit, setFocus, formState } = useForm<LoginInput>({
    defaultValues: { email: '', password: '' }, resolver: loginResolver,
  })
  const busy = auth.busy || formState.isSubmitting

  useEffect(() => { document.title = 'Masuk · Dexa WFH' }, [])
  // In-app arrivals (logout, guard redirect, ended session) move focus to the heading. The
  // notice is set after mount so the always-present live region announces it.
  useEffect(() => {
    if (arrivedInApp) headingRef.current?.focus()
    if (signedOut) setNotice('Anda telah keluar dari akun.')
  }, [arrivedInApp, signedOut])
  useEffect(() => {
    if (failure === 'network') retryRef.current?.focus()
    else if (failure) setFocus('password')
  }, [failure, setFocus])

  async function attempt(next: Attempt, action: () => Promise<unknown>) {
    lastAttempt.current = next
    setFailure(null)
    setPending(next)
    try { await action() } catch (reason) { setFailure(loginFailure(reason)) } finally { setPending(null) }
  }
  // Credentials stay in react-hook-form memory only: never in URL, storage or logs.
  const submit = handleSubmit(input => attempt({ kind: 'form' }, () => auth.login(input)))
  // Quick login bypasses form validation entirely and never submits the form.
  const demo = (role: Role) => { void attempt({ kind: 'demo', role }, () => auth.demoLogin(role)) }
  const retry = () => {
    const last = lastAttempt.current
    if (last.kind === 'demo') demo(last.role)
    else void submit()
  }
  const loadingDemo = (role: Role) => busy && pending?.kind === 'demo' && pending.role === role

  return <main id="main" className="login-page">
    <img src={botanical} className="login-botanical" alt="" aria-hidden="true" />
    <section aria-labelledby="login-heading" className="login-card max-w-login rounded-login bg-surface p-login shadow-login">
      <span className="deka-peek" aria-hidden="true"><img src={deka} alt="" width="480" height="264" draggable={false} /></span>
      <p className="wordmark flex items-center justify-center gap-2">
        <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width="28" height="28" />
        <span><b>Dexa</b> Group</span>
      </p>
      <h1 ref={headingRef} id="login-heading" tabIndex={-1} className="mt-5 text-title tracking-tight">Selamat datang</h1>
      <p className="mt-2 text-small text-secondary sm:text-body">Masuk ke portal absensi WFH Dexa Group.</p>
      <div role="status">{notice && <p className="mt-3 text-small font-semibold text-hadir-fg">{notice}</p>}</div>
      <form noValidate onSubmit={event => { void submit(event) }} aria-busy={busy || undefined} className="mt-6 text-left">
        <div className="space-y-4">
          <Controller name="email" control={control} render={({ field, fieldState }) =>
            <Input id="login-email" label="Email kantor" type="email" icon={Mail} autoComplete="username" autoCapitalize="none" spellCheck={false}
              placeholder="nama@dexa.example" value={field.value} onChange={field.onChange} onBlur={field.onBlur} inputRef={field.ref}
              error={fieldState.error?.message} disabled={busy} required />} />
          <Controller name="password" control={control} render={({ field, fieldState }) =>
            <Input id="login-password" label="Kata sandi" type="password" icon={LockKeyhole} autoComplete="current-password"
              placeholder="Masukkan kata sandi" value={field.value} onChange={field.onChange} onBlur={field.onBlur} inputRef={field.ref}
              error={fieldState.error?.message} disabled={busy} required />} />
        </div>
        <div role="alert" aria-atomic="true">
          {failure && <div className="mt-3 flex items-start gap-2 rounded-input border border-danger-border bg-danger-bg p-3 text-small text-error">
            <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
            <div className="min-w-0">
              <p>{messages[failure]}</p>
              {failure === 'network' && <button ref={retryRef} type="button" disabled={busy} onClick={retry}
                className="mt-1 min-h-control font-semibold text-link underline-offset-2 hover:underline disabled:cursor-not-allowed">Coba lagi</button>}
            </div>
          </div>}
        </div>
        <div className="mt-5">
          <Button type="submit" icon={ArrowRight} iconPosition="end" size="lg" fullWidth
            loading={busy && pending?.kind !== 'demo'} disabled={busy && pending?.kind === 'demo'}>Masuk</Button>
        </div>
      </form>
      {/* DEV is statically false in production builds, so this markup is removed there. */}
      {import.meta.env.DEV && auth.demoAvailable && <div className="mt-6">
        <p className="login-separator text-small font-semibold text-secondary">Masuk langsung dengan akun demo</p>
        <div className="login-demo mt-3 grid grid-cols-2 gap-2 sm:gap-3">
          <Button variant="secondary" icon={UserRound} loading={loadingDemo('EMPLOYEE')}
            disabled={busy && !loadingDemo('EMPLOYEE')} onClick={() => demo('EMPLOYEE')}>Akun Karyawan</Button>
          <Button variant="secondary" icon={ShieldCheck} loading={loadingDemo('ADMIN_HRD')}
            disabled={busy && !loadingDemo('ADMIN_HRD')} onClick={() => demo('ADMIN_HRD')}>Akun HRD</Button>
        </div>
        <p className="mt-3 text-caption text-secondary sm:text-small">Pilih peran untuk langsung masuk ke dashboard.</p>
      </div>}
    </section>
  </main>
}
