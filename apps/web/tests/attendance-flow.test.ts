// Adversarial tests for the framework-free S2 attendance helpers:
// - features/attendance/clock-sync.ts: live server time (serverNow + monotonic delta, never the
//   device clock), refetch boundaries, the seven-working-day window and month helpers;
// - features/attendance/submit-flow.ts: idempotency keys per payload and the classification of
//   every submit outcome (Dexa-WFH-S2-Prompt.md §4 and "Konsistensi dan retry").
// Time is always injected; nothing here depends on the machine clock or time zone.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { ApiError } from '../src/api/errors'
import { idempotencyKeySchema } from '../src/api/attendance-schema'
import {
  anchorFrom, isMonth, lastWorkdays, liveMs, monthOf, monthsFor, nextBoundaryMs, pickDays, shiftMonth, toInstant,
} from '../src/features/attendance/clock-sync'
import { createKeyManager, newIdempotencyKey, settleSubmit, submitMessages } from '../src/features/attendance/submit-flow'
import type { SubmitOutcome } from '../src/features/attendance/submit-flow'
import { attendanceRules } from '../src/lib/attendance/rules'
import { instantMs } from '../src/lib/date-time/wib'
import type { AttendanceDay, AttendanceLocation, AttendanceRecord, AttendanceState, Instant, LocalDate } from '../src/types'

// ---------------------------------------------------------------------------------------------
// Fixtures

const FRIDAY = '2026-12-18'
const wib = (date: LocalDate, time: string): Instant => `${date}T${time}+07:00`
const wibMs = (date: LocalDate, time: string): number => instantMs(wib(date, time))
const HOUR = 3_600_000
const DAY = 24 * HOUR
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

const ON_TIME_RECORD: AttendanceRecord = {
  id: `EMP-001:${FRIDAY}`, employeeId: 'EMP-001', date: FRIDAY, checkedInAt: wib(FRIDAY, '07:30:03'),
  locationLabel: 'Lokasi perangkat · akurasi ±18 m', status: 'HADIR', lateMinutes: 0,
}
const LATE_RECORD: AttendanceRecord = {
  id: `EMP-001:${FRIDAY}`, employeeId: 'EMP-001', date: FRIDAY, checkedInAt: wib(FRIDAY, '08:12:30'),
  locationLabel: 'Lokasi simulasi (Surabaya)', status: 'TERLAMBAT', lateMinutes: 12,
}
const recorded = (record: AttendanceRecord): AttendanceState =>
  ({ serverNow: wib(FRIDAY, '08:12:40'), date: FRIDAY, state: 'SUDAH_ABSEN', canSubmit: false, record })
const OPEN: AttendanceState = { serverNow: wib(FRIDAY, '07:30:05'), date: FRIDAY, state: 'TEPAT_WAKTU', canSubmit: true, cutoffAt: wib(FRIDAY, '08:00:00') }
const CLOSED: AttendanceState = { serverNow: wib(FRIDAY, '17:00:02'), date: FRIDAY, state: 'DITUTUP', canSubmit: false }

const LOCATION: AttendanceLocation = { latitude: -6.2001234, longitude: 106.8165432, accuracyMeters: 18, capturedAt: wib(FRIDAY, '07:29:50') }

// Runs `run` with a device clock (Date.now, new Date(), Date()) that reports `deviceMs` and
// counts every read. Module code resolves the global Date at call time, so it sees the stub.
function withDeviceClock<T>(deviceMs: number, run: () => T): { result: T; reads: number } {
  const RealDate = globalThis.Date
  let reads = 0
  globalThis.Date = new Proxy(RealDate, {
    construct(target, args, newTarget) {
      if (args.length === 0) { reads++; return Reflect.construct(target, [deviceMs], newTarget) as object }
      return Reflect.construct(target, args, newTarget) as object
    },
    apply() { reads++; return new RealDate(deviceMs).toString() },
    get(target, property, receiver) {
      if (property === 'now') return () => { reads++; return deviceMs }
      return Reflect.get(target, property, receiver) as unknown
    },
  })
  try {
    const result = run()
    return { result, reads }
  } finally { globalThis.Date = RealDate }
}

// Replaces globalThis.crypto for the duration of `run`.
function withCrypto<T>(replacement: unknown, run: () => T): T {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
  Object.defineProperty(globalThis, 'crypto', { configurable: true, writable: true, value: replacement })
  try { return run() } finally {
    if (original) Object.defineProperty(globalThis, 'crypto', original)
    else Reflect.deleteProperty(globalThis, 'crypto')
  }
}

// ---------------------------------------------------------------------------------------------
// clock-sync: live server time

describe('clock-sync: live server time', () => {
  test('anchorFrom parses serverNow with its offset; toInstant round-trips epoch milliseconds', () => {
    const anchor = anchorFrom(wib(FRIDAY, '07:30:00'), 1234.5)
    assert.deepEqual(anchor, { serverMs: Date.UTC(2026, 11, 18, 0, 30, 0), monotonicMs: 1234.5 })
    assert.equal(anchorFrom('2026-12-18T00:30:00Z', 0).serverMs, anchor.serverMs)
    assert.equal(anchorFrom('2026-12-18T00:30:00.000Z', 0).serverMs, anchor.serverMs)
    assert.equal(toInstant(anchor.serverMs), '2026-12-18T00:30:00.000Z')
    assert.equal(instantMs(toInstant(anchor.serverMs + 999)), anchor.serverMs + 999)
    // A fractional live time (performance.now) is truncated to the millisecond, never rounded up.
    assert.equal(toInstant(anchor.serverMs + 999.9), '2026-12-18T00:30:00.999Z')
    assert.throws(() => anchorFrom('2026-12-18 07:30:00', 0), RangeError)
    assert.throws(() => anchorFrom('2026-12-18T07:30:00', 0), RangeError, 'an instant without offset is refused')
  })

  test('liveMs is the anchor plus elapsed monotonic time, whatever the device clock says', () => {
    const anchor = anchorFrom(wib(FRIDAY, '07:59:59'), 10_000)
    const states = (monotonic: number) => attendanceRules.getAttendanceState(toInstant(liveMs(anchor, monotonic)), null)
    for (const device of [Date.UTC(2001, 0, 1), Date.UTC(2031, 5, 1, 12), 0]) {
      const { result, reads } = withDeviceClock(device, () => ({
        times: [10_000, 10_500.5, 11_000, 12_000, 10_000 + 9 * HOUR].map(monotonic => liveMs(anchor, monotonic)),
        // The prediction crosses 08:00:01 from the monotonic clock alone.
        states: [states(10_000), states(11_000), states(12_000)].map(state => state.state),
        late: states(12_000),
        boundary: nextBoundaryMs(liveMs(anchor, 10_000)),
        fresh: anchorFrom(wib(FRIDAY, '07:59:59'), 10_000),
      }))
      assert.equal(reads, 0, 'the device clock is never read')
      assert.deepEqual(result.times, [anchor.serverMs, anchor.serverMs + 500.5, anchor.serverMs + 1000, anchor.serverMs + 2000, anchor.serverMs + 9 * HOUR])
      assert.deepEqual(result.states, ['TEPAT_WAKTU', 'TEPAT_WAKTU', 'TERLAMBAT'])
      assert.equal(result.late.state === 'TERLAMBAT' && result.late.lateMinutes, 1)
      assert.equal(result.boundary, wibMs(FRIDAY, '08:00:01'))
      assert.deepEqual(result.fresh, anchor)
    }
  })

  test('liveMs ignores performance.now and Date.now entirely; only its arguments count', () => {
    const anchor = anchorFrom(wib(FRIDAY, '16:59:59'), 500)
    const originalNow = Date.now
    Object.defineProperty(performance, 'now', { configurable: true, value: () => 9e12 })
    Date.now = () => 0
    try {
      assert.equal(liveMs(anchor, 1500), wibMs(FRIDAY, '17:00:00'))
      assert.equal(attendanceRules.getAttendanceState(toInstant(liveMs(anchor, 1500)), null).state, 'DITUTUP')
    } finally {
      Reflect.deleteProperty(performance, 'now')
      Date.now = originalNow
    }
    assert.equal(typeof performance.now(), 'number', 'performance.now restored')
  })

  test('a monotonic reading older than the anchor never moves time before the last serverNow', () => {
    const anchor = anchorFrom(wib(FRIDAY, '08:00:00'), 5_000)
    assert.equal(liveMs(anchor, 4_999), anchor.serverMs)
    assert.equal(liveMs(anchor, 0), anchor.serverMs)
    assert.equal(liveMs(anchor, -1e9), anchor.serverMs)
    // A resync replaces the anchor: the new serverNow wins even if it is earlier than predicted.
    const resynced = anchorFrom(wib(FRIDAY, '07:59:58'), 6_000)
    assert.equal(liveMs(resynced, 6_000), wibMs(FRIDAY, '07:59:58'))
  })
})

// ---------------------------------------------------------------------------------------------
// clock-sync: refetch boundaries

describe('clock-sync: nextBoundaryMs', () => {
  test('06:00:00 opens, 08:00:01 starts late, 17:00:00 closes, WIB midnight changes the date', () => {
    const cases: readonly (readonly [string, Instant])[] = [
      ['00:00:00', wib(FRIDAY, '06:00:00')],
      ['05:59:59.999', wib(FRIDAY, '06:00:00')],
      ['06:00:00', wib(FRIDAY, '08:00:01')],
      ['07:59:59', wib(FRIDAY, '08:00:01')],
      ['08:00:00', wib(FRIDAY, '08:00:01')],
      ['08:00:00.500', wib(FRIDAY, '08:00:01')],
      ['08:00:01', wib(FRIDAY, '17:00:00')],
      ['16:59:59', wib(FRIDAY, '17:00:00')],
      ['16:59:59.999', wib(FRIDAY, '17:00:00')],
      ['17:00:00', wib('2026-12-19', '00:00:00')],
      ['23:59:59', wib('2026-12-19', '00:00:00')],
      ['23:59:59.999', wib('2026-12-19', '00:00:00')],
    ]
    for (const [time, expected] of cases) {
      assert.equal(nextBoundaryMs(instantMs(wib(FRIDAY, time))), instantMs(expected), time)
    }
    // Fractional live times (serverMs + performance.now delta) work too.
    assert.equal(nextBoundaryMs(wibMs(FRIDAY, '08:00:00') + 999.75), wibMs(FRIDAY, '08:00:01'))
  })

  test('uses the WIB date, not the UTC date, across month and year ends', () => {
    // 23:59:59 WIB is 16:59:59 UTC on the same date; 05:59:59 WIB is 22:59:59 UTC the day before.
    assert.equal(nextBoundaryMs(Date.UTC(2026, 11, 18, 16, 59, 59)), Date.UTC(2026, 11, 18, 17, 0, 0))
    assert.equal(nextBoundaryMs(Date.UTC(2026, 11, 17, 22, 59, 59)), Date.UTC(2026, 11, 17, 23, 0, 0))
    assert.equal(nextBoundaryMs(wibMs('2026-12-31', '23:59:59')), wibMs('2027-01-01', '00:00:00'))
    assert.equal(nextBoundaryMs(wibMs('2026-11-30', '17:00:00')), wibMs('2026-12-01', '00:00:00'))
    assert.equal(nextBoundaryMs(wibMs('2028-02-28', '17:30:00')), wibMs('2028-02-29', '00:00:00'))
  })

  test('the state and every calendar day stay unchanged between now and the next boundary', () => {
    const watched: readonly LocalDate[] = ['2026-12-17', FRIDAY, '2026-12-19', '2026-12-21', '2026-12-22']
    const observe = (ms: number, record: AttendanceRecord | null) => {
      const now = toInstant(ms)
      const state = attendanceRules.getAttendanceState(now, record)
      const days = watched.map(date => {
        const day = attendanceRules.classifyDay({ date, serverNow: now, eligible: true, record: record?.date === date ? record : null })
        return day.kind === 'UNRECORDED' ? day.status : day.kind
      })
      return [state.date, state.state, ...days].join(' ')
    }
    const samples: number[] = []
    // Thursday 00:00 to Tuesday 24:00 WIB in 7 min 13.7 s steps, plus every boundary ± 1 ms.
    for (let ms = wibMs('2026-12-17', '00:00:00'); ms < wibMs('2026-12-23', '00:00:00'); ms += 433_700) samples.push(ms)
    for (const date of ['2026-12-17', FRIDAY, '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22']) {
      for (const time of ['00:00:00', '06:00:00', '08:00:00', '08:00:01', '17:00:00']) {
        const at = wibMs(date, time)
        samples.push(at - 1, at, at + 1, at + 999)
      }
    }
    for (const record of [null, ON_TIME_RECORD, LATE_RECORD]) {
      for (const ms of samples) {
        // The server only returns a record once serverNow has reached its check-in time.
        if (record && ms < instantMs(record.checkedInAt)) continue
        const boundary = nextBoundaryMs(ms)
        assert.ok(boundary > ms && boundary - ms <= DAY, `boundary after ${toInstant(ms)}`)
        assert.equal(observe(boundary - 1, record), observe(ms, record), `changed before the boundary after ${toInstant(ms)}`)
      }
    }
    // On a working day every boundary is a real change, so no refetch is wasted.
    for (const date of ['2026-12-17', FRIDAY, '2026-12-21', '2026-12-22']) {
      for (const time of ['06:00:00', '08:00:01', '17:00:00']) {
        const at = wibMs(date, time)
        assert.equal(nextBoundaryMs(at - 1), at)
        assert.notEqual(observe(at, null), observe(at - 1, null), `${date} ${time}`)
      }
    }
  })
})

// ---------------------------------------------------------------------------------------------
// clock-sync: working days and months

describe('clock-sync: working-day window and months', () => {
  test('lastWorkdays: seven working days up to today, oldest first, weekends skipped', () => {
    // Wednesday: crosses one weekend.
    assert.deepEqual(lastWorkdays('2026-12-16'), ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16'])
    // Monday: today plus the previous week back to Friday.
    assert.deepEqual(lastWorkdays('2026-12-14'), ['2026-12-04', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14'])
    // Friday 18 Dec: "10 Des – 18 Des" (DECISIONS 15).
    assert.deepEqual(lastWorkdays(FRIDAY), ['2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'])
  })

  test('lastWorkdays on a Saturday or Sunday ends on the previous Friday', () => {
    const toFriday = ['2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']
    assert.deepEqual(lastWorkdays('2026-12-19'), toFriday)
    assert.deepEqual(lastWorkdays('2026-12-20'), toFriday)
    assert.deepEqual(lastWorkdays('2026-12-20', 1), [FRIDAY])
  })

  test('lastWorkdays crosses a month and a year boundary (2027-01-04) and leap days', () => {
    assert.deepEqual(lastWorkdays('2027-01-04'), ['2026-12-25', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-04'])
    assert.deepEqual(lastWorkdays('2028-03-01'), ['2028-02-22', '2028-02-23', '2028-02-24', '2028-02-25', '2028-02-28', '2028-02-29', '2028-03-01'])
  })

  test('lastWorkdays never returns weekends or future dates and rejects invalid dates', () => {
    for (let offset = 0; offset < 21; offset++) {
      const today = new Date(Date.UTC(2026, 11, 7 + offset)).toISOString().slice(0, 10)
      const days = lastWorkdays(today)
      assert.equal(days.length, 7, today)
      assert.ok(days.every(day => day <= today && ![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay())), today)
      assert.deepEqual([...days].sort(), days, `${today}: ascending`)
    }
    assert.deepEqual(lastWorkdays(FRIDAY, 0), [])
    assert.throws(() => lastWorkdays('2026-02-30'), RangeError)
    assert.throws(() => lastWorkdays('18-12-2026'), RangeError)
  })

  test('monthsFor lists each month once, ascending, regardless of input order', () => {
    assert.deepEqual(monthsFor(lastWorkdays('2027-01-04')), ['2026-12', '2027-01'])
    assert.deepEqual(monthsFor(lastWorkdays(FRIDAY)), ['2026-12'])
    assert.deepEqual(monthsFor(['2027-01-04', '2026-12-31', '2027-01-01', '2026-12-30']), ['2026-12', '2027-01'])
    assert.deepEqual(monthsFor(['2027-02-01', '2026-11-30', '2026-12-01']), ['2026-11', '2026-12', '2027-02'])
    assert.deepEqual(monthsFor([]), [])
    assert.throws(() => monthsFor([FRIDAY, '2026-12-32']), RangeError)
  })

  test('monthOf and isMonth accept only real YYYY-MM months', () => {
    assert.equal(monthOf(FRIDAY), '2026-12')
    assert.equal(monthOf('2027-01-04'), '2027-01')
    assert.throws(() => monthOf('2026-13-01'), RangeError)
    for (const month of ['2026-12', '2027-01', '1970-01', '9999-12']) assert.equal(isMonth(month), true, month)
    for (const value of ['2026-13', '2026-00', '2026-1', '2026-012', '26-12', '2026/12', '2026-12-01', ' 2026-12', '2026-12 ',
      '2026-12\n', '1969-12', '', '２０２６-12', null, undefined, 202612, ['2026-12'], { month: '2026-12' }]) {
      assert.equal(isMonth(value), false, JSON.stringify(value))
    }
  })

  test('shiftMonth moves across years and refuses invalid input', () => {
    assert.equal(shiftMonth('2026-12', 1), '2027-01')
    assert.equal(shiftMonth('2027-01', -1), '2026-12')
    assert.equal(shiftMonth('2026-12', 0), '2026-12')
    assert.equal(shiftMonth('2026-12', -11), '2026-01')
    assert.equal(shiftMonth('2026-12', 12), '2027-12')
    assert.equal(shiftMonth('2026-01', -13), '2024-12')
    assert.equal(shiftMonth('2026-05', 24), '2028-05')
    for (const month of ['2026-13', '2026-00', '2026-1', '26-12', '2026/12', '', '2026-12-01', '1969-12']) {
      assert.throws(() => shiftMonth(month, 1), RangeError, month)
    }
    for (const delta of [0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(() => shiftMonth('2026-12', delta), RangeError, String(delta))
    }
  })

  test('shiftMonth only returns months that isMonth accepts', () => {
    for (let delta = -24; delta <= 24; delta++) assert.equal(isMonth(shiftMonth('2026-12', delta)), true, String(delta))
    // Leaving the valid range throws instead of returning "1969-12" or "10000-01".
    assert.throws(() => shiftMonth('1970-01', -1), RangeError)
    assert.throws(() => shiftMonth('9999-12', 1), RangeError)
    assert.throws(() => shiftMonth('2026-12', -1_000_000), RangeError)
  })

  test('pickDays follows the requested order and leaves dates of unloaded months undefined', () => {
    const dayOf = (date: LocalDate): AttendanceDay => ({ date, kind: 'UNRECORDED', status: 'TANPA_CATATAN' })
    const december = Array.from({ length: 31 }, (_, index) => dayOf(`2026-12-${String(index + 1).padStart(2, '0')}`))
    const january = Array.from({ length: 31 }, (_, index) => dayOf(`2027-01-${String(index + 1).padStart(2, '0')}`))
    const window = lastWorkdays('2027-01-04')
    // January still loading: its two dates are undefined, December's are the loaded objects.
    const loading = pickDays(window, [december, undefined])
    assert.deepEqual(loading.map(day => day?.date), ['2026-12-25', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', undefined, undefined])
    assert.equal(loading[0], december[24])
    // Both loaded, in either source order: every date resolves, in the order requested.
    for (const sources of [[december, january], [january, december]]) {
      assert.deepEqual(pickDays(window, sources).map(day => day?.date), window)
    }
    assert.deepEqual(pickDays([...window].reverse(), [december, january]).map(day => day?.date), [...window].reverse())
    assert.deepEqual(pickDays(window, []), new Array(7).fill(undefined))
    assert.deepEqual(pickDays(window, [undefined, undefined]), new Array(7).fill(undefined))
    assert.deepEqual(pickDays([], [december]), [])
  })
})

// ---------------------------------------------------------------------------------------------
// submit-flow: idempotency keys

describe('submit-flow: idempotency keys', () => {
  test('the same photo and location objects keep their key; changing either renews it', () => {
    let generated = 0
    const keys = createKeyManager(() => `key-${++generated}`)
    const photo = new File([Uint8Array.from([0xff, 0xd8, 0xff])], 'kamera.jpg', { type: 'image/jpeg' })
    assert.equal(keys.keyFor(photo, LOCATION), 'key-1')
    assert.equal(keys.keyFor(photo, LOCATION), 'key-1', 'retry of the identical payload')
    assert.equal(keys.keyFor(photo, LOCATION), 'key-1')
    assert.equal(generated, 1)
    // A retaken photo with identical bytes is still a new payload object.
    const retaken = new File([Uint8Array.from([0xff, 0xd8, 0xff])], 'kamera.jpg', { type: 'image/jpeg' })
    assert.equal(keys.keyFor(retaken, LOCATION), 'key-2')
    // "Perbarui" yields a new location object, even with the same coordinates.
    const refreshed = { ...LOCATION }
    assert.equal(keys.keyFor(retaken, refreshed), 'key-3')
    assert.equal(keys.keyFor(retaken, refreshed), 'key-3')
    // Only the latest payload is remembered: going back to the old photo is a new attempt.
    assert.equal(keys.keyFor(photo, refreshed), 'key-4')
    assert.equal(generated, 4)
  })

  test('clear() drops the key, so even the same objects start a new attempt', () => {
    let generated = 0
    const keys = createKeyManager(() => `key-${++generated}`)
    const photo = new Blob([Uint8Array.from([1])])
    assert.equal(keys.keyFor(photo, LOCATION), 'key-1')
    keys.clear()
    assert.equal(keys.keyFor(photo, LOCATION), 'key-2')
    keys.clear()
    keys.clear()
    assert.equal(keys.keyFor(photo, LOCATION), 'key-3')
    // Two managers (two dialogs) never share a key.
    const other = createKeyManager(() => `other-${++generated}`)
    assert.equal(other.keyFor(photo, LOCATION), 'other-4')
    assert.equal(keys.keyFor(photo, LOCATION), 'key-3')
  })

  test('the default generator yields UUID v4 keys accepted by the submit schema', () => {
    const keys = createKeyManager()
    const photo = new Blob([Uint8Array.from([1])])
    const first = keys.keyFor(photo, LOCATION)
    assert.match(first, UUID_V4)
    assert.equal(keys.keyFor(photo, LOCATION), first)
    assert.notEqual(keys.keyFor(photo, { ...LOCATION }), first)
  })

  test('newIdempotencyKey uses crypto.randomUUID, called on crypto itself', () => {
    const generated = new Set(Array.from({ length: 200 }, () => newIdempotencyKey()))
    assert.equal(generated.size, 200)
    for (const key of generated) {
      assert.match(key, UUID_V4)
      assert.equal(idempotencyKeySchema.safeParse(key).success, true)
    }
    // In browsers an unbound randomUUID throws "Illegal invocation"; it must be called on crypto.
    let bound = false
    const fake = {
      randomUUID(): string { bound = this === fake; return 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' },
      getRandomValues(): never { throw new Error('not needed') },
    }
    assert.equal(withCrypto(fake, () => newIdempotencyKey()), 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee')
    assert.equal(bound, true)
  })

  test('without randomUUID (insecure origin) getRandomValues builds a version 4, RFC 4122 variant UUID', () => {
    const filled = (byte: (index: number) => number) => ({
      getRandomValues(array: Uint8Array) { array.forEach((_, index) => { array[index] = byte(index) }); return array },
    })
    assert.equal(withCrypto(filled(() => 0), newIdempotencyKey), '00000000-0000-4000-8000-000000000000')
    assert.equal(withCrypto(filled(() => 0xff), newIdempotencyKey), 'ffffffff-ffff-4fff-bfff-ffffffffffff')
    assert.equal(withCrypto(filled(index => index), newIdempotencyKey), '00010203-0405-4607-8809-0a0b0c0d0e0f')
    assert.equal(withCrypto(filled(index => 0xa0 + index), newIdempotencyKey), 'a0a1a2a3-a4a5-46a7-a8a9-aaabacadaeaf')
    // The real getRandomValues with randomUUID hidden, as on an http:// LAN address.
    const webCrypto = globalThis.crypto
    Object.defineProperty(webCrypto, 'randomUUID', { configurable: true, value: undefined })
    try {
      assert.equal(typeof webCrypto.randomUUID, 'undefined')
      const keys = new Set(Array.from({ length: 200 }, () => newIdempotencyKey()))
      assert.equal(keys.size, 200)
      for (const key of keys) {
        assert.match(key, UUID_V4)
        assert.equal(idempotencyKeySchema.safeParse(key).success, true, key)
      }
    } finally { Reflect.deleteProperty(webCrypto, 'randomUUID') }
    assert.equal(typeof globalThis.crypto.randomUUID, 'function', 'randomUUID restored')
  })
})

// ---------------------------------------------------------------------------------------------
// submit-flow: settleSubmit

type ResyncResult = AttendanceState | null | Error

// One attempt that fails with `failure` (or succeeds with a record), with a counting resync.
interface Settled { outcome: SubmitOutcome; attempts: number; resyncs: number }
async function settle(failure: unknown, resyncResult: ResyncResult = null, success?: AttendanceRecord): Promise<Settled> {
  let attempts = 0
  let resyncs = 0
  const outcome = await settleSubmit(
    async () => {
      attempts++
      if (success) return success
      throw failure
    },
    async () => {
      resyncs++
      if (resyncResult instanceof Error) throw resyncResult
      return resyncResult
    },
  )
  return { outcome, attempts, resyncs }
}

const apiError = (status: number, code: string, message: string, fields?: Record<string, readonly string[]>) =>
  new ApiError(status, code, message, fields)

describe('submit-flow: settleSubmit', () => {
  test('success returns the committed record without a resync', async () => {
    const { outcome, attempts, resyncs } = await settle(null, recorded(LATE_RECORD), ON_TIME_RECORD)
    assert.deepEqual(outcome, { kind: 'success', record: ON_TIME_RECORD, recovered: false })
    assert.equal(outcome.kind === 'success' && outcome.record, ON_TIME_RECORD)
    assert.deepEqual([attempts, resyncs], [1, 0])
  })

  test('401 -> unauthenticated and 403 -> forbidden, without a resync', async () => {
    const unauthenticated = await settle(apiError(401, 'UNAUTHENTICATED', 'Silakan masuk terlebih dahulu.'), recorded(ON_TIME_RECORD))
    assert.deepEqual(unauthenticated.outcome, { kind: 'unauthenticated' })
    assert.equal(unauthenticated.resyncs, 0)
    const forbidden = await settle(apiError(403, 'FORBIDDEN', 'Akses tidak diizinkan.'), recorded(ON_TIME_RECORD))
    assert.deepEqual(forbidden.outcome, { kind: 'forbidden', message: submitMessages.forbidden })
    assert.equal(forbidden.resyncs, 0)
  })

  test('413 -> invalid with the message on the photo field', async () => {
    const message = 'Ukuran foto maksimal 5 MB.'
    const variants: readonly (Record<string, readonly string[]> | undefined)[] = [undefined, { photo: [message] }, {}]
    for (const fields of variants) {
      const { outcome, resyncs } = await settle(apiError(413, 'PHOTO_TOO_LARGE', message, fields))
      assert.deepEqual(outcome, { kind: 'invalid', message, fields: { photo: message } })
      assert.equal(resyncs, 0)
    }
  })

  test('422 VALIDATION_ERROR -> invalid, mapping photo and location.* to the two fields', async () => {
    const { outcome, resyncs } = await settle(apiError(422, 'VALIDATION_ERROR', 'Data absensi belum valid.', {
      idempotencyKey: ['Idempotency key tidak valid.'],
      'location.latitude': ['Latitude harus antara -90 dan 90.'],
      'location.accuracyMeters': ['Akurasi lokasi tidak boleh negatif.'],
      photo: ['Foto wajib diisi.', 'second message'],
    }))
    assert.deepEqual(outcome, { kind: 'invalid', message: submitMessages.invalid,
      fields: { photo: 'Foto wajib diisi.', location: 'Latitude harus antara -90 dan 90.' } })
    assert.equal(resyncs, 0)
    // A missing location object is reported on "location"; empty message lists are skipped.
    assert.deepEqual((await settle(apiError(422, 'VALIDATION_ERROR', 'x', { 'location.capturedAt': [], location: ['Lokasi wajib diisi.'] }))).outcome,
      { kind: 'invalid', message: submitMessages.invalid, fields: { location: 'Lokasi wajib diisi.' } })
    // Only "location" and "location.*" are location errors; look-alikes are not mapped.
    assert.deepEqual((await settle(apiError(422, 'VALIDATION_ERROR', 'x', { locationLabel: ['x'], photos: ['y'], 'photo.size': ['z'] }))).outcome,
      { kind: 'invalid', message: submitMessages.invalid, fields: {} })
    // The mock's photo content check (wrong type, unreadable) uses its own 422 code.
    assert.deepEqual((await settle(apiError(422, 'INVALID_PHOTO', 'Gunakan foto berformat JPG atau PNG.', { photo: ['Gunakan foto berformat JPG atau PNG.'] }))).outcome,
      { kind: 'invalid', message: submitMessages.invalid, fields: { photo: 'Gunakan foto berformat JPG atau PNG.' } })
    assert.deepEqual((await settle(apiError(422, 'VALIDATION_ERROR', 'x'))).outcome, { kind: 'invalid', message: submitMessages.invalid, fields: {} })
  })

  test('422 ATTENDANCE_WINDOW_CLOSED and NOT_ELIGIBLE -> closed with the server message', async () => {
    for (const [code, message] of [
      ['ATTENDANCE_WINDOW_CLOSED', 'Absensi hari ini sudah ditutup pukul 17.00 WIB.'],
      ['NOT_ELIGIBLE', 'Akun Anda belum terdaftar untuk absensi pada tanggal ini.'],
    ] as const) {
      const { outcome, resyncs } = await settle(apiError(422, code, message), recorded(ON_TIME_RECORD))
      assert.deepEqual(outcome, { kind: 'closed', message })
      assert.equal(resyncs, 0)
    }
  })

  test('409 with a valid SUDAH_ABSEN record on resync -> existing (that record)', async () => {
    // Typed outside the loops: an inline [ON_TIME_RECORD, LATE_RECORD] makes the loop variable's
    // type circular for tsc (narrowable references plus assertion calls in the same loop).
    const records: readonly AttendanceRecord[] = [ON_TIME_RECORD, LATE_RECORD]
    for (const code of ['ALREADY_CHECKED_IN', 'IDEMPOTENCY_KEY_REUSED', 'ATTENDANCE_CONTEXT_CHANGED']) {
      for (const record of records) {
        const { outcome, attempts, resyncs } = await settle(apiError(409, code, 'Anda sudah absen hari ini.'), recorded(record))
        assert.deepEqual(outcome, { kind: 'existing', record })
        assert.deepEqual([attempts, resyncs], [1, 1], code)
      }
    }
  })

  test('409 without a valid record -> conflict, also when the resync fails', async () => {
    const failures: readonly ResyncResult[] = [OPEN, CLOSED, null, new ApiError(500, 'X', 'x'), new TypeError('Failed to fetch'),
      // A malformed SUDAH_ABSEN without a record never counts as done.
      { ...recorded(ON_TIME_RECORD), record: undefined } as unknown as AttendanceState]
    for (const resync of failures) {
      const { outcome, resyncs } = await settle(apiError(409, 'IDEMPOTENCY_KEY_REUSED', 'Kunci sudah dipakai.'), resync)
      assert.deepEqual(outcome, { kind: 'conflict', message: submitMessages.conflict })
      assert.equal(resyncs, 1)
    }
  })

  test('network (0) or 5xx with the record found on resync -> success, recovered', async () => {
    for (const error of [apiError(0, 'NETWORK_ERROR', 'Tidak dapat terhubung.'), apiError(500, 'SIMULATED_FAILURE', 'Gangguan simulasi.'),
      apiError(500, 'STORE_WRITE_FAILED', 'x'), apiError(503, 'UNAVAILABLE', 'x'), new TypeError('Failed to fetch'), 'odd failure', undefined]) {
      const { outcome, attempts, resyncs } = await settle(error, recorded(LATE_RECORD))
      assert.deepEqual(outcome, { kind: 'success', record: LATE_RECORD, recovered: true }, String(error))
      assert.deepEqual([attempts, resyncs], [1, 1])
    }
  })

  test('network (0) or 5xx without a record -> retry; a failing resync also means retry', async () => {
    for (const error of [apiError(0, 'NETWORK_ERROR', 'x'), apiError(500, 'SIMULATED_FAILURE', 'x'), new TypeError('Failed to fetch')]) {
      for (const resync of [OPEN, CLOSED, null, new ApiError(0, 'NETWORK_ERROR', 'x'), new ApiError(500, 'SIMULATED_FAILURE', 'x')] as const) {
        const { outcome, attempts, resyncs } = await settle(error, resync)
        assert.deepEqual(outcome, { kind: 'retry', message: submitMessages.retry })
        assert.deepEqual([attempts, resyncs], [1, 1], 'the mutation itself is never retried automatically')
      }
    }
  })

  test('AbortError -> aborted without calling resync', async () => {
    const named = new Error('aborted')
    named.name = 'AbortError'
    for (const error of [new DOMException('Request dibatalkan.', 'AbortError'), named]) {
      const { outcome, attempts, resyncs } = await settle(error, recorded(ON_TIME_RECORD))
      assert.deepEqual(outcome, { kind: 'aborted' })
      assert.deepEqual([attempts, resyncs], [1, 0])
    }
  })

  test('other 4xx answers are a conflict with the server message, without a resync', async () => {
    for (const status of [400, 404, 429]) {
      const { outcome, resyncs } = await settle(apiError(status, 'X', `Pesan ${status}`), recorded(ON_TIME_RECORD))
      assert.deepEqual(outcome, { kind: 'conflict', message: `Pesan ${status}` })
      assert.equal(resyncs, 0)
    }
  })

  test('every outcome kind is reachable and nothing is logged while settling', async () => {
    const methods = ['log', 'info', 'warn', 'error', 'debug'] as const
    const original = methods.map(method => console[method])
    const logged: string[] = []
    for (const method of methods) console[method] = () => { logged.push(method) }
    const kinds = new Set<SubmitOutcome['kind']>()
    try {
      for (const [failure, resync, success] of [
        [null, null, ON_TIME_RECORD], [apiError(409, 'ALREADY_CHECKED_IN', 'x'), recorded(ON_TIME_RECORD)],
        [apiError(422, 'VALIDATION_ERROR', 'x', { photo: ['p'] })], [apiError(422, 'ATTENDANCE_WINDOW_CLOSED', 'x')],
        [apiError(409, 'IDEMPOTENCY_KEY_REUSED', 'x'), OPEN], [apiError(0, 'NETWORK_ERROR', 'x'), new Error('down')],
        [apiError(401, 'UNAUTHENTICATED', 'x')], [apiError(403, 'FORBIDDEN', 'x')], [new DOMException('x', 'AbortError')],
      ] as readonly (readonly [unknown, ResyncResult?, AttendanceRecord?])[]) {
        kinds.add((await settle(failure, resync ?? null, success)).outcome.kind)
      }
    } finally { methods.forEach((method, index) => { console[method] = original[index]! }) }
    assert.deepEqual([...kinds].sort(), ['aborted', 'closed', 'conflict', 'existing', 'forbidden', 'invalid', 'retry', 'success', 'unauthenticated'])
    assert.deepEqual(logged, [])
  })
})
