import type { LucideIcon } from 'lucide-react'
import type { Division } from '../../types'
import { divisionIcons } from './division-icons'

export type BadgeIntent = 'hadir' | 'terlambat' | 'belum' | 'tanpa-catatan' | 'aktif' | 'nonaktif' | 'neutral' | 'division' | 'izin' | 'cuti' | 'alpha'
export type BadgeProps = { label: string; intent: BadgeIntent; icon?: LucideIcon; division?: Division['code']; dot?: boolean }

// 06: every badge is outlined — thin #D7E0E9 line, transparent fill, ink text — and only the
// symbol (icon or dot) carries the status colour, so the label alone still reads without colour.
const symbols: Record<BadgeIntent, string> = {
  hadir: 'text-slate-700', terlambat: 'text-brand', belum: 'text-muted', 'tanpa-catatan': 'text-muted',
  aktif: 'text-slate-700', nonaktif: 'text-muted', neutral: 'text-muted', division: 'text-secondary',
  izin: 'text-slate-700', cuti: 'text-slate-700', alpha: 'text-brand-dark',
}

export function Badge({ label, intent, icon, division, dot }: BadgeProps) {
  const Icon = icon ?? (intent === 'division' ? divisionIcons[division ?? 'OTHER'] : undefined)
  return <span data-intent={intent}
    className="inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-badge border border-badge-line bg-transparent px-2.5 py-[3px] text-small font-semibold text-primary">
    {Icon ? <Icon size={14} strokeWidth={2} aria-hidden="true" className={`shrink-0 ${symbols[intent]}`} />
      : dot ? <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full bg-current ${symbols[intent]}`} /> : null}
    <span className="min-w-0 truncate">{label}</span>
  </span>
}
