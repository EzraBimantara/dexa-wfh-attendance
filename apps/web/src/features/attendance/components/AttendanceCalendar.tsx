import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from 'react'
import { ArrowUpRight, CalendarX2, ChevronLeft, ChevronRight, CircleAlert, X } from 'lucide-react'
import type { AttendanceDay, AttendanceStatus, LocalDate, Month } from '../../../types'
import { Button } from '../../../components/ui/Button'
import { Dropdown } from '../../../components/ui/Dropdown'
import { formatMonth, formatWibTime } from '../../../lib/date-time/format'
import { statusLabels } from '../labels'
import {
  calendarView, calendarWeeks, coverageNote, dayInfo, daysForMonth, filterNote, inMonth, initialFocus, isDimmed,
  isGridKey, legendCounts, legendStatuses, moveFocus, panelPlacement, shiftMonth, statusTone, weekdays,
} from '../calendar-model'
import type { CalendarCell, DayInfo, DayTone, StatusTone } from '../calendar-model'
import './attendance-calendar.css'

export interface AttendanceCalendarProps {
  month: Month                    // shown month YYYY-MM
  today: LocalDate                // WIB date from the server
  days?: readonly AttendanceDay[] // that month's classified days; undefined while loading
  loading?: boolean
  error?: { message: string }
  onRetry?: () => void
  filter?: AttendanceStatus       // undefined = Semua
  onFilter: (status?: AttendanceStatus) => void
  onMonth: (month: Month) => void
  canPrev: boolean
  canNext: boolean
  periodStart?: LocalDate         // the employee eligibleFrom, for the "Data tersedia mulai ..." note
  onReceipt: (id: string) => void // RECORDED days only
  className?: string              // optional layout classes for the card (e.g. h-full in a wrapper)
  months?: readonly Month[]       // S4.1: selectable months (eligibleFrom..today) for the custom month picker
}

// Hover or keyboard focus shows a tooltip; a click, tap, Enter or Space pins a popover.
type Details = { date: LocalDate; mode: 'tooltip' | 'popover'; source: 'hover' | 'focus' | 'pin' }
type DateCell = Extract<CalendarCell, { type: 'date' }>

const HIDE_DELAY_MS = 150 // the pointer may travel from a day onto its tooltip (04D 170 ms)
const PANEL_GAP = 7       // matches --cal-panel-gap
const VIEWPORT_EDGE = 8

const dotClass: Record<StatusTone, string> = {
  hadir: 'bg-hadir-dot', terlambat: 'bg-terlambat-dot', belum: 'bg-belum-dot', 'tanpa-catatan': 'bg-tanpa-catatan-dot',
}
// Day details: outlined status chip (06), the dot carries the colour.
const chipDot: Record<DayTone, string> = {
  hadir: 'bg-hadir-dot', terlambat: 'bg-terlambat-dot', belum: 'bg-belum-dot', 'tanpa-catatan': 'bg-tanpa-catatan-dot', neutral: 'bg-muted',
}

// 06 day tile: tone class and the short note beside the day number (check-in time, "telat",
// Hari ini). Days without a record keep their own words: never "Tidak hadir".
function tileFor(day: AttendanceDay, isToday: boolean): { kind: string; note?: string } {
  if (day.kind === 'RECORDED') {
    const time = formatWibTime(day.record.checkedInAt, { seconds: false })
    return day.record.status === 'TERLAMBAT' ? { kind: 'is-late', note: `${time} · telat` } : { kind: 'is-good', note: time }
  }
  if (day.kind === 'UNRECORDED') return day.status === 'BELUM_ABSEN'
    ? { kind: 'is-pending', note: isToday ? 'Hari ini' : 'Belum absen' } : { kind: 'is-absent', note: 'Tanpa catatan' }
  if (day.kind === 'CLOSED_TODAY') return { kind: 'is-absent', note: 'Ditutup' }
  if (day.kind === 'FUTURE') return { kind: 'is-future' }
  return { kind: 'is-off' }
}

// "Kalender kehadiran" (04D .month card). Renders what the API classified: it never classifies,
// counts the legend before filtering, and only dims non-matching days for a filter. One tab
// stop in the day grid with arrow-key roving focus; details per components.md §8.
export function AttendanceCalendar({
  month, today, days, loading, error, onRetry, filter, onFilter, onMonth, canPrev, canNext, periodStart, onReceipt, className, months,
}: AttendanceCalendarProps) {
  const uid = useId()
  const headingId = `${uid}-heading`
  const monthId = `${uid}-month`
  const noteId = `${uid}-note`
  const tipId = `${uid}-tip`
  const popId = `${uid}-pop`
  const gridRef = useRef<HTMLDivElement>(null)
  const prevRef = useRef<HTMLButtonElement>(null)
  const nextRef = useRef<HTMLButtonElement>(null)
  const hideTimer = useRef(0)
  const pendingNav = useRef<'prev' | 'next' | null>(null)

  const [details, setDetails] = useState<Details | null>(null)
  const [focusMark, setFocusMark] = useState<{ month: Month; date: LocalDate } | null>(null)
  const [motion, setMotion] = useState({ month, shift: 0 })
  if (motion.month !== month) {
    // A new month: the old month's details close and its days slide in from that side.
    setMotion({ month, shift: month > motion.month ? 1 : -1 })
    setDetails(null)
  }
  const detailsRef = useRef(details)
  useEffect(() => { detailsRef.current = details })

  const shown = daysForMonth(month, days)
  const view = calendarView(shown, { loading, error: Boolean(error) })
  const ready = view === 'ready' ? shown : undefined
  const weeks = useMemo(() => calendarWeeks(month, ready), [month, ready])
  const infos = useMemo(() => new Map(ready?.map(day => [day.date, dayInfo(day)])), [ready])
  const counts = useMemo(() => (ready ? legendCounts(ready) : undefined), [ready])
  const activeDate = focusMark?.month === month && inMonth(focusMark.date, month) ? focusMark.date : initialFocus(month, today)
  const monthLabel = formatMonth(month)
  const note = coverageNote(month, periodStart)

  const dayButton = (date: LocalDate) => gridRef.current?.querySelector<HTMLButtonElement>(`button[data-date="${date}"]`) ?? null
  const cancelHide = () => window.clearTimeout(hideTimer.current)
  const closeDetails = () => { cancelHide(); setDetails(null) }
  const hideLater = (date: LocalDate) => {
    cancelHide()
    hideTimer.current = window.setTimeout(() => {
      const button = dayButton(date)
      const keyboard = button !== null && button === document.activeElement && button.matches(':focus-visible')
      setDetails(current => current?.mode !== 'tooltip' || current.date !== date ? current
        : keyboard ? { ...current, source: 'focus' } : null)
    }, HIDE_DELAY_MS)
  }

  useEffect(() => { const timer = hideTimer; return () => window.clearTimeout(timer.current) }, [])

  // While details are open: Escape dismisses them (a pinned popover returns focus to its day),
  // and a pointer or focus outside the grid, or a width change, closes them.
  const open = details !== null
  useEffect(() => {
    if (!open) return
    const inside = (target: EventTarget | null) => target instanceof Node && Boolean(gridRef.current?.contains(target))
    const dismiss = () => { window.clearTimeout(hideTimer.current); setDetails(null) }
    const onKeyDown = (event: KeyboardEvent) => {
      const current = detailsRef.current
      if (event.key !== 'Escape' || !current) return
      event.preventDefault()
      if (current.mode === 'popover') gridRef.current?.querySelector<HTMLButtonElement>(`button[data-date="${current.date}"]`)?.focus({ preventScroll: true })
      dismiss()
    }
    const onPointerDown = (event: PointerEvent) => {
      if (inside(event.target)) return
      const current = detailsRef.current
      const hadFocus = inside(document.activeElement)
      dismiss()
      if (current?.mode !== 'popover' || !hadFocus) return
      // Like Overlay: return focus to the day only if the click left it nowhere (page body);
      // never take it from a control the user clicked outside the calendar.
      window.setTimeout(() => {
        const active = document.activeElement
        if (active && active !== document.body) return
        gridRef.current?.querySelector<HTMLButtonElement>(`button[data-date="${current.date}"]`)?.focus({ preventScroll: true })
      })
    }
    const onFocusIn = (event: FocusEvent) => { if (!inside(event.target)) dismiss() }
    let width = window.innerWidth
    const onResize = () => { if (window.innerWidth !== width) { width = window.innerWidth; dismiss() } }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('focusin', onFocusIn)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('focusin', onFocusIn)
      window.removeEventListener('resize', onResize)
    }
  }, [open])

  // A month button that becomes disabled while focused (the data boundary) hands focus to
  // the other month button instead of dropping it on the page. Checked once, on the render
  // that follows the click, so a later boundary change never moves focus.
  useEffect(() => {
    const moved = pendingNav.current
    pendingNav.current = null
    if (!moved) return
    const [from, to] = moved === 'next' ? [nextRef.current, prevRef.current] : [prevRef.current, nextRef.current]
    const active = document.activeElement
    if (from?.disabled && to && !to.disabled && (active === from || active === document.body || active === null)) to.focus()
  })

  const go = (step: -1 | 1) => {
    closeDetails()
    pendingNav.current = step > 0 ? 'next' : 'prev'
    onMonth(shiftMonth(month, step))
  }
  const toggleFilter = (status: AttendanceStatus) => {
    closeDetails()
    onFilter(filter === status ? undefined : status)
  }
  const showReceipt = (date: LocalDate, id: string) => {
    // Focus the day first so the receipt dialog returns focus to it when it closes.
    dayButton(date)?.focus({ preventScroll: true })
    closeDetails()
    onReceipt(id)
  }
  const closePanel = (date: LocalDate) => {
    dayButton(date)?.focus({ preventScroll: true })
    closeDetails()
  }
  const onGridKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const date = event.target instanceof HTMLElement ? event.target.dataset.date : undefined
    if (!date || !isGridKey(event.key) || event.altKey || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    const next = moveFocus(month, date, event.key)
    if (next === date) return
    setFocusMark({ month, date: next })
    dayButton(next)?.focus()
  }

  const renderDay = (cell: DateCell) => {
    const info = infos.get(cell.date)
    if (!info || !cell.day) return <span key={cell.key} role="gridcell" className="att-cal__cell" />
    const here = details?.date === cell.date ? details : null
    const pinned = here?.mode === 'popover'
    const isToday = cell.date === today
    const tile = tileFor(cell.day, isToday)
    const circle = ['att-cal__circle', tile.kind, isToday ? 'is-today' : ''].filter(Boolean).join(' ')
    const date = cell.date
    return <div key={cell.key} role="gridcell" className="att-cal__cell" style={{ '--col': cell.column } as CSSProperties}>
      <button type="button" data-date={date} tabIndex={date === activeDate ? 0 : -1}
        className={isDimmed(cell.day, filter) ? 'att-cal__day is-dimmed' : 'att-cal__day'}
        aria-label={info.label} aria-current={isToday ? 'date' : undefined}
        aria-haspopup="dialog" aria-expanded={pinned} aria-controls={pinned ? popId : undefined}
        aria-describedby={here?.mode === 'tooltip' ? tipId : undefined}
        onClick={() => {
          cancelHide()
          setFocusMark({ month, date })
          setDetails(current => current?.mode === 'popover' && current.date === date ? null : { date, mode: 'popover', source: 'pin' })
        }}
        onFocus={event => {
          setFocusMark({ month, date })
          if (!event.currentTarget.matches(':focus-visible')) return
          cancelHide()
          setDetails(current => current?.mode === 'popover' && current.date === date ? current : { date, mode: 'tooltip', source: 'focus' })
        }}
        onBlur={() => setDetails(current => current?.mode === 'tooltip' && current.source === 'focus' && current.date === date ? null : current)}
        onPointerEnter={event => {
          if (event.pointerType === 'touch') return
          cancelHide()
          setDetails(current => current?.mode === 'popover' ? current : { date, mode: 'tooltip', source: 'hover' })
        }}
        onPointerLeave={event => { if (event.pointerType !== 'touch') hideLater(date) }}>
        <span aria-hidden="true" className={circle}>
          <span className="att-cal__num">{cell.dayNumber}</span>
          {tile.note && <span className="att-cal__dnote">{tile.note}</span>}
          {info.dot && <span className={`att-cal__dot ${dotClass[info.dot]}`} />}
        </span>
      </button>
      {here && <DayPanel key={here.mode} id={pinned ? popId : tipId} info={info} mode={here.mode}
        placement={panelPlacement(cell.row, weeks.length)}
        onClose={() => closePanel(date)}
        onProof={() => { if (info.receiptId) showReceipt(date, info.receiptId) }}
        onPointerEnter={cancelHide} onPointerLeave={() => hideLater(date)} />}
    </div>
  }

  const weekdayHeader = weekdays.map(weekday =>
    <span key={weekday.short} role={view === 'ready' ? 'columnheader' : undefined} aria-label={view === 'ready' ? weekday.long : undefined}
      className={weekday.weekend ? 'att-cal__weekday is-weekend' : 'att-cal__weekday'}>{weekday.short}</span>)
  const rowsStyle = { '--cal-rows': weeks.length } as CSSProperties

  return <article className={`att-cal bg-surface p-calendar rounded-card shadow-card${className ? ` ${className}` : ''}`} aria-labelledby={headingId}>
    <div className="att-cal__head">
      <div className="att-cal__title">
        <h2 id={headingId} className="text-card tracking-tight">Kalender kehadiran</h2>
        {note && <p id={noteId} className="att-cal__note text-small text-muted">{note}</p>}
      </div>
      <div className="att-cal__period">
        <button ref={prevRef} type="button" className="att-cal__nav" aria-label="Bulan sebelumnya" disabled={!canPrev} onClick={() => go(-1)}>
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        {months && months.length > 1
          ? <Dropdown<Month> look="plain" label="Pilih bulan kalender" live display={monthLabel} value={month} align="end"
            options={months.map(value => ({ value, label: formatMonth(value) }))} onChange={next => { closeDetails(); onMonth(next) }} />
          : null}
        <span id={monthId} className={months && months.length > 1 ? 'sr-only' : 'att-cal__month'} aria-live={months && months.length > 1 ? undefined : 'polite'}>{monthLabel}</span>
        <button ref={nextRef} type="button" className="att-cal__nav" aria-label="Bulan berikutnya" disabled={!canNext} onClick={() => go(1)}>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
    </div>

    <div className="att-cal__area" aria-busy={view === 'loading' || undefined}>
      {view === 'ready' && <div ref={gridRef} role="grid" className="att-cal__grid" onKeyDown={onGridKeyDown}
        aria-labelledby={`${headingId} ${monthId}`} aria-describedby={note ? noteId : undefined}>
        <div role="rowgroup"><div role="row" className="att-cal__week att-cal__week--head">{weekdayHeader}</div></div>
        <div role="rowgroup" key={month} className={motion.shift ? 'att-cal__body is-entering' : 'att-cal__body'}
          style={{ '--cal-shift': `${motion.shift * 11}px` } as CSSProperties}>
          {weeks.map((row, index) => <div key={index} role="row" className="att-cal__week">
            {row.map(cell => cell.type === 'blank' ? <span key={cell.key} role="gridcell" className="att-cal__cell" /> : renderDay(cell))}
          </div>)}
        </div>
      </div>}

      {view === 'loading' && <>
        <div className="att-cal__grid" aria-hidden="true">
          <div className="att-cal__week att-cal__week--head">{weekdayHeader}</div>
          <div className="att-cal__body">
            {weeks.map((row, index) => <div key={index} className="att-cal__week">
              {row.map(cell => <span key={cell.key} className="att-cal__cell">{cell.type === 'date' && <span className="att-cal__skeleton" />}</span>)}
            </div>)}
          </div>
        </div>
        <p className="sr-only">Memuat kalender {monthLabel}…</p>
      </>}

      {view === 'error' && <div className="att-cal__message" style={rowsStyle}>
        <span className="att-cal__message-icon"><CircleAlert size={22} aria-hidden="true" /></span>
        <p role="alert" className="text-small text-secondary">
          <strong className="block text-primary">Kalender belum dapat dimuat.</strong>{' '}
          {error?.message}
        </p>
        {onRetry && <Button variant="secondary" size="sm" onClick={onRetry}>Coba lagi</Button>}
      </div>}

      {view === 'empty' && <div className="att-cal__message" style={rowsStyle}>
        <span className="att-cal__message-icon"><CalendarX2 size={22} aria-hidden="true" /></span>
        <p className="text-small text-secondary">Belum ada data kehadiran untuk {monthLabel}.</p>
      </div>}
    </div>

    {view === 'ready' && error && <div className="att-cal__refresh">
      <CircleAlert size={16} aria-hidden="true" className="att-cal__refresh-icon" />
      <p role="alert" className="att-cal__refresh-text text-small text-secondary">{error.message}</p>
      {onRetry && <Button variant="link" size="sm" onClick={onRetry}>Coba lagi</Button>}
    </div>}
    <p role="status" className="att-cal__filter-note text-small text-secondary">{filterNote(month, filter, counts)}</p>

    <div className="att-cal__legend" role="group" aria-label="Sorot hari berdasarkan status">
      {legendStatuses.map(status => <button key={status} type="button" className="att-cal__chip"
        aria-pressed={filter === status} disabled={!counts} onClick={() => toggleFilter(status)}>
        <span aria-hidden="true" className={`att-cal__chip-dot ${dotClass[statusTone[status]]}`} />
        <span className="att-cal__chip-label">{statusLabels[status]}</span>{' '}
        {counts
          ? <b className="att-cal__chip-count">{counts[status]}<span className="sr-only"> hari</span></b>
          : view === 'loading'
            ? <span aria-hidden="true" className="att-cal__chip-count is-pending" />
            : <b aria-hidden="true" className="att-cal__chip-count">—</b>}
      </button>)}
    </div>
  </article>
}

// Details of one day, positioned from its grid cell. The tooltip (hover/focus) is passive; the
// pinned popover adds a close button and, for RECORDED days only, "Lihat bukti".
function DayPanel({ id, info, mode, placement, onClose, onProof, onPointerEnter, onPointerLeave }: {
  id: string; info: DayInfo; mode: Details['mode']; placement: 'below' | 'above'
  onClose: () => void; onProof: () => void; onPointerEnter: () => void; onPointerLeave: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [flipped, setFlipped] = useState(false)
  // Prefer the side that keeps the panel inside the card; flip only if the viewport cuts it.
  useLayoutEffect(() => {
    const panel = ref.current
    const circle = panel?.parentElement?.querySelector('.att-cal__circle')
    if (!panel || !circle) return
    const anchor = circle.getBoundingClientRect()
    const room = { below: window.innerHeight - anchor.bottom - PANEL_GAP - VIEWPORT_EDGE, above: anchor.top - PANEL_GAP - VIEWPORT_EDGE }
    const other = placement === 'below' ? 'above' : 'below'
    if (room[placement] < panel.offsetHeight && room[other] >= panel.offsetHeight) setFlipped(true)
  }, [placement])
  const above = (placement === 'above') !== flipped
  const tooltip = mode === 'tooltip'
  const titleId = `${id}-title`
  return <div ref={ref} id={id} role={tooltip ? 'tooltip' : 'dialog'} aria-labelledby={tooltip ? undefined : titleId}
    className={above ? 'att-cal__panel is-above' : 'att-cal__panel'} onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave}>
    <div className="att-cal__panel-head">
      <p id={titleId} className="att-cal__panel-title">{info.title}</p>
      {!tooltip && <button type="button" className="att-cal__panel-close" aria-label="Tutup detail hari" onClick={onClose}>
        <X size={16} aria-hidden="true" />
      </button>}
    </div>
    <dl className="att-cal__facts">
      <div><dt>Jam masuk</dt><dd>{info.checkIn}</dd></div>
      <div><dt>Status</dt><dd><span className="att-cal__status"><span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${chipDot[info.tone]}`} />{info.status}</span></dd></div>
      <div><dt>Keterlambatan</dt><dd>{info.late}</dd></div>
    </dl>
    {!tooltip && info.receiptId && <button type="button" className="att-cal__proof" onClick={onProof}>
      Lihat bukti<ArrowUpRight size={16} aria-hidden="true" />
    </button>}
  </div>
}
