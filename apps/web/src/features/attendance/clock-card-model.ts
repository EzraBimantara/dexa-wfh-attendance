// View model for the dashboard ClockCard (04D "Absensi hari ini" ink card). Pure and
// framework-free: the page derives the live AttendanceState with rules.ts on server time, and
// these helpers only turn that state into texts, a pose and positions. They never decide
// whether someone may submit (that is AttendanceState.canSubmit) nor read the device clock.
import type { AttendanceState } from '../../types'
import { attendanceRules } from '../../lib/attendance/rules'
import { formatCountdown, formatLocalDate, formatWibTime } from '../../lib/date-time/format'
import { instantMs, wibParts } from '../../lib/date-time/wib'
import { lateLabel } from './labels'

export type DekaPose = 'wave' | 'working' | 'rest' | 'success'
export type RequirementKind = 'location' | 'photo' | 'send'
export type RequirementState = 'waiting' | 'loading' | 'ready' | 'error' | 'done'
export interface RequirementTileProps { kind: RequirementKind; state: RequirementState; detail: string }

// loading: no state yet. error: the state is unavailable (it wins over a stale state).
export interface ClockStatus { loading?: boolean; error?: boolean }

type StateName = AttendanceState['state']

// components.md §10.1 (DECISIONS 4). Loading and error use the working pose.
const poses: Record<StateName, DekaPose> = {
  BELUM_DIBUKA: 'rest', TEPAT_WAKTU: 'wave', TERLAMBAT: 'working',
  DITUTUP: 'rest', LIBUR: 'rest', SUDAH_ABSEN: 'success',
}

export function poseFor(state: AttendanceState | undefined, status?: { loading?: boolean; error?: boolean }): DekaPose {
  if (status?.error || !state) return 'working'
  return poses[state.state]
}

export const requirementKinds: readonly RequirementKind[] = ['location', 'photo', 'send']
export const requirementTitles: Readonly<Record<RequirementKind, string>> = { location: 'Lokasi', photo: 'Foto', send: 'Kirim' }

// DECISIONS 9: the dashboard tiles follow the attendance state only, never local evidence.
// Before a record they wait; with today's record all three are done. `status.loading` without
// a state marks them as loading; without it an unknown state shows the neutral waiting texts.
export function requirementsFor(state: AttendanceState | undefined, status?: ClockStatus): RequirementTileProps[] {
  if (state?.state === 'SUDAH_ABSEN') {
    const recorded = formatWibTime(state.record.checkedInAt, { seconds: false })
    return [
      { kind: 'location', state: 'done', detail: 'Terkirim' },
      { kind: 'photo', state: 'done', detail: 'Terkirim' },
      { kind: 'send', state: 'done', detail: `Tercatat ${recorded}` },
    ]
  }
  if (!state && status?.loading && !status.error) {
    return requirementKinds.map(kind => ({ kind, state: 'loading', detail: 'Memuat…' }))
  }
  return [
    { kind: 'location', state: 'waiting', detail: 'Belum diperbarui' },
    { kind: 'photo', state: 'waiting', detail: 'Belum ada' },
    { kind: 'send', state: 'waiting', detail: 'Menunggu' },
  ]
}

// Visually hidden words so a tile state never depends on the check mark or colour alone.
export const requirementStateText: Readonly<Record<RequirementState, string | null>> = {
  waiting: null, loading: null, ready: 'siap', error: 'gagal', done: 'selesai',
}

// ── Schedule texts, taken from attendanceRules (never literals) ────────────────────────────

const TIME = /^(\d{2}):(\d{2}):(\d{2})$/

function secondsOf(time: string): number {
  const match = TIME.exec(time)
  if (!match) throw new RangeError('Jam jadwal tidak valid.')
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
}

// "06:00:00" → "06.00" (id-ID separator, as every other UI time).
export function scheduleTime(time: string): string {
  secondsOf(time)
  return `${time.slice(0, 2)}.${time.slice(3, 5)}`
}

const weekdayLong = new Intl.DateTimeFormat('id-ID', { weekday: 'long', timeZone: 'UTC' })
// ISO weekday (1 = Monday … 7 = Sunday) → "Senin" … "Minggu". 14 Dec 2026 is a Monday.
function weekdayName(isoDay: number): string {
  return weekdayLong.format(new Date(Date.UTC(2026, 11, 13 + isoDay, 12)))
}

export const scheduleTexts = {
  opens: scheduleTime(attendanceRules.opens),
  cutoff: scheduleTime(attendanceRules.cutoff),
  closes: scheduleTime(attendanceRules.closes),
  workdays: `${weekdayName(attendanceRules.weekdays[0])}–${weekdayName(attendanceRules.weekdays[attendanceRules.weekdays.length - 1] ?? 5)}`,
} as const

// ── Header: heading, badge, date line and big time ──────────────────────────────────────────

export function clockHeading(state: AttendanceState | undefined): string {
  return state?.state === 'SUDAH_ABSEN' ? 'Waktu masuk' : 'Absensi hari ini'
}

export type BadgeTone = 'neutral' | 'late' | 'done'
export interface ClockBadge {
  text: string      // visible pill text
  tone: BadgeTone   // neutral (light), late (sienna), done (green)
  pulse: boolean    // live dot halo (off when the state is unavailable)
  hint?: string     // visually hidden continuation for screen readers
}

// The whole second the big clock shows; countdowns use it so both always agree.
function wholeSecond(nowMs: number): number {
  return Math.floor(nowMs / 1000) * 1000
}

// DECISIONS 5. The TEPAT_WAKTU countdown runs to cutoffAt and lives only inside the badge.
export function badgeFor(state: AttendanceState | undefined, nowMs: number | null, status?: ClockStatus): ClockBadge {
  if (status?.error) return { text: 'Belum tersinkron', tone: 'neutral', pulse: false }
  if (!state) return { text: 'Sinkronisasi', tone: 'neutral', pulse: true }
  switch (state.state) {
    case 'BELUM_DIBUKA':
      return { text: `Belum dibuka · Buka ${formatWibTime(state.opensAt, { seconds: false })} WIB`, tone: 'neutral', pulse: true }
    case 'TEPAT_WAKTU': {
      const now = nowMs ?? instantMs(state.serverNow)
      const cutoff = formatWibTime(state.cutoffAt, { seconds: false })
      return { text: `Tepat waktu · ${formatCountdown(instantMs(state.cutoffAt) - wholeSecond(now))}`, tone: 'neutral', pulse: true,
        hint: ` menuju batas ${cutoff} WIB` }
    }
    case 'TERLAMBAT':
      return { text: lateLabel(state.lateMinutes), tone: 'late', pulse: true }
    case 'DITUTUP':
      return { text: 'Ditutup · Batas waktu terlewati', tone: 'neutral', pulse: true }
    case 'LIBUR':
      return { text: `Libur · Hari kerja ${scheduleTexts.workdays}`, tone: 'neutral', pulse: true }
    case 'SUDAH_ABSEN':
      return state.record.status === 'HADIR'
        ? { text: 'Sudah absen · Tepat waktu', tone: 'done', pulse: true }
        : { text: `Sudah absen · ${lateLabel(state.record.lateMinutes)}`, tone: 'late', pulse: true }
  }
}

// "Jumat, 18 Desember 2026" for the WIB day of the state (or of the server time while the
// state is unknown); before the first sync only the time zone is known.
export function dateLine(state: AttendanceState | undefined, nowMs: number | null): string {
  if (state) return formatLocalDate(state.date, 'long')
  if (nowMs !== null) return formatLocalDate(wibParts(new Date(nowMs).toISOString()).date, 'long')
  return 'Waktu Indonesia Barat'
}

export interface ClockTime { text: string; dateTime?: string }

// SUDAH_ABSEN freezes the record's check-in time (DECISIONS 7); otherwise live server time.
export function clockTime(state: AttendanceState | undefined, nowMs: number | null): ClockTime {
  if (state?.state === 'SUDAH_ABSEN') return { text: formatWibTime(state.record.checkedInAt), dateTime: state.record.checkedInAt }
  if (nowMs === null) return { text: '--.--.--' }
  const shown = wholeSecond(nowMs)
  return { text: formatWibTime(shown), dateTime: new Date(shown).toISOString() }
}

// ── Rail (DECISIONS 8) ──────────────────────────────────────────────────────────────────────

const DAY = 86400
const OPEN = secondsOf(attendanceRules.opens)
const CUTOFF = secondsOf(attendanceRules.cutoff)
const CLOSE = secondsOf(attendanceRules.closes)
const NIGHT = DAY - CLOSE + OPEN
const clamp01 = (value: number) => Math.min(1, Math.max(0, value))

// Three equal segments with the time scaled inside each (04D railView): 06.00 → 0, 08.00 → 1/3,
// 17.00 → 2/3, and the closed night crawls through the last third, so the rail never fills.
// LIBUR parks the marker in the middle of the closed segment.
export function railFraction(state: StateName | undefined, nowMs: number): number {
  if (state === 'LIBUR') return 5 / 6
  const now = wibParts(new Date(nowMs).toISOString()).seconds
  if (now < OPEN) return (2 + clamp01((DAY - CLOSE + now) / NIGHT)) / 3
  if (now < CUTOFF) return clamp01((now - OPEN) / (CUTOFF - OPEN)) / 3
  if (now < CLOSE) return (1 + clamp01((now - CUTOFF) / (CLOSE - CUTOFF))) / 3
  return (2 + clamp01((now - CLOSE) / NIGHT)) / 3
}

export interface RailSegment { key: 'onTime' | 'late' | 'closed'; title: string; range: string }

export const railSegments: readonly RailSegment[] = [
  { key: 'onTime', title: 'Tepat waktu', range: `${scheduleTexts.opens}–${scheduleTexts.cutoff}` },
  { key: 'late', title: 'Terlambat', range: `Setelah ${scheduleTexts.cutoff}` },
  { key: 'closed', title: 'Ditutup', range: `${scheduleTexts.closes}–${scheduleTexts.opens}` },
]

// "Sekarang 07.30" (truncated to the minute).
export function railNowLabel(nowMs: number): string {
  return `Sekarang ${formatWibTime(nowMs, { seconds: false })}`
}

// Text alternative for the rail: current time and all three windows.
export function railDescription(nowMs: number): string {
  return `${railNowLabel(nowMs)} WIB. Jadwal absensi: tepat waktu pukul ${scheduleTexts.opens} sampai ${scheduleTexts.cutoff}, ` +
    `terlambat setelah ${scheduleTexts.cutoff}, ditutup pukul ${scheduleTexts.closes} sampai ${scheduleTexts.opens}.`
}

// ── Main action (DECISIONS 6) ───────────────────────────────────────────────────────────────

export type ClockActionKind = 'start' | 'receipt' | 'retry' | 'none'
export type ClockActionIcon = 'camera' | 'receipt' | 'lock' | 'retry'
export interface ClockAction { kind: ClockActionKind; label: string; icon: ClockActionIcon; recordId?: string }

const closedLabels: Record<Exclude<StateName, 'TEPAT_WAKTU' | 'TERLAMBAT' | 'SUDAH_ABSEN'>, string> = {
  BELUM_DIBUKA: 'Belum dibuka', DITUTUP: 'Absensi ditutup', LIBUR: 'Hari ini libur',
}

// 'none' is a disabled button that still names its reason.
export function actionFor(state: AttendanceState | undefined, status?: ClockStatus): ClockAction {
  if (status?.error) return { kind: 'retry', label: 'Coba lagi', icon: 'retry' }
  if (!state) return { kind: 'none', label: 'Memuat status…', icon: 'retry' }
  if (state.state === 'SUDAH_ABSEN') return { kind: 'receipt', label: 'Lihat bukti', icon: 'receipt', recordId: state.record.id }
  if (state.canSubmit) return { kind: 'start', label: 'Absen sekarang', icon: 'camera' }
  return { kind: 'none', label: closedLabels[state.state], icon: 'lock' }
}

// ── S4.1 · white ClockCard (mockup 06) ─────────────────────────────────────────────────────
// Pure texts for the outlined pill, the contextual main figure and the proportional rail.
// They read the same live AttendanceState; nothing here decides whether someone may submit.

export interface ClockPill { text: string; tone: BadgeTone | 'pending'; pulse: boolean }

// 06 pill: what is true now, without the countdown (the main figure carries it).
export function pillFor(state: AttendanceState | undefined, status?: ClockStatus): ClockPill {
  if (status?.error) return { text: 'Belum tersinkron', tone: 'neutral', pulse: false }
  if (!state) return { text: 'Sinkronisasi', tone: 'neutral', pulse: true }
  switch (state.state) {
    case 'BELUM_DIBUKA': return { text: 'Belum dibuka', tone: 'neutral', pulse: true }
    case 'TEPAT_WAKTU': return { text: 'Belum absen', tone: 'pending', pulse: true }
    case 'TERLAMBAT': return { text: 'Belum absen · Terlambat', tone: 'late', pulse: true }
    case 'DITUTUP': return { text: 'Ditutup', tone: 'neutral', pulse: false }
    case 'LIBUR': return { text: 'Hari libur', tone: 'neutral', pulse: false }
    case 'SUDAH_ABSEN': return state.record.status === 'HADIR'
      ? { text: 'Sudah absen · Tepat waktu', tone: 'done', pulse: false }
      : { text: 'Sudah absen · Terlambat', tone: 'late', pulse: false }
  }
}

export interface ClockFigure { value: string; note: string; dateTime?: string }

// The contextual main figure: time left before the cutoff, minutes late, the recorded check-in
// time, or why there is nothing to do. Minutes round up like 06 ("1 menit" in the last minute).
export function figureFor(state: AttendanceState | undefined, nowMs: number | null, status?: ClockStatus): ClockFigure {
  if (status?.error || !state) return { value: '—', note: status?.error ? 'Status absensi belum tersedia' : 'Menunggu waktu server…' }
  const now = nowMs ?? instantMs(state.serverNow)
  switch (state.state) {
    case 'TEPAT_WAKTU': {
      const minutes = Math.max(1, Math.ceil((instantMs(state.cutoffAt) - wholeSecond(now)) / 60000))
      return { value: `${minutes} menit`, note: `lagi sebelum batas ${scheduleTexts.cutoff}` }
    }
    case 'TERLAMBAT': return { value: `${state.lateMinutes} menit`, note: `lewat dari batas ${scheduleTexts.cutoff}` }
    case 'SUDAH_ABSEN': return {
      value: formatWibTime(state.record.checkedInAt, { seconds: false }), dateTime: state.record.checkedInAt,
      note: state.record.status === 'HADIR' ? 'Masuk tepat waktu' : lateLabel(state.record.lateMinutes),
    }
    case 'DITUTUP': return { value: 'Ditutup', note: `absensi ditutup pukul ${scheduleTexts.closes} WIB` }
    case 'BELUM_DIBUKA': return { value: `Dibuka ${scheduleTexts.opens}`, note: `dalam ${formatCountdown(instantMs(state.opensAt) - wholeSecond(now))}` }
    case 'LIBUR': return { value: 'Hari libur', note: 'tidak ada jadwal absensi hari ini' }
  }
}

export interface RailProgress {
  fraction: number  // now between opens (0) and closes (1)
  cutoff: number    // position of the cutoff on the same scale
  closed: boolean   // outside opening hours or LIBUR: no "now" marker
}

// 06 rail: proportional from opens to closes. The fill never runs past the on-time window, so
// the rail is never shown full after closing time.
export function railProgress(state: StateName | undefined, nowMs: number): RailProgress {
  const now = wibParts(new Date(nowMs).toISOString()).seconds
  const span = CLOSE - OPEN
  return {
    fraction: clamp01((now - OPEN) / span),
    cutoff: (CUTOFF - OPEN) / span,
    closed: state === 'LIBUR' || now < OPEN || now >= CLOSE,
  }
}

export const railPoints = [
  { key: 'open', time: scheduleTexts.opens, label: 'Buka' },
  { key: 'cutoff', time: scheduleTexts.cutoff, label: 'Batas' },
  { key: 'close', time: scheduleTexts.closes, label: 'Tutup' },
] as const

export function railLabel(state: StateName | undefined, nowMs: number): string {
  const progress = railProgress(state, nowMs)
  const now = progress.closed ? '' : `Sekarang ${formatWibTime(nowMs, { seconds: false })} WIB. `
  return `${now}Absensi dibuka ${scheduleTexts.opens}, batas tepat waktu ${scheduleTexts.cutoff}, ditutup ${scheduleTexts.closes} WIB.`
}
