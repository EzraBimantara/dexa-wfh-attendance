import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from './Button'
import { Skeleton } from './Skeleton'

export type StatCardProps = {
  label: string; value: string | number | null; unit?: string; note?: string; icon: LucideIcon
  variant?: 'default' | 'punctuality'; loading?: boolean; error?: { message: string }; onRetry?: () => void
  visual?: ReactNode  // reference 10: a Sparkline or Dial beside the value (sized and coloured by its own classes)
}

// Read-only metric (04D #stats article): icon + label, a large tabular value with an optional
// smaller unit, and a note. No hover and no focus stop. null shows an em dash, 0 shows "0".
// The card fills its grid or flex cell (it is an inline-size container, so it needs a sized
// cell): with under 10rem of content width the icon stacks above the label, as 04D does on
// phones; in between, flex-wrap moves a long label under the icon.
// variant 'punctuality' is the single solid crimson card (Ketepatan waktu) of a screen; an
// error always renders on white so a failure never looks like the crimson highlight. The optional
// visual sits to the right of the value (10 .value row) and is left out while loading or in error.
export function StatCard({ label, value, unit, note, icon: Icon, variant = 'default', loading, error, onRetry, visual }: StatCardProps) {
  const brand = variant === 'punctuality' && !error
  const empty = value === null
  return <div aria-busy={loading || undefined}
    className={`flex w-full min-w-0 flex-col justify-center rounded-stat p-stat shadow-card [container-type:inline-size] ${brand ? 'bg-brand text-on-brand' : 'bg-surface text-primary'}`}>
    <p className={`flex flex-wrap items-center gap-x-2 gap-y-1.5 text-small font-semibold [@container(max-width:10rem)]:flex-col [@container(max-width:10rem)]:items-start ${brand ? 'text-on-brand' : 'text-primary'}`}>
      <Icon aria-hidden="true" strokeWidth={1.8} className={`h-[18px] w-[18px] shrink-0 ${brand ? "" : "text-secondary"}`} />
      <span className="min-w-0">{label}</span>
    </p>
    {loading ? <>
      <span className="sr-only">Memuat {label}…</span>
      <div aria-hidden="true" className="mt-2.5 w-20 py-3.5"><Skeleton variant="line" /></div>
      <div aria-hidden="true" className="mt-1 w-32 py-0.5"><Skeleton variant="line" /></div>
    </> : error ? <div className="mt-2.5">
      <p role="alert" className="text-small text-secondary">{error.message}</p>
      {onRetry && <div className="mt-2"><Button variant="secondary" size="sm" icon={RefreshCw} onClick={onRetry}>Coba lagi</Button></div>}
    </div> : <>
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
          <span className="text-stat tabular-nums tracking-tighter">
            {empty ? <><span aria-hidden="true">—</span><span className="sr-only">Belum ada data</span></>
              : typeof value === 'number' ? value.toLocaleString('id-ID') : value}
          </span>
          {unit && !empty && <span className={`text-small ${brand ? 'text-on-brand' : 'text-muted'}`}>{unit}</span>}
        </p>
        {visual}
      </div>
      {note && <p className={`mt-1 text-[.8125rem] ${brand ? 'font-semibold text-on-brand' : 'text-muted'}`}>{note}</p>}
    </>}
  </div>
}
