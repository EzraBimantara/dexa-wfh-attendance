import type { LucideIcon } from 'lucide-react'
import { CircleAlert, Inbox, SearchX } from 'lucide-react'
import { Button } from './Button'

export type EmptyStateProps = {
  title: string; description?: string; variant: 'empty' | 'filtered' | 'error'
  action?: { label: string; onClick: () => void }; icon?: LucideIcon
}
const icons = { empty: Inbox, filtered: SearchX, error: CircleAlert }

export function EmptyState({ title, description, variant, action, icon }: EmptyStateProps) {
  const Icon = icon ?? icons[variant]
  return <section className="flex flex-col items-center rounded-card bg-surface p-card text-center shadow-card" aria-label={title}>
    <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-surface-hover text-secondary"><Icon size={24} aria-hidden="true" /></span>
    <h2 className="text-card">{title}</h2>
    {description && <p className="mt-2 max-w-md text-secondary">{description}</p>}
    {action && <div className="mt-5"><Button variant="secondary" onClick={action.onClick}>{action.label}</Button></div>}
  </section>
}
