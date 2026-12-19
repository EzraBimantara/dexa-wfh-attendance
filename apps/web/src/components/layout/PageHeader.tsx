import type { ReactNode } from 'react'

// One h1 per page. AppShell moves focus here after client-side navigation.
export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return <div className="mb-heading flex flex-wrap items-start justify-between gap-4">
    <div className="min-w-0">
      <h1 id="page-heading" tabIndex={-1} className="text-title tracking-tight">{title}</h1>
      {subtitle && <p className="mt-2 text-secondary">{subtitle}</p>}
    </div>
    {actions && <div className="flex flex-wrap gap-3">{actions}</div>}
  </div>
}
