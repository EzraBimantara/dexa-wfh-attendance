import { useLayoutEffect, useRef } from 'react'
import type { RefObject } from 'react'

const GAP = 6
const EDGE = 8

// Where a floating panel is rendered: inside the open <dialog> that holds the trigger (a modal
// dialog makes everything outside it inert), otherwise at the end of <body>. Either way it
// escapes the overflow and containment of cards and tables.
export function panelHost(anchor: HTMLElement | null): HTMLElement | null {
  if (typeof document === 'undefined') return null
  return anchor?.closest('dialog') ?? document.body
}

// Keeps a fixed panel next to its trigger (below, or above when there is more room there),
// inside the viewport, and closes it on a pointer down outside both or when the trigger
// scrolls out of view. The existing native-dialog overlays stay the only modal mechanism.
export function useAnchoredPanel(open: boolean, anchor: RefObject<HTMLElement | null>, panel: RefObject<HTMLElement | null>,
  onDismiss: () => void, options: { matchWidth?: boolean; align?: 'start' | 'end' } = {}) {
  const dismiss = useRef(onDismiss)
  useLayoutEffect(() => { dismiss.current = onDismiss })
  const { matchWidth = true, align = 'start' } = options
  useLayoutEffect(() => {
    if (!open) return
    let frame = 0
    const place = () => {
      const trigger = anchor.current
      const box = panel.current
      if (!trigger || !box) return
      const a = trigger.getBoundingClientRect()
      const viewW = document.documentElement.clientWidth
      const viewH = window.innerHeight
      if (a.bottom < 0 || a.top > viewH) { dismiss.current(); return }
      if (matchWidth) box.style.minWidth = `${Math.round(a.width)}px`
      box.style.maxWidth = `${viewW - 2 * EDGE}px`
      const below = viewH - a.bottom - GAP - EDGE
      const above = a.top - GAP - EDGE
      box.style.maxHeight = ''
      const height = box.offsetHeight
      const up = height > below && above > below
      box.style.maxHeight = `${Math.max(120, up ? above : below)}px`
      const finalHeight = Math.min(height, box.offsetHeight)
      const width = box.offsetWidth
      let left = align === 'end' ? a.right - width : a.left
      left = Math.min(Math.max(EDGE, left), viewW - width - EDGE)
      const top = up ? a.top - GAP - finalHeight : a.bottom + GAP
      box.style.left = `${left}px`
      box.style.top = `${top}px`
      // A transformed or contained ancestor would shift a fixed box: correct by the measured offset.
      const r = box.getBoundingClientRect()
      if (Math.abs(r.left - left) > 0.5 || Math.abs(r.top - top) > 0.5) {
        box.style.left = `${left + (left - r.left)}px`
        box.style.top = `${top + (top - r.top)}px`
      }
      box.dataset.side = up ? 'top' : 'bottom'
    }
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(place) }
    const outside = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node) || anchor.current?.contains(target) || panel.current?.contains(target)) return
      dismiss.current()
    }
    place()
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    document.addEventListener('pointerdown', outside, true)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
      document.removeEventListener('pointerdown', outside, true)
    }
  }, [open, anchor, panel, matchWidth, align])
}
