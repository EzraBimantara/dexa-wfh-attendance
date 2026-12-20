import { useId, useRef, useState } from 'react'
import type { KeyboardEvent, Ref } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { panelHost, useAnchoredPanel } from './anchored-panel'

export interface DropdownOption<T extends string> { value: T; label: string; disabled?: boolean }

export interface DropdownProps<T extends string> {
  value: T
  options: readonly DropdownOption<T>[]
  onChange: (value: T) => void
  // Accessible name: a visible label (labelledBy) or, for toolbar filters, aria-label.
  label?: string; labelledBy?: string
  icon?: LucideIcon
  // Trigger text when the value matches no option (e.g. "Pilih divisi").
  placeholder?: string
  // Trigger text override (e.g. the period button of a calendar).
  display?: string
  disabled?: boolean; busy?: boolean; invalid?: boolean
  id?: string; describedBy?: string; className?: string
  onBlur?: () => void; buttonRef?: Ref<HTMLButtonElement>
  align?: 'start' | 'end'
  // 'control' is the toolbar filter look, 'field' the form field look (input border), 'plain' borderless.
  look?: 'control' | 'field' | 'plain'
  required?: boolean
  // Live region politeness for a trigger whose text changes from outside (period buttons).
  live?: boolean
}

// Select-only combobox (WAI-ARIA APG): focus stays on the trigger, the active option is
// announced through aria-activedescendant. Enter/Space/arrows open; arrows, Home/End and the
// first letter move; Enter/Space choose; Escape and Tab close; a click outside closes.
export function Dropdown<T extends string>({ value, options, onChange, label, labelledBy, icon: Icon, placeholder = 'Pilih opsi',
  display, disabled, busy, invalid, id, describedBy, className, onBlur, buttonRef, align = 'start', look = 'control', live, required }: DropdownProps<T>) {
  const listId = useId()
  const optionId = (index: number) => `${listId}-o${index}`
  const trigger = useRef<HTMLButtonElement | null>(null)
  const panel = useRef<HTMLUListElement | null>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const selected = options.findIndex(option => option.value === value)
  const locked = disabled || options.length === 0
  const close = () => setOpen(false)
  useAnchoredPanel(open, trigger, panel, close, { align })

  const enabled = (index: number) => index >= 0 && index < options.length && !options[index]?.disabled
  const step = (from: number, delta: number) => {
    for (let index = from + delta; index >= 0 && index < options.length; index += delta) if (enabled(index)) return index
    return from
  }
  const first = () => step(-1, 1)
  const last = () => step(options.length, -1)
  const show = (index = enabled(selected) ? selected : first()) => {
    if (locked) return
    setActive(index)
    setOpen(true)
    requestAnimationFrame(() => panel.current?.querySelector(`#${CSS.escape(optionId(index))}`)?.scrollIntoView({ block: 'nearest' }))
  }
  const choose = (index: number) => {
    const option = options[index]
    if (!option || option.disabled) return
    close()
    trigger.current?.focus()
    if (option.value !== value) onChange(option.value)
  }
  const move = (index: number) => {
    setActive(index)
    panel.current?.querySelector(`#${CSS.escape(optionId(index))}`)?.scrollIntoView({ block: 'nearest' })
  }
  const typeahead = useRef({ text: '', at: 0 })
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (locked) return
    const key = event.key
    if (!open) {
      if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Enter' || key === ' ') {
        event.preventDefault()
        show(key === 'ArrowUp' && !enabled(selected) ? last() : undefined)
      }
      return
    }
    if (key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return }
    if (key === 'Tab') { close(); return }
    if (key === 'ArrowDown') { event.preventDefault(); move(step(active, 1)); return }
    if (key === 'ArrowUp') { event.preventDefault(); move(step(active, -1)); return }
    if (key === 'Home' || key === 'PageUp') { event.preventDefault(); move(first()); return }
    if (key === 'End' || key === 'PageDown') { event.preventDefault(); move(last()); return }
    if (key === 'Enter' || key === ' ') { event.preventDefault(); choose(active); return }
    if (key.length === 1 && /\S/.test(key)) {
      const now = Date.now()
      const memory = typeahead.current
      memory.text = (now - memory.at < 700 ? memory.text : '') + key.toLowerCase()
      memory.at = now
      const match = options.findIndex((option, index) => !option.disabled && index !== active && option.label.toLowerCase().startsWith(memory.text))
      const again = options.findIndex(option => !option.disabled && option.label.toLowerCase().startsWith(memory.text))
      const target = match >= 0 ? match : again
      if (target >= 0) move(target)
    }
  }
  const text = display ?? options[selected]?.label ?? placeholder
  const host = open ? panelHost(trigger.current) : null

  return <>
    <button ref={node => {
      trigger.current = node
      if (typeof buttonRef === 'function') buttonRef(node)
      else if (buttonRef) (buttonRef as { current: HTMLButtonElement | null }).current = node
    }} id={id} type="button" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
    aria-activedescendant={open && active >= 0 ? optionId(active) : undefined} aria-label={labelledBy ? undefined : label}
    aria-labelledby={labelledBy} aria-describedby={describedBy} aria-invalid={invalid || undefined} aria-busy={busy || undefined} aria-required={required || undefined}
    disabled={locked} data-look={look} data-placeholder={selected < 0 && !display ? '' : undefined}
    className={`dropdown-trigger ${className ?? ''}`}
    onClick={() => (open ? close() : show())} onKeyDown={onKeyDown} onBlur={() => { onBlur?.() }}>
      {Icon && <Icon size={18} aria-hidden="true" className="dropdown-icon" />}
      <span className="dropdown-value" aria-live={live ? 'polite' : undefined}>{text}</span>
      <ChevronDown size={16} aria-hidden="true" className="dropdown-chevron" />
    </button>
    {open && host && createPortal(
      <ul ref={panel} id={listId} role="listbox" tabIndex={-1} aria-labelledby={labelledBy} aria-label={labelledBy ? undefined : label}
        className="floating-panel dropdown-panel">
        {options.map((option, index) => <li key={option.value || `empty-${index}`} id={optionId(index)} role="option"
          aria-selected={index === selected} aria-disabled={option.disabled || undefined} data-active={index === active || undefined}
          // Keep focus on the trigger: the pointer chooses without moving focus.
          onPointerDown={event => event.preventDefault()} onPointerMove={() => { if (enabled(index) && index !== active) setActive(index) }}
          onClick={() => choose(index)}>
          <span className="min-w-0 flex-1">{option.label}</span>
          {index === selected && <Check size={16} aria-hidden="true" className="dropdown-check" />}
        </li>)}
      </ul>, host)}
  </>
}
