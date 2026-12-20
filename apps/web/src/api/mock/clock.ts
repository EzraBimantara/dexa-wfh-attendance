import type { DemoScenario, Instant } from '../../types'
import { instantMs } from '../../lib/date-time/wib'

export interface ServerClock { now(): Instant }
export interface ClockSources { wallNow: () => number; monotonicNow: () => number }

const anchors: Record<Exclude<DemoScenario, 'REAL'>, Instant> = {
  BEFORE_OPEN: '2026-12-18T05:30:00+07:00',
  ON_TIME: '2026-12-18T07:30:00+07:00',
  LATE: '2026-12-18T08:12:00+07:00',
  CLOSED: '2026-12-18T17:30:00+07:00',
  WEEKEND: '2026-12-19T07:30:00+07:00',
}

export function createClock(scenario: DemoScenario, sources: ClockSources = {
  wallNow: Date.now, monotonicNow: () => performance.now(),
}, notBefore?: Instant): ServerClock {
  // Only the adapter samples the system clock. UI consumes serverNow.
  const anchor = scenario === 'REAL' ? sources.wallNow() : instantMs(anchors[scenario])
  // A preset never restarts before a check-in already stored in its dataset (after a reload
  // or when switching back), so state, calendar and submit agree. Fresh seeds keep the anchor.
  const epoch = scenario === 'REAL' || !notBefore ? anchor : Math.max(anchor, instantMs(notBefore))
  const start = sources.monotonicNow()
  return { now: () => new Date(epoch + Math.max(0, sources.monotonicNow() - start)).toISOString() }
}
