import { useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import type { Field } from './field'
import { controlClass, fieldDescription } from './field'

export type InputProps = Field<string> & {
  type?: 'text' | 'search' | 'email' | 'password' | 'date'
  placeholder?: string; readOnly?: boolean; autoComplete?: string
}

export function Input({ id, label, value, onChange, onBlur, hint, error, disabled, required,
  loading, type = 'text', placeholder, readOnly, autoComplete }: InputProps) {
  const [visible, setVisible] = useState(false)
  const locked = disabled || loading
  return <div className="min-w-0 space-y-2">
    <label htmlFor={id} className="block text-small font-semibold">{label}{required && ' *'}</label>
    <div className="relative">
      <input id={id} value={value} onChange={event => onChange(event.target.value)} onBlur={onBlur}
        type={type === 'password' && visible ? 'text' : type} placeholder={placeholder}
        readOnly={readOnly} autoComplete={autoComplete} disabled={locked} required={required}
        aria-busy={loading || undefined} aria-invalid={!!error} aria-describedby={fieldDescription(id, hint, error)}
        className={`${controlClass} ${type === 'password' ? 'pr-14' : ''} ${error ? 'border-error' : ''}`} />
      {type === 'password' && <button type="button" disabled={locked} onClick={() => setVisible(!visible)}
        aria-label={visible ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'} aria-pressed={visible}
        className="absolute right-1 top-0 flex min-h-control min-w-control items-center justify-center rounded-button text-link disabled:cursor-not-allowed">
        {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
      </button>}
    </div>
    {hint && <p id={`${id}-hint`} className="text-small text-secondary">{hint}</p>}
    {error && <p id={`${id}-error`} className="text-small text-error">{error}</p>}
  </div>
}
