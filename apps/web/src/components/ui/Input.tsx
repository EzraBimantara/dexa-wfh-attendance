import { useState } from 'react'
import type { Ref } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Eye, EyeOff } from 'lucide-react'
import type { Field } from './field'
import { controlClass, fieldDescription } from './field'

export type InputProps = Field<string> & {
  type?: 'text' | 'search' | 'email' | 'password' | 'date'
  placeholder?: string; readOnly?: boolean; autoComplete?: string; inputRef?: Ref<HTMLInputElement>
  // Decorative leading line icon; the label stays the accessible name.
  icon?: LucideIcon; spellCheck?: boolean; autoCapitalize?: 'off' | 'none' | 'sentences'
  // S4: initial focus inside an Overlay (rendered as data-autofocus) and a length limit.
  autoFocus?: boolean; maxLength?: number
  // S4.1: the visual asterisk is hidden from assistive tech (required already says it); login hides it.
  requiredMark?: boolean
}

export function Input({ id, label, value, onChange, onBlur, hint, error, disabled, required,
  loading, type = 'text', placeholder, readOnly, autoComplete, inputRef, icon: Icon, spellCheck, autoCapitalize, autoFocus, maxLength,
  requiredMark = true }: InputProps) {
  const [visible, setVisible] = useState(false)
  const locked = disabled || loading
  return <div className="min-w-0 space-y-2">
    <label htmlFor={id} className="block text-small font-semibold">{label}{required && requiredMark && <span aria-hidden="true" className="text-brand"> *</span>}</label>
    <div className="relative">
      {Icon && <Icon size={20} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />}
      <input ref={inputRef} id={id} value={value} onChange={event => onChange(event.target.value)} onBlur={onBlur}
        type={type === 'password' && visible ? 'text' : type} placeholder={placeholder} maxLength={maxLength}
        data-autofocus={autoFocus || undefined}
        readOnly={readOnly} autoComplete={autoComplete} disabled={locked} required={required}
        // A revealed password must never be spellchecked, autocorrected or capitalized.
        spellCheck={type === 'password' ? false : spellCheck} autoCapitalize={type === 'password' ? 'none' : autoCapitalize}
        autoCorrect={type === 'password' ? 'off' : undefined}
        aria-busy={loading || undefined} aria-invalid={!!error} aria-describedby={fieldDescription(id, hint, error)}
        className={`${controlClass} ${Icon ? 'pl-11' : ''} ${type === 'password' ? 'pr-14' : ''} ${error ? 'border-error' : ''}`} />
      {type === 'password' && <button type="button" disabled={locked} onClick={() => setVisible(!visible)}
        aria-label={visible ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'} aria-pressed={visible} aria-controls={id}
        className="absolute right-1 top-1/2 flex min-h-control min-w-control -translate-y-1/2 items-center justify-center rounded-button text-link enabled:hover:bg-surface-hover enabled:hover:text-primary disabled:cursor-not-allowed">
        {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
      </button>}
    </div>
    {hint && <p id={`${id}-hint`} className="text-small text-secondary">{hint}</p>}
    {error && <p id={`${id}-error`} className="text-small text-error">{error}</p>}
  </div>
}
