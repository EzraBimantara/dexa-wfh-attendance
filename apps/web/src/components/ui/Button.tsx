import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { LoaderCircle } from 'lucide-react'

export type ButtonProps = {
  children: ReactNode; variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'link'
  size?: 'sm' | 'md' | 'lg'; type?: 'button' | 'submit' | 'reset'; icon?: LucideIcon
  ariaLabel?: string; disabled?: boolean; loading?: boolean; onClick?: () => void; fullWidth?: boolean
  iconPosition?: 'start' | 'end'
  // S2: initial focus inside an Overlay (rendered as data-autofocus) and a linked description,
  // e.g. the visible reason why a confirm button is disabled.
  autoFocus?: boolean; describedBy?: string
  // S4: a submit button outside its form (Overlay footer) names the form by id.
  form?: string
}

const variants = {
  primary: 'bg-brand text-on-brand enabled:hover:bg-brand-hover enabled:active:bg-brand-pressed',
  secondary: 'border border-border bg-surface text-primary enabled:hover:bg-surface-hover',
  ghost: 'text-link enabled:hover:bg-surface-hover',
  danger: 'bg-danger text-on-brand enabled:hover:bg-danger-hover enabled:active:bg-danger-pressed',
  link: 'text-link enabled:hover:underline',
}
const sizes = { sm: 'px-3 text-small', md: 'px-4 text-small', lg: 'px-6 text-body' }

export function Button({ children, variant = 'primary', size = 'md', type = 'button',
  icon: Icon, ariaLabel, disabled, loading, onClick, fullWidth, iconPosition = 'start', autoFocus, describedBy, form }: ButtonProps) {
  const icon = Icon && <Icon aria-hidden="true" size={18} />
  return <button type={type} form={form} aria-label={ariaLabel} aria-busy={loading || undefined} aria-describedby={describedBy}
    data-autofocus={autoFocus || undefined} disabled={disabled || loading} onClick={onClick}
    className={`relative inline-flex min-h-control items-center justify-center gap-2 rounded-button py-2 font-semibold disabled:cursor-not-allowed ${disabled ? 'bg-disabled text-secondary' : variants[variant]} ${sizes[size]} ${fullWidth ? 'w-full' : ''}`}>
    {loading && <LoaderCircle aria-hidden="true" size={18} className="absolute" />}
    <span className={`inline-flex items-center gap-2 ${loading ? 'opacity-0' : ''}`}>
      {iconPosition === 'start' && icon}{children}{iconPosition === 'end' && icon}
    </span>
  </button>
}
