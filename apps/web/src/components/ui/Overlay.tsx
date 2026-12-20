import { useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { X } from 'lucide-react'

export type OverlayVariant = 'modal' | 'drawer' | 'demo' | 'panel'
// Modal widths: sm 440 px (S1 default), md 462 px and lg 858 px (04D default and wide modal).
// Panel (04D employee workspace, right side): md fits its content up to 765 px (form), lg is
// the full-height detail.
export type OverlaySize = 'sm' | 'md' | 'lg'

const focusable = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
const desktop = '(min-width: 1024px)'

// Native <dialog>: showModal() gives focus containment, inert background and Escape.
// 'demo' is a non-modal popover beside the sidebar on desktop and a modal bottom sheet
// below 1024px. Focus returns to the element that opened the overlay.
// layout 'sectioned' (04D modal shell): sticky header and footer with dividers around a
// padded body; the whole dialog scrolls. 'plain' keeps the S1 look for existing callers.
export function Overlay({
  open, title, description, children, onClose, busy = false, variant = 'modal', id,
  size = 'sm', layout = 'plain', footer, dismissOnBackdrop = true, className, view,
}: {
  open: boolean; title: string; description?: string; children: ReactNode; onClose: () => void
  busy?: boolean; variant?: OverlayVariant; id?: string
  size?: OverlaySize; layout?: 'plain' | 'sectioned'; footer?: ReactNode
  // false keeps an overlay open on a backdrop click (e.g. a form holding an unsent photo).
  dismissOnBackdrop?: boolean; className?: string
  // Content key of an overlay that swaps its content in place (Detail → Ubah): a new value
  // scrolls to the top and moves focus as on open, without a second dialog.
  view?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  // True while our own effect cleanup closes the dialog (so the close event is not mistaken
  // for a browser-forced close).
  const closing = useRef(false)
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
    if (variant === 'drawer' || variant === 'demo') media.addEventListener('change', breakpoint)
    // A target in the sticky footer is always visible; scrolling to it would open a long dialog
    // at its bottom (Chrome scrolls to the footer's place in the flow).
    const target = dialog.querySelector<HTMLElement>('[data-autofocus]') ?? dialog.querySelector<HTMLElement>(focusable)
    target?.focus({ preventScroll: !!target.closest('.overlay-foot') })
    return () => {
      // Restore focus only if it was still in the overlay (or lost); never steal it from a
      // control the user activated outside the popover.
      const active = document.activeElement
      const restore = !active || active === document.body || dialog.contains(active)
      closing.current = true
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
  const shownView = useRef(view)
  useEffect(() => {
    const dialog = ref.current
    if (!dialog?.open || shownView.current === view) return
    shownView.current = view
    dialog.scrollTop = 0
    ;(dialog.querySelector<HTMLElement>('[data-autofocus]') ?? dialog.querySelector<HTMLElement>(focusable))?.focus({ preventScroll: true })
  }, [view])
  const sectioned = layout === 'sectioned'
  const sizeClass = variant === 'modal' ? `overlay-size-${size}` : variant === 'panel' ? `overlay-panel-${size}` : ''
  const classes = ['app-overlay', `overlay-${variant}`, sizeClass,
    sectioned ? 'overlay-sectioned' : '', className ?? '', 'bg-surface text-primary'].filter(Boolean).join(' ')
  const close = <button type="button" aria-label={`Tutup ${title}`} disabled={busy} onClick={onClose}
    className={`${sectioned ? '-mr-3' : '-mr-2 -mt-2'} flex min-h-control min-w-control shrink-0 items-center justify-center rounded-button text-link hover:bg-surface-hover disabled:cursor-not-allowed`}><X size={20} aria-hidden="true" /></button>
  return <dialog ref={ref} id={id} aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined}
    aria-busy={busy || undefined} className={classes}
    onCancel={event => { event.preventDefault(); if (!busy) onClose() }}
    // Browsers may force-close after repeated Escape (close watcher). While busy the overlay must
    // stay open, so a forced close is undone; otherwise keep React state in sync.
    onClose={() => {
      const dialog = ref.current
      if (closing.current) { closing.current = false; return }
      if (!dialog || dialog.open) return
      if (callbacks.current.busy && dialog.isConnected) {
        try { if (variant === 'demo' && window.matchMedia(desktop).matches) dialog.show(); else dialog.showModal() } catch { /* Not reopenable. */ }
        return
      }
      callbacks.current.onClose()
    }}
    onClick={event => {
      // A click on the ::backdrop targets the dialog element itself, outside its box.
      if (busy || !dismissOnBackdrop || event.target !== ref.current) return
      const rect = event.currentTarget.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose()
    }}>
    <div className={sectioned ? 'overlay-head' : 'mb-4 flex items-start justify-between gap-3'}>
      <div className="min-w-0">
        <h2 id={titleId} className="text-card">{title}</h2>
        {description && <p id={descriptionId} className="mt-1 text-small text-secondary">{description}</p>}
      </div>
      {close}
    </div>
    {sectioned ? <div className="overlay-body">{children}</div> : children}
    {footer && <div className={sectioned ? 'overlay-foot' : 'mt-6 flex flex-wrap justify-end gap-3'}>{footer}</div>}
  </dialog>
}
