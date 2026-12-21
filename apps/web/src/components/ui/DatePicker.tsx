import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { formatLocalDate, formatMonth } from '../../lib/date-time/format'
import { addDays } from '../../lib/date-time/wib'
import type { LocalDate, Month } from '../../types'
import { panelHost, useAnchoredPanel } from './anchored-panel'

export interface DatePickerProps {
  value: LocalDate | null
  onChange: (date: LocalDate) => void
  label: string               // accessible name of the trigger, e.g. "Tanggal monitoring"
  min?: LocalDate; max?: LocalDate
  today?: LocalDate           // server WIB date; marks "hari ini" and anchors the shortcuts
  disabled?: boolean; className?: string
}

const WEEKDAYS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min']
const monthOf = (date: LocalDate) => date.slice(0, 7) as Month
function shift(month: Month, delta: number): Month {
  const [year, index] = [Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + delta]
  const y = year + Math.floor(index / 12)
  const m = ((index % 12) + 12) % 12
  return `${y}-${String(m + 1).padStart(2, '0')}` as Month
}
function monthDays(month: Month): LocalDate[] {
  const count = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()
  return Array.from({ length: count }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}` as LocalDate)
}
// Monday-first offset of the 1st of the month.
const leading = (month: Month) => (new Date(`${month}-01T12:00:00Z`).getUTCDay() + 6) % 7

// Single-date picker (06 monitoring filter): a 7-column Sen–Min month grid with the chosen day
// in ink, today outlined, days outside [min, max] unavailable, and shortcuts Hari ini / Kemarin /
// 7 hari lalu bounded the same way. Keyboard: arrows (day/week), Home/End (week), PageUp/PageDown
// (month), Enter/Space choose, Escape closes; focus stays inside until it closes and returns.
export function DatePicker({ value, onChange, label, min, max, today, disabled, className }: DatePickerProps) {
  const panelId = useId()
  const trigger = useRef<HTMLButtonElement | null>(null)
  const panel = useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(false)
  const anchorDate = value ?? today ?? max ?? null
  const [focus, setFocus] = useState<LocalDate | null>(anchorDate)
  const [month, setMonth] = useState<Month | null>(anchorDate ? monthOf(anchorDate) : null)
  const close = (restore = true) => { setOpen(false); if (restore) trigger.current?.focus() }
  useAnchoredPanel(open, trigger, panel, () => close(false), { matchWidth: false, align: 'end' })

  const allowed = (date: LocalDate) => (!min || date >= min) && (!max || date <= max)
  const clamp = (date: LocalDate) => (min && date < min ? min : max && date > max ? max : date)
  const canPrev = !!month && (!min || shift(month, -1) >= monthOf(min))
  const canNext = !!month && (!max || shift(month, 1) <= monthOf(max))

  // Focus the roving day after open, month change or keyboard move.
  const pendingFocus = useRef(false)
  useEffect(() => {
    if (!open || !pendingFocus.current || !focus) return
    pendingFocus.current = false
    panel.current?.querySelector<HTMLButtonElement>(`[data-date="${focus}"]`)?.focus()
  })
  const show = () => {
    if (disabled || !anchorDate) return
    setFocus(anchorDate)
    setMonth(monthOf(anchorDate))
    pendingFocus.current = true
    setOpen(true)
  }
  const goTo = (date: LocalDate, keepFocus = true) => {
    const next = clamp(date)
    setFocus(next)
    setMonth(monthOf(next))
    pendingFocus.current = keepFocus
  }
  const choose = (date: LocalDate) => {
    if (!allowed(date)) return
    close()
    if (date !== value) onChange(date)
  }
  const onGridKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!focus) return
    const moves: Record<string, () => LocalDate> = {
      ArrowLeft: () => addDays(focus, -1), ArrowRight: () => addDays(focus, 1),
      ArrowUp: () => addDays(focus, -7), ArrowDown: () => addDays(focus, 7),
      Home: () => addDays(focus, -((new Date(`${focus}T12:00:00Z`).getUTCDay() + 6) % 7)),
      End: () => addDays(focus, 6 - ((new Date(`${focus}T12:00:00Z`).getUTCDay() + 6) % 7)),
      PageUp: () => { const m = shift(monthOf(focus), -1); const days = monthDays(m); return days[Math.min(Number(focus.slice(8)) - 1, days.length - 1)] ?? focus },
      PageDown: () => { const m = shift(monthOf(focus), 1); const days = monthDays(m); return days[Math.min(Number(focus.slice(8)) - 1, days.length - 1)] ?? focus },
    }
    const move = moves[event.key]
    if (move) { event.preventDefault(); goTo(move()) }
  }
  const onPanelKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return }
    if (event.key !== 'Tab' || !panel.current) return
    // Focus stays in the panel while it is open (dialog pattern); Escape or a choice closes it.
    const items = [...panel.current.querySelectorAll<HTMLElement>('button:not([disabled]):not([tabindex="-1"])')]
    const firstItem = items[0], lastItem = items[items.length - 1]
    if (event.shiftKey && document.activeElement === firstItem) { event.preventDefault(); lastItem?.focus() }
    else if (!event.shiftKey && document.activeElement === lastItem) { event.preventDefault(); firstItem?.focus() }
  }

  const shortcuts = today ? [
    { label: 'Hari ini', date: today }, { label: 'Kemarin', date: addDays(today, -1) }, { label: '7 hari lalu', date: addDays(today, -7) },
  ] : []
  const host = open ? panelHost(trigger.current) : null
  const cells = month ? [...Array.from({ length: leading(month) }, () => null), ...monthDays(month)] : []

  return <>
    <button ref={trigger} type="button" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? panelId : undefined}
      aria-label={value ? `${label}: ${formatLocalDate(value, 'long')}` : label} disabled={disabled || !anchorDate}
      className={`dropdown-trigger ${className ?? ''}`} data-look="control" onClick={() => (open ? close() : show())}
      onKeyDown={event => { if (event.key === 'ArrowDown' && !open) { event.preventDefault(); show() } }}>
      <CalendarDays size={18} aria-hidden="true" className="dropdown-icon" />
      <span className="dropdown-value">{value ? formatLocalDate(value, 'medium') : 'Pilih tanggal'}</span>
      <ChevronDown size={16} aria-hidden="true" className="dropdown-chevron" />
    </button>
    {open && host && month && createPortal(
      <div ref={panel} id={panelId} role="dialog" aria-label={`Pilih ${label.toLowerCase()}`} className="floating-panel date-panel" onKeyDown={onPanelKey}>
        <div className="date-panel__head">
          <button type="button" className="date-panel__nav" aria-label="Bulan sebelumnya" disabled={!canPrev}
            onClick={() => { const m = shift(month, -1); setMonth(m); setFocus(clamp(monthDays(m)[0] as LocalDate)) }}><ChevronLeft size={18} aria-hidden="true" /></button>
          <p className="date-panel__title" aria-live="polite">{formatMonth(month)}</p>
          <button type="button" className="date-panel__nav" aria-label="Bulan berikutnya" disabled={!canNext}
            onClick={() => { const m = shift(month, 1); setMonth(m); setFocus(clamp(monthDays(m)[0] as LocalDate)) }}><ChevronRight size={18} aria-hidden="true" /></button>
        </div>
        <div className="date-panel__grid" role="group" aria-label={formatMonth(month)} onKeyDown={onGridKey}>
          {WEEKDAYS.map(day => <span key={day} className="date-panel__weekday" aria-hidden="true">{day}</span>)}
          {cells.map((date, index) => date === null
            ? <span key={`blank-${index}`} aria-hidden="true" />
            : <button key={date} type="button" data-date={date} tabIndex={date === focus ? 0 : -1}
              aria-label={`${formatLocalDate(date, 'long')}${date === today ? ', hari ini' : ''}`}
              aria-pressed={date === value} aria-current={date === today ? 'date' : undefined} aria-disabled={!allowed(date) || undefined}
              className="date-panel__day" onClick={() => choose(date)} onFocus={() => setFocus(date)}>{Number(date.slice(8))}</button>)}
        </div>
        {shortcuts.length > 0 && <div className="date-panel__shortcuts">
          {shortcuts.map(item => <button key={item.label} type="button" disabled={!allowed(item.date)} aria-pressed={item.date === value}
            onClick={() => choose(item.date)}>{item.label}</button>)}
        </div>}
      </div>, host)}
  </>
}
