import { useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { X } from 'lucide-react'

export type OverlayVariant = 'modal' | 'drawer' | 'demo'

const focusable = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
const desktop = '(min-width: 1024px)'

// Native <dialog>: showModal() gives focus containment, inert background and Escape.
// 'demo' is a non-modal popover beside the sidebar on desktop and a modal bottom sheet
// below 1024px. Focus returns to the element that opened the overlay.
export function Overlay({ open, title, description, children, onClose, busy = false, variant = 'modal', id }: {
  open: boolean; title: string; description?: string; children: ReactNode; onClose: () => void
  busy?: boolean; variant?: OverlayVariant; id?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  const callbacks = useRef({ onClose, busy })
  useEffect(() => { callbacks.current = { onClose, busy } })
  useEffect(() => {
    const dialog = ref.current
    if (!dialog || !open) return
    const trigger = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null
    const previousOverflow = document.body.style.overflow
    const media = window.matchMedia(desktop)
    const popover = variant === 'demo' && media.matches
    if (popover) dialog.show()
    else { document.body.style.overflow = 'hidden'; dialog.showModal() }
    const dismiss = () => { if (!callbacks.current.busy) callbacks.current.onClose() }
    // Pointer down on the trigger is ignored so the trigger itself can toggle the popover.
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || dialog.contains(event.target) || trigger?.contains(event.target)) return
      dismiss()
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); dismiss() } }
    const breakpoint = () => callbacks.current.onClose()
    if (popover) {
      document.addEventListener('pointerdown', outside)
      document.addEventListener('keydown', escape)
    }
    if (variant !== 'modal') media.addEventListener('change', breakpoint)
    ;(dialog.querySelector<HTMLElement>('[data-autofocus]') ?? dialog.querySelector<HTMLElement>(focusable))?.focus()
    return () => {
      // Restore focus only if it was still in the overlay (or lost); never steal it from a
      // control the user activated outside the popover.
      const active = document.activeElement
      const restore = !active || active === document.body || dialog.contains(active)
      dialog.close()
      document.body.style.overflow = previousOverflow
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
      media.removeEventListener('change', breakpoint)
      if (!restore) return
      if (trigger?.isConnected && trigger.getClientRects().length) trigger.focus()
      else document.getElementById('main')?.focus()
    }
  }, [open, variant])
  return <dialog ref={ref} id={id} aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined}
    aria-busy={busy || undefined} className={`app-overlay overlay-${variant} bg-surface text-primary`}
    onCancel={event => { event.preventDefault(); if (!busy) onClose() }}
    // Browsers may force-close after repeated Escape; keep React state in sync.
    onClose={() => { if (!ref.current?.open) callbacks.current.onClose() }}
    onClick={event => {
      // A click on the ::backdrop targets the dialog element itself, outside its box.
      if (busy || event.target !== ref.current) return
      const rect = event.currentTarget.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose()
    }}>
    <div className="mb-4 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 id={titleId} className="text-card">{title}</h2>
        {description && <p id={descriptionId} className="mt-1 text-small text-secondary">{description}</p>}
      </div>
      <button type="button" aria-label={`Tutup ${title}`} disabled={busy} onClick={onClose}
        className="-mr-2 -mt-2 flex min-h-control min-w-control shrink-0 items-center justify-center rounded-button text-link hover:bg-surface-hover disabled:cursor-not-allowed"><X size={20} aria-hidden="true" /></button>
    </div>
    {children}
  </dialog>
}
