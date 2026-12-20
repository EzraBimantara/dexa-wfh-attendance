import { ChevronLeft, ChevronRight } from 'lucide-react'

export type PaginationProps = {
  page: number; pageSize: number; totalItems: number; onPage: (page: number) => void
  label: string; unit?: string; disabled?: boolean
}

// Page numbers to show: all of them up to 7 pages, otherwise first, last and the current
// page with its neighbours, gaps as null.
function pageWindow(page: number, pages: number): (number | null)[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, index) => index + 1)
  const middle = [page - 1, page, page + 1].filter(value => value > 1 && value < pages)
  const head = middle[0] ?? pages
  const tail = middle.at(-1) ?? 1
  return [1, ...(head > 2 ? [null] : []), ...middle, ...(tail < pages - 1 ? [null] : []), pages]
}

const button = 'inline-flex h-9 w-9 items-center justify-center rounded-[10px] border border-border bg-surface font-semibold text-secondary ' +
  'enabled:hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-45 ' +
  'aria-[current=page]:border-danger-border aria-[current=page]:bg-brand-tint aria-[current=page]:text-link'

// Result range ("1–8 dari 21 hari") and page buttons (04D #pages): 36 × 36 buttons with the
// current page marked by aria-current. Nothing renders without items.
export function Pagination({ page, pageSize, totalItems, onPage, label, unit = 'data', disabled }: PaginationProps) {
  if (totalItems <= 0) return null
  const pages = Math.max(1, Math.ceil(totalItems / pageSize))
  const current = Math.min(Math.max(1, page), pages)
  const first = (current - 1) * pageSize + 1
  const last = Math.min(totalItems, current * pageSize)
  return <nav aria-label={label}
    className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-card py-[18px] text-small text-secondary max-sm:justify-center max-sm:px-3 max-sm:py-3.5">
    <p aria-live="polite" className="tabular-nums">{first}–{last} dari {totalItems} {unit}</p>
    <div className="flex items-center gap-2 max-sm:gap-[5px]">
      <button type="button" className={button} aria-label="Halaman sebelumnya" disabled={disabled || current === 1}
        onClick={() => onPage(current - 1)}><ChevronLeft aria-hidden="true" size={18} /></button>
      {pageWindow(current, pages).map((value, index) => value === null
        ? <span key={`gap-${index}`} aria-hidden="true" className="px-1">…</span>
        : <button key={value} type="button" className={button} aria-label={`Halaman ${value}`}
          aria-current={value === current ? 'page' : undefined} disabled={disabled}
          onClick={() => { if (value !== current) onPage(value) }}>{value}</button>)}
      <button type="button" className={button} aria-label="Halaman berikutnya" disabled={disabled || current === pages}
        onClick={() => onPage(current + 1)}><ChevronRight aria-hidden="true" size={18} /></button>
    </div>
  </nav>
}
