import type { Ref } from 'react'
import type { LucideIcon } from 'lucide-react'
import type { Field } from './field'
import { fieldDescription } from './field'
import { Dropdown } from './Dropdown'

export type SelectProps<T extends string> = Field<T | ''> & {
  options: readonly { value: T; label: string; disabled?: boolean }[]; placeholder?: string
  // Leading line icon and a ref to focus the first invalid field (react-hook-form field.ref).
  icon?: LucideIcon; selectRef?: Ref<HTMLButtonElement>
}

// Form field around the custom Dropdown (S4.1): visible label, hint, error and the same value,
// validation and react-hook-form contract as the former native <select>.
export function Select<T extends string>({ id, label, value, onChange, onBlur, hint, error,
  disabled, loading, required, options, placeholder = 'Pilih opsi', icon, selectRef }: SelectProps<T>) {
  const labelId = `${id}-label`
  return <div className="min-w-0 space-y-2">
    <label id={labelId} htmlFor={id} className="block text-small font-semibold">
      {label}{required && <span aria-hidden="true" className="text-brand"> *</span>}
    </label>
    <Dropdown<T> id={id} labelledBy={labelId} value={value as T} options={options} onChange={onChange} onBlur={onBlur}
      icon={icon} look="field" required={required} disabled={disabled || loading} busy={loading} invalid={!!error}
      placeholder={options.length === 0 ? 'Tidak ada pilihan' : placeholder}
      describedBy={fieldDescription(id, hint, error)} buttonRef={selectRef} />
    {hint && <p id={`${id}-hint`} className="text-small text-secondary">{hint}</p>}
    {error && <p id={`${id}-error`} className="text-small text-error">{error}</p>}
  </div>
}
