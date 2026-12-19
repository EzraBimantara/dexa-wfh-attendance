import type { LucideIcon } from 'lucide-react'
import type { Division } from '../../types'

export type BadgeIntent = 'hadir' | 'terlambat' | 'belum' | 'tanpa-catatan' | 'aktif' | 'nonaktif' | 'neutral' | 'division' | 'izin' | 'cuti' | 'alpha'
export type BadgeProps = { label: string; intent: BadgeIntent; icon?: LucideIcon; division?: Division['code']; dot?: boolean }
const intents: Record<Exclude<BadgeIntent, 'division'>, string> = {
  hadir: 'bg-hadir text-hadir-fg', terlambat: 'bg-terlambat text-terlambat-fg',
  belum: 'bg-belum text-belum-fg', 'tanpa-catatan': 'bg-tanpa-catatan text-tanpa-catatan-fg',
  aktif: 'bg-aktif text-aktif-fg', nonaktif: 'bg-nonaktif text-nonaktif-fg',
  neutral: 'bg-surface-hover text-secondary', izin: 'bg-izin text-izin-fg',
  cuti: 'bg-cuti text-cuti-fg', alpha: 'bg-alpha text-alpha-fg',
}
const divisions: Record<Division['code'], string> = {
  IT: 'bg-div-it text-div-it-fg', HR: 'bg-div-hr text-div-hr-fg',
  FINANCE: 'bg-div-finance text-div-finance-fg', OPERATIONS: 'bg-div-operations text-div-operations-fg',
  QA: 'bg-div-qa text-div-qa-fg', RND: 'bg-div-rnd text-div-rnd-fg', OTHER: 'bg-div-other text-div-other-fg',
}

export function Badge({ label, intent, icon: Icon, division, dot }: BadgeProps) {
  return <span className={`inline-flex items-center gap-2 rounded-pill px-3 py-1 text-small font-semibold ${intent === 'division' ? divisions[division ?? 'OTHER'] : intents[intent]}`}>
    {Icon ? <Icon size={14} aria-hidden="true" /> : dot ? <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" /> : null}
    {label}
  </span>
}
