import type { Field } from './field'
import { controlClass, fieldDescription } from './field'

export type SelectProps<T extends string> = Field<T | ''> & {
  options: readonly { value: T; label: string; disabled?: boolean }[]; placeholder?: string
}

export function Select<T extends string>({ id, label, value, onChange, onBlur, hint, error,
  disabled, loading, required, options, placeholder = 'Pilih opsi' }: SelectProps<T>) {
  return <div className="min-w-0 space-y-2">
    <label htmlFor={id} className="block text-small font-semibold">{label}{required && ' *'}</label>
    <select id={id} value={value} onBlur={onBlur} onChange={event => {
      const next = options.find(option => option.value === event.target.value)
      onChange(next?.value ?? '')
    }} disabled={disabled || loading || options.length === 0} required={required}
    aria-busy={loading || undefined} aria-invalid={!!error} aria-describedby={fieldDescription(id, hint, error)}
    className={`${controlClass} ${error ? 'border-error' : ''}`}>
      <option value="">{options.length === 0 ? 'Tidak ada pilihan' : placeholder}</option>
      {options.map(option => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}
    </select>
    {hint && <p id={`${id}-hint`} className="text-small text-secondary">{hint}</p>}
    {error && <p id={`${id}-error`} className="text-small text-error">{error}</p>}
  </div>
}
