import type { Ref } from 'react'
import { ChevronDown, type LucideIcon } from 'lucide-react'
import type { Field } from './field'
import { controlClass, fieldDescription } from './field'

export type SelectProps<T extends string> = Field<T | ''> & {
  options: readonly { value: T; label: string; disabled?: boolean }[]; placeholder?: string
  // S4: decorative leading line icon (as in Input) with a drawn chevron in place of the native arrow,
  // and a ref to focus the first invalid field.
  icon?: LucideIcon; selectRef?: Ref<HTMLSelectElement>
}

export function Select<T extends string>({ id, label, value, onChange, onBlur, hint, error,
  disabled, loading, required, options, placeholder = 'Pilih opsi', icon: Icon, selectRef }: SelectProps<T>) {
  const select = <select ref={selectRef} id={id} value={value} onBlur={onBlur} onChange={event => {
    const next = options.find(option => option.value === event.target.value)
    onChange(next?.value ?? '')
  }} disabled={disabled || loading || options.length === 0} required={required}
  aria-busy={loading || undefined} aria-invalid={!!error} aria-describedby={fieldDescription(id, hint, error)}
  className={`${controlClass} ${Icon ? 'appearance-none pl-11 pr-9' : ''} ${error ? 'border-error' : ''}`}>
    <option value="">{options.length === 0 ? 'Tidak ada pilihan' : placeholder}</option>
    {options.map(option => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}
  </select>
  return <div className="min-w-0 space-y-2">
    <label htmlFor={id} className="block text-small font-semibold">{label}{required && ' *'}</label>
    {Icon
      ? <div className="relative">
        <Icon size={20} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
        {select}
        <ChevronDown size={16} aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted" />
      </div>
      : select}
    {hint && <p id={`${id}-hint`} className="text-small text-secondary">{hint}</p>}
    {error && <p id={`${id}-error`} className="text-small text-error">{error}</p>}
  </div>
}
