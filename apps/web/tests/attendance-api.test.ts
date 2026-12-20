// Adversarial tests for the S2 mock attendance API: attendance.state, calendar, submit,
// receipt and employees.self (Dexa-WFH-S2-Prompt.md §2 and §5, mock-api.md). Time, latency,
// randomness and storage are injected, so every interleaving below is deterministic.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { crc32, deflateSync } from 'node:zlib'
import { createMockClient } from '../src/api/mock'
import { mockCredentials } from '../src/api/mock/auth'
import { createSeed } from '../src/api/mock/seed'
import { MockStore, STORAGE_KEY } from '../src/api/mock/store'
import type { StorageNotice, StoragePort } from '../src/api/mock/store'
import type { Dataset } from '../src/api/mock/schema'
import type { ApiClient } from '../src/api/client'
import { ApiError } from '../src/api/errors'
import { DEMO_LOCATION } from '../src/api/demo-options'
import { EVIDENCE_MAX_BYTES } from '../src/lib/files/evidence'
import { instantMs, wibParts } from '../src/lib/date-time/wib'
import type {
  AttendanceDay, AttendanceLocation, AttendanceRecord, AttendanceState, AttendanceSubmitInput,
  DemoScenario, Instant, LocalDate, RequestOptions,
} from '../src/types'

// ---------------------------------------------------------------------------------------------
// Fixtures: time anchors, accounts and payloads

const THURSDAY = '2026-12-17'
const FRIDAY = '2026-12-18'
const SATURDAY = '2026-12-19'
const SUNDAY = '2026-12-20'
const MONDAY = '2026-12-21'
const at = (time: string, date: LocalDate = FRIDAY): Instant => `${date}T${time}+07:00`
const PRESET_NOW: Record<Exclude<DemoScenario, 'REAL'>, Instant> = {
  BEFORE_OPEN: at('05:30:00'), ON_TIME: at('07:30:00'), LATE: at('08:12:00'),
  CLOSED: at('17:30:00'), WEEKEND: at('07:30:00', SATURDAY),
}

const NADIA = 'EMP-001'
// Fajar Hidayat (EMP-014) has no seeded record today in any preset.
const FAJAR = 'EMP-014'
const fajarCredentials = { email: 'fajar.hidayat@dexa.example', password: mockCredentials.employee.password }

const DEVICE: AttendanceLocation = { latitude: -6.2001234, longitude: 106.8165432, accuracyMeters: 23.4, capturedAt: at('07:29:50') }
const SIMULATED: AttendanceLocation = {
  latitude: DEMO_LOCATION.latitude, longitude: DEMO_LOCATION.longitude,
  accuracyMeters: DEMO_LOCATION.accuracyMeters, capturedAt: at('07:29:55'),
}
const RECORD_KEYS = ['checkedInAt', 'date', 'employeeId', 'id', 'lateMinutes', 'locationLabel', 'status']

let keySequence = 0
// Deterministic, UUID-shaped idempotency keys (crypto.randomUUID format).
const newKey = () => `00000000-0000-4000-8000-${(++keySequence).toString(16).padStart(12, '0')}`

// ---------------------------------------------------------------------------------------------
// Synthetic image bytes

const be16 = (value: number) => [(value >>> 8) & 0xff, value & 0xff]
const be32 = (value: number) => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]
const segment = (marker: number, body: readonly number[]) => [0xff, marker, ...be16(body.length + 2), ...body]
const SOI = [0xff, 0xd8]
const EOI = [0xff, 0xd9]
const APP0 = segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, ...be16(1), ...be16(1), 0, 0])
const DQT = segment(0xdb, [0x00, ...new Array<number>(64).fill(1)])
const DHT_DC = segment(0xc4, [0x00, 1, ...new Array<number>(15).fill(0), 0x00])
const DHT_AC = segment(0xc4, [0x10, 1, ...new Array<number>(15).fill(0), 0x00])
const frame = (marker: number, width: number, height: number) => segment(marker, [8, ...be16(height), ...be16(width), 1, 1, 0x11, 0])
const baselineScan = [...segment(0xda, [1, 1, 0x00, 0, 63, 0]), 0x3f]

// A complete greyscale baseline JPEG (one 1-bit DC code and one 1-bit EOB code per block),
// or a progressive one (SOF2) whose first scan carries the DC coefficients only.
function jpeg(options: { width?: number; height?: number; progressive?: boolean } = {}): Uint8Array {
  const width = options.width ?? 8
  const height = options.height ?? 8
  if (options.progressive) {
    return Uint8Array.from([...SOI, ...APP0, ...DQT, ...frame(0xc2, width, height), ...DHT_DC,
      ...segment(0xda, [1, 1, 0x00, 0, 0, 0]), 0x7f, ...EOI])
  }
  return Uint8Array.from([...SOI, ...APP0, ...DQT, ...frame(0xc0, width, height), ...DHT_DC, ...DHT_AC, ...baselineScan, ...EOI])
}
// Cut before the frame header (SOF): structurally unreadable.
const truncatedJpeg = () => Uint8Array.from([...SOI, ...APP0, ...DQT])
// Reaches the scan without any frame header.
const scanWithoutFrame = () => Uint8Array.from([...SOI, ...APP0, ...DQT, ...DHT_DC, ...DHT_AC, ...baselineScan, ...EOI])

function pngChunk(type: string, data: Uint8Array): number[] {
  const body = Uint8Array.from([...Array.from(type, char => char.charCodeAt(0)), ...data])
  return [...be32(data.length), ...body, ...be32(crc32(body))]
}
// A complete 1×1 RGB PNG: signature, IHDR, IDAT and IEND with real CRCs.
function png(options: { width?: number; height?: number } = {}): Uint8Array {
  const header = Uint8Array.from([...be32(options.width ?? 1), ...be32(options.height ?? 1), 8, 2, 0, 0, 0])
  return Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...pngChunk('IHDR', header),
    ...pngChunk('IDAT', deflateSync(Uint8Array.from([0, 0xe1, 0x1d, 0x48]))), ...pngChunk('IEND', new Uint8Array())])
}

const file = (bytes: Uint8Array, name = 'absen.jpg', type = 'image/jpeg') => new File([bytes], name, { type })

// Every call builds new File and location objects; equal arguments give an identical payload.
function payload(options: { key?: string; photo?: File; location?: AttendanceLocation } = {}): AttendanceSubmitInput {
  return { photo: options.photo ?? file(jpeg()), location: { ...(options.location ?? DEVICE) }, idempotencyKey: options.key ?? newKey() }
}
// For inputs that break the static type on purpose.
const submitRaw = (api: ApiClient, value: unknown, opt?: RequestOptions) => api.attendance.submit(value as AttendanceSubmitInput, opt)

// ---------------------------------------------------------------------------------------------
// Harness: injected clock, random, latency gate and storage; access to the private MockStore

class MemoryStorage implements StoragePort {
  values = new Map<string, string>()
  writes = 0
  failWrites = false
  getItem(key: string) { return this.values.get(key) ?? null }
  setItem(key: string, value: string) {
    if (this.failWrites) throw new Error('QuotaExceededError')
    this.writes++
    this.values.set(key, value)
  }
}

function storageWith(scenario: DemoScenario, dataset: Dataset): MemoryStorage {
  const storage = new MemoryStorage()
  storage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, scenarios: { [scenario]: dataset } }))
  return storage
}

// Latency gate: while holding, every request waits in FIFO order until released, so requests
// and context changes can be interleaved deterministically. Like abortableDelay, a held request
// rejects with AbortError when its signal aborts (unless honorAbort is false).
function createGate() {
  const waiting: (() => void)[] = []
  let holding = false
  const abortError = () => new DOMException('Request dibatalkan.', 'AbortError')
  return {
    honorAbort: true,
    delay(_milliseconds: number, signal?: AbortSignal): Promise<void> {
      const honorAbort = this.honorAbort
      return new Promise<void>((resolve, reject) => {
        if (signal?.aborted) { reject(abortError()); return }
        if (!holding) { resolve(); return }
        const stop = () => {
          const index = waiting.indexOf(go)
          if (index >= 0) waiting.splice(index, 1)
          reject(abortError())
        }
        const go = () => { signal?.removeEventListener('abort', stop); resolve() }
        waiting.push(go)
        if (honorAbort) signal?.addEventListener('abort', stop, { once: true })
      })
    },
    hold() { holding = true },
    pass() { holding = false },
    release(index = 0) {
      const go = waiting.splice(index, 1)[0]
      assert.ok(go, `no request is held at position ${index}`)
      go()
    },
    releaseAll() { for (const go of waiting.splice(0)) go() },
    releaseReverse() { for (const go of waiting.splice(0).reverse()) go() },
    get size() { return waiting.length },
  }
}

interface Harness {
  api: ApiClient
  demo: NonNullable<ApiClient['demo']>
  store: MockStore
  storage: MemoryStorage
  gate: ReturnType<typeof createGate>
  notices: StorageNotice[]
  random: { value: number }
  advance(seconds: number): void
  advanceTo(instant: Instant): void
}

function createHarness(options: { wall?: Instant; storage?: MemoryStorage } = {}): Harness {
  const time = { wall: instantMs(options.wall ?? at('07:30:00')), monotonic: 0 }
  const random = { value: 0.5 }
  const gate = createGate()
  const storage = options.storage ?? new MemoryStorage()
  const notices: StorageNotice[] = []
  // The adapter keeps its MockStore private. Capture the instance while the client bootstraps
  // so the tests can inspect the in-memory evidence and idempotency maps.
  const captured: { store?: MockStore } = {}
  const bootstrap = MockStore.prototype.bootstrap
  MockStore.prototype.bootstrap = function (this: MockStore, scenario: DemoScenario, now: Instant): Dataset {
    captured.store ??= this
    return bootstrap.call(this, scenario, now)
  }
  let api: ApiClient
  try {
    api = createMockClient({
      dev: true, storage, notice: notice => { notices.push(notice) },
      clockSources: { wallNow: () => time.wall, monotonicNow: () => time.monotonic },
      random: () => random.value, delay: (milliseconds, signal) => gate.delay(milliseconds, signal),
    })
  } finally {
    MockStore.prototype.bootstrap = bootstrap
  }
  const store = captured.store
  assert.ok(store, 'createMockClient bootstraps through MockStore')
  const demo = api.demo
  assert.ok(demo, 'DEV mock exposes the demo controls')
  return {
    api, demo, store, storage, gate, notices, random,
    advance(seconds) { time.monotonic += seconds * 1000 },
    // REAL only: serverNow = wall time sampled at the scenario switch + monotonic delta.
    advanceTo(instant) { time.monotonic = instantMs(instant) - time.wall },
  }
}

// Nadia Putri signed in (demo quick login) in the given scenario.
async function employee(options: { scenario?: DemoScenario; wall?: Instant; storage?: MemoryStorage } = {}): Promise<Harness> {
  const h = createHarness(options)
  if (options.scenario && options.scenario !== 'ON_TIME') await h.demo.setScenario(options.scenario)
  await h.demo.login('EMPLOYEE')
  return h
}
const realEmployee = (wall: Instant) => employee({ scenario: 'REAL', wall })

// ---------------------------------------------------------------------------------------------
// Assertions

const isAbort = (error: unknown) => error instanceof Error && error.name === 'AbortError'
const describeError = (error: unknown) => error instanceof ApiError ? `ApiError ${error.status} ${error.code}`
  : error instanceof Error ? `${error.name}: ${error.message}` : `resolved/other: ${String(error)}`

// Attaches a handler immediately, so a rejection that happens while the test awaits something
// else is never reported as unhandled.
async function rejection(promise: Promise<unknown>, label = ''): Promise<unknown> {
  try { await promise } catch (error) { return error }
  return assert.fail(`${label} expected the request to be rejected`)
}

async function apiError(promise: Promise<unknown>, status: number, code?: string, fields: readonly string[] = [], label = ''): Promise<ApiError> {
  const error = await rejection(promise, label)
  assert.ok(error instanceof ApiError, `${label} expected ApiError ${status}, got ${describeError(error)}`)
  assert.equal(error.status, status, `${label} got ${describeError(error)}: ${error.message}`)
  if (code) assert.equal(error.code, code, label)
  for (const field of fields) {
    const messages = error.fields?.[field]
    assert.ok(messages?.length && messages.every(message => typeof message === 'string' && message.length > 0),
      `${label} fields.${field} missing in ${JSON.stringify(error.fields)}`)
  }
  return error
}

async function aborted(promise: Promise<unknown>, label = ''): Promise<void> {
  const error = await rejection(promise, label)
  assert.ok(isAbort(error), `${label} expected AbortError, got ${describeError(error)}`)
}

const fulfilled = <T>(results: PromiseSettledResult<T>[]) => results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
const rejected = (results: PromiseSettledResult<unknown>[]) => results.flatMap(result => result.status === 'rejected' ? [result.reason as unknown] : [])

function assertRecord(record: AttendanceRecord, expected: {
  status: 'HADIR' | 'TERLAMBAT'; lateMinutes: number; at: Instant; employeeId?: string; label?: string | null
}, message = ''): void {
  assert.deepEqual(Object.keys(record).sort(), RECORD_KEYS, `${message} record carries metadata keys only`)
  assert.ok(typeof record.id === 'string' && record.id.length > 0, message)
  assert.equal(record.employeeId, expected.employeeId ?? NADIA, message)
  assert.equal(record.date, wibParts(expected.at).date, message)
  assert.equal(instantMs(record.checkedInAt), instantMs(expected.at), `${message} checkedInAt ${record.checkedInAt}`)
  assert.equal(record.status, expected.status, message)
  assert.equal(record.lateMinutes, expected.lateMinutes, message)
  if (expected.label !== undefined) assert.equal(record.locationLabel, expected.label, message)
}

// Instants are compared as moments, independent of their ISO spelling.
function shape(state: AttendanceState): Record<string, unknown> {
  const result: Record<string, unknown> = { ...state, serverNow: instantMs(state.serverNow) }
  if (state.state === 'BELUM_DIBUKA') result.opensAt = instantMs(state.opensAt)
  if (state.state === 'TEPAT_WAKTU') result.cutoffAt = instantMs(state.cutoffAt)
  return result
}
const expected = (now: Instant, fields: Record<string, unknown>) => ({ serverNow: instantMs(now), date: wibParts(now).date, ...fields })

const EVIDENCE_KEYS = new Set(['photo', 'photoUrl', 'photoAvailable', 'blob', 'url', 'evidence', 'location', 'latitude',
  'longitude', 'accuracy', 'accuracyMeters', 'capturedAt', 'fingerprint', 'idempotencyKey'])
function assertMetadataOnly(value: unknown, path = 'response'): void {
  assert.ok(!(value instanceof Blob), `${path} is a Blob`)
  if (typeof value === 'string') { assert.ok(!/^(?:data|blob):/i.test(value), `${path} is a data/blob URL`); return }
  if (!value || typeof value !== 'object') return
  for (const [key, item] of Object.entries(value)) {
    assert.ok(!EVIDENCE_KEYS.has(key), `${path}.${key} must never reach the employee`)
    assertMetadataOnly(item, `${path}.${key}`)
  }
}
function assertNoCoordinates(value: unknown, location: AttendanceLocation, label = ''): void {
  const text = JSON.stringify(value)
  for (const raw of [String(location.latitude), String(location.longitude), location.capturedAt]) {
    assert.ok(!text.includes(raw), `${label} leaks ${raw}`)
  }
}

// ---------------------------------------------------------------------------------------------
// Data helpers

function storedDataset(storage: MemoryStorage, scenario: DemoScenario): Dataset {
  const raw = storage.getItem(STORAGE_KEY)
  assert.ok(raw, 'the mock dataset is persisted')
  const dataset = (JSON.parse(raw) as { scenarios: Partial<Record<DemoScenario, Dataset>> }).scenarios[scenario]
  assert.ok(dataset, `the ${scenario} dataset is persisted`)
  return dataset
}
const storedRecords = (storage: MemoryStorage, scenario: DemoScenario, employeeId = NADIA, date: LocalDate = FRIDAY) =>
  storedDataset(storage, scenario).records.filter(row => row.employeeId === employeeId && row.date === date)

function evidenceCount(h: Harness, scenario: DemoScenario) {
  return {
    photos: h.store.photos.get(scenario)?.size ?? 0,
    locations: h.store.locations.get(scenario)?.size ?? 0,
    keys: h.store.idempotency.get(scenario)?.size ?? 0,
  }
}
function assertNothingCommitted(h: Harness, scenario: DemoScenario = 'ON_TIME', employeeId = NADIA, date: LocalDate = FRIDAY): void {
  assert.deepEqual(storedRecords(h.storage, scenario, employeeId, date), [], `no ${employeeId} record on ${date} in ${scenario}`)
  assert.deepEqual(evidenceCount(h, scenario), { photos: 0, locations: 0, keys: 0 }, `no evidence or key kept in ${scenario}`)
}

// Calendar oracle written from mock-api.md, independent of the adapter.
function datesOf(month: string): LocalDate[] {
  const dates: LocalDate[] = []
  for (let cursor = Date.parse(`${month}-01T00:00:00Z`); new Date(cursor).toISOString().startsWith(`${month}-`); cursor += 86_400_000) {
    dates.push(new Date(cursor).toISOString().slice(0, 10))
  }
  return dates
}
const isWeekend = (date: LocalDate) => [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay())
const byDate = (days: readonly AttendanceDay[]) => new Map(days.map(day => [day.date, day]))
const today = (days: readonly AttendanceDay[]) => byDate(days).get(FRIDAY)

function expectedDay(dataset: Dataset, employeeId: string, date: LocalDate, now: Instant): AttendanceDay {
  const current = wibParts(now)
  const person = dataset.employees.find(row => row.id === employeeId)
  assert.ok(person)
  const eligible = date >= person.eligibleFrom && dataset.activeIntervals.some(interval =>
    interval.employeeId === employeeId && date >= interval.from && (interval.to === null || date < interval.to))
  const record = dataset.records.find(row => row.employeeId === employeeId && row.date === date)
  if (date > current.date) return { date, kind: 'FUTURE' }
  if (isWeekend(date)) return { date, kind: 'LIBUR' }
  if (!eligible) return { date, kind: 'INELIGIBLE' }
  if (record) return { date, kind: 'RECORDED', record }
  if (date < current.date) return { date, kind: 'UNRECORDED', status: 'TANPA_CATATAN' }
  return current.time >= '17:00:00' ? { date, kind: 'CLOSED_TODAY' } : { date, kind: 'UNRECORDED', status: 'BELUM_ABSEN' }
}

function seedWith(change: (data: Dataset) => void): Dataset {
  const data = createSeed('ON_TIME', PRESET_NOW.ON_TIME)
  change(data)
  return data
}
function nadiaOf(data: Dataset) {
  const row = data.employees.find(person => person.id === NADIA)
  assert.ok(row)
  return row
}
const dropNadiaRecords = (data: Dataset, drop: (date: LocalDate) => boolean) => {
  data.records = data.records.filter(row => row.employeeId !== NADIA || !drop(row.date))
}
const setNadiaIntervals = (data: Dataset, ranges: [LocalDate, LocalDate | null][]) => {
  data.activeIntervals = [...data.activeIntervals.filter(interval => interval.employeeId !== NADIA),
    ...ranges.map(([from, to]) => ({ employeeId: NADIA, from, to }))]
}

// A photo whose bytes are only handed over on release(): parks a submit after its latency,
// while the adapter is still reading the file, i.e. just before the commit.
class HeldBlob extends Blob {
  reading = false
  release: () => void = () => {}
  private readonly ready = new Promise<void>(resolve => { this.release = resolve })
  override async arrayBuffer(): Promise<ArrayBuffer> {
    this.reading = true
    await this.ready
    return super.arrayBuffer()
  }
}
async function until(predicate: () => boolean, label: string): Promise<void> {
  for (let turn = 0; turn < 200 && !predicate(); turn++) await new Promise(resolve => setImmediate(resolve))
  assert.ok(predicate(), `timed out waiting for ${label}`)
}

// =============================================================================================

describe('attendance.state', () => {
  test('the six presets return the documented state with exactly its union fields', async () => {
    const h = await employee({ wall: at('09:05:30', MONDAY) })
    const cases: [DemoScenario, Instant, Record<string, unknown>][] = [
      ['BEFORE_OPEN', PRESET_NOW.BEFORE_OPEN, { state: 'BELUM_DIBUKA', canSubmit: false, opensAt: instantMs(at('06:00:00')) }],
      ['ON_TIME', PRESET_NOW.ON_TIME, { state: 'TEPAT_WAKTU', canSubmit: true, cutoffAt: instantMs(at('08:00:00')) }],
      ['LATE', PRESET_NOW.LATE, { state: 'TERLAMBAT', canSubmit: true, lateMinutes: 12 }],
      ['CLOSED', PRESET_NOW.CLOSED, { state: 'DITUTUP', canSubmit: false }],
      ['WEEKEND', PRESET_NOW.WEEKEND, { state: 'LIBUR', canSubmit: false }],
      // REAL follows the injected wall clock (Monday 09:05:30 WIB), not the preset anchors.
      ['REAL', at('09:05:30', MONDAY), { state: 'TERLAMBAT', canSubmit: true, lateMinutes: 65 }],
    ]
    for (const [scenario, now, fields] of cases) {
      await h.demo.setScenario(scenario)
      assert.deepEqual(shape(await h.api.attendance.state()), expected(now, fields), scenario)
    }
  })

  test('REAL follows the injected wall clock at second-precision boundaries', async () => {
    const cases: [Instant, Record<string, unknown>][] = [
      [at('05:59:59'), { state: 'BELUM_DIBUKA', canSubmit: false, opensAt: instantMs(at('06:00:00')) }],
      [at('06:00:00'), { state: 'TEPAT_WAKTU', canSubmit: true, cutoffAt: instantMs(at('08:00:00')) }],
      [at('08:00:00'), { state: 'TEPAT_WAKTU', canSubmit: true, cutoffAt: instantMs(at('08:00:00')) }],
      [at('08:00:01'), { state: 'TERLAMBAT', canSubmit: true, lateMinutes: 1 }],
      [at('08:01:59'), { state: 'TERLAMBAT', canSubmit: true, lateMinutes: 1 }],
      [at('08:12:00'), { state: 'TERLAMBAT', canSubmit: true, lateMinutes: 12 }],
      [at('16:59:59'), { state: 'TERLAMBAT', canSubmit: true, lateMinutes: 539 }],
      [at('17:00:00'), { state: 'DITUTUP', canSubmit: false }],
      [at('07:30:00', SATURDAY), { state: 'LIBUR', canSubmit: false }],
      [at('10:00:00', SUNDAY), { state: 'LIBUR', canSubmit: false }],
    ]
    for (const [now, fields] of cases) {
      const h = await realEmployee(now)
      assert.deepEqual(shape(await h.api.attendance.state()), expected(now, fields), now)
    }
  })

  test('the running server clock crosses every boundary without a reload', async () => {
    const h = await realEmployee(at('05:59:59'))
    const steps: [Instant, AttendanceState['state']][] = [
      [at('05:59:59'), 'BELUM_DIBUKA'], [at('06:00:00'), 'TEPAT_WAKTU'], [at('08:00:00'), 'TEPAT_WAKTU'],
      [at('08:00:01'), 'TERLAMBAT'], [at('16:59:59'), 'TERLAMBAT'], [at('17:00:00'), 'DITUTUP'],
      [at('23:59:59'), 'DITUTUP'], [at('00:00:00', SATURDAY), 'LIBUR'],
    ]
    for (const [now, state] of steps) {
      h.advanceTo(now)
      const current = await h.api.attendance.state()
      assert.equal(current.state, state, now)
      assert.equal(instantMs(current.serverNow), instantMs(now), now)
      assert.equal(current.date, wibParts(now).date, now)
    }
  })

  test('SUDAH_ABSEN wins once recorded, also from 17:00:00 on and on the calendar', async () => {
    const h = await realEmployee(at('16:59:59'))
    const record = await h.api.attendance.submit(payload())
    assertRecord(record, { status: 'TERLAMBAT', lateMinutes: 539, at: at('16:59:59') })
    for (const now of [at('16:59:59'), at('17:00:00'), at('23:59:59')]) {
      h.advanceTo(now)
      assert.deepEqual(shape(await h.api.attendance.state()), expected(now, { state: 'SUDAH_ABSEN', canSubmit: false, record }), now)
      assert.deepEqual(today(await h.api.attendance.calendar('2026-12')), { date: FRIDAY, kind: 'RECORDED', record }, now)
    }
  })
})

describe('access control', () => {
  const calls = (api: ApiClient): [string, () => Promise<unknown>][] => [
    ['state', () => api.attendance.state()],
    ['calendar', () => api.attendance.calendar('2026-12')],
    ['calendar with a malformed month', () => api.attendance.calendar('bukan-bulan')],
    ['submit', () => api.attendance.submit(payload())],
    ['submit with a malformed payload', () => submitRaw(api, null)],
    ['receipt', () => api.attendance.receipt(`${NADIA}:${THURSDAY}`)],
    ['receipt of an unknown id', () => api.attendance.receipt('tidak-ada')],
    ['employees.self', () => api.employees.self()],
  ]

  test('S2 methods reject a guest with 401 and HRD with 403 before any latency, validation or lookup', async () => {
    const h = createHarness()
    h.gate.hold()
    for (const [name, call] of calls(h.api)) await apiError(call(), 401, 'UNAUTHENTICATED', [], name)
    assert.equal(h.gate.size, 0, 'a guest never waits for latency')
    h.gate.pass()
    await h.demo.login('ADMIN_HRD')
    h.gate.hold()
    for (const [name, call] of calls(h.api)) await apiError(call(), 403, 'FORBIDDEN', [], name)
    assert.equal(h.gate.size, 0, 'HRD is refused before latency')
    assertNothingCommitted(h)
  })

  test('the role is checked again after latency: a switch to HRD mid-request ends in 403', async () => {
    const h = await employee()
    h.gate.hold()
    const outcomes = calls(h.api).map(([name, call]) => apiError(call(), 403, 'FORBIDDEN', [], name))
    assert.equal(h.gate.size, outcomes.length)
    h.gate.pass()
    await h.demo.login('ADMIN_HRD')
    h.gate.releaseAll()
    await Promise.all(outcomes)
    assertNothingCommitted(h)
  })
})

describe('attendance.calendar', () => {
  test('every preset: each date of the month once, ascending, classified from the dataset', async () => {
    for (const scenario of ['BEFORE_OPEN', 'ON_TIME', 'LATE', 'CLOSED', 'WEEKEND'] as const) {
      const h = await employee({ scenario })
      const days = await h.api.attendance.calendar('2026-12')
      assert.deepEqual(days.map(day => day.date), datesOf('2026-12'), scenario)
      const dataset = storedDataset(h.storage, scenario)
      assert.deepEqual(days, datesOf('2026-12').map(date => expectedDay(dataset, NADIA, date, PRESET_NOW[scenario])), scenario)
      for (const day of days) if (day.kind === 'RECORDED') assert.equal(day.record.employeeId, NADIA, `${scenario} ${day.date}`)
    }
  })

  test('December at 07:30: period start, weekends, past gaps, today and future', async () => {
    const h = await employee()
    const days = await h.api.attendance.calendar('2026-12')
    const map = byDate(days)
    for (const date of ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']) assert.deepEqual(map.get(date), { date, kind: 'INELIGIBLE' }, date)
    for (const date of ['2026-12-05', '2026-12-06', '2026-12-12', '2026-12-13']) assert.deepEqual(map.get(date), { date, kind: 'LIBUR' }, date)
    assert.deepEqual(map.get(FRIDAY), { date: FRIDAY, kind: 'UNRECORDED', status: 'BELUM_ABSEN' })
    for (const date of datesOf('2026-12').filter(date => date > FRIDAY)) assert.deepEqual(map.get(date), { date, kind: 'FUTURE' }, date)
    const own = storedDataset(h.storage, 'ON_TIME').records.filter(row => row.employeeId === NADIA).sort((a, b) => a.date.localeCompare(b.date))
    const recorded = days.flatMap(day => day.kind === 'RECORDED' ? [day.record] : [])
    assert.deepEqual(recorded, own)
    assert.ok(recorded.some(row => row.status === 'HADIR') && recorded.some(row => row.status === 'TERLAMBAT'), 'the seed mixes on-time and late days')
    const noRecord = days.flatMap(day => day.kind === 'UNRECORDED' && day.status === 'TANPA_CATATAN' ? [day.date] : [])
    assert.ok(noRecord.length > 0, 'the seed leaves some past workdays without a record')
    for (const date of noRecord) {
      assert.ok(date >= '2026-12-05' && date < FRIDAY && !isWeekend(date) && !own.some(row => row.date === date), date)
    }
  })

  test("today: BELUM_ABSEN before 06:00 and until 16:59:59, CLOSED_TODAY from 17:00:00, RECORDED once submitted", async () => {
    const beforeOpen = await employee({ scenario: 'BEFORE_OPEN' })
    assert.deepEqual(today(await beforeOpen.api.attendance.calendar('2026-12')), { date: FRIDAY, kind: 'UNRECORDED', status: 'BELUM_ABSEN' })
    const closed = await employee({ scenario: 'CLOSED' })
    assert.deepEqual(today(await closed.api.attendance.calendar('2026-12')), { date: FRIDAY, kind: 'CLOSED_TODAY' })
    const h = await realEmployee(at('16:59:59'))
    assert.deepEqual(today(await h.api.attendance.calendar('2026-12')), { date: FRIDAY, kind: 'UNRECORDED', status: 'BELUM_ABSEN' })
    h.advanceTo(at('17:00:00'))
    // CLOSED_TODAY carries no business status and no record.
    assert.deepEqual(today(await h.api.attendance.calendar('2026-12')), { date: FRIDAY, kind: 'CLOSED_TODAY' })
    const submitted = await employee()
    const record = await submitted.api.attendance.submit(payload())
    assert.deepEqual(today(await submitted.api.attendance.calendar('2026-12')), { date: FRIDAY, kind: 'RECORDED', record })
  })

  test('outside the data period nothing is TANPA_CATATAN', async () => {
    const h = await employee()
    assert.deepEqual(await h.api.attendance.calendar('2026-11'),
      datesOf('2026-11').map(date => ({ date, kind: isWeekend(date) ? 'LIBUR' : 'INELIGIBLE' })))
    assert.deepEqual(await h.api.attendance.calendar('2027-01'), datesOf('2027-01').map(date => ({ date, kind: 'FUTURE' })))
  })

  test('eligibleFrom and the active intervals bound TANPA_CATATAN; an ineligible today cannot be submitted', async () => {
    const variants: { label: string; data: Dataset; ineligible: LocalDate[] }[] = [
      {
        label: 'eligible from 14 Dec',
        data: seedWith(data => { nadiaOf(data).eligibleFrom = '2026-12-14'; dropNadiaRecords(data, date => date < '2026-12-14') }),
        ineligible: ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'],
      },
      {
        label: 'inactive from 9 to 13 Dec',
        data: seedWith(data => {
          setNadiaIntervals(data, [['2026-12-05', '2026-12-09'], ['2026-12-14', null]])
          dropNadiaRecords(data, date => date >= '2026-12-09' && date < '2026-12-14')
        }),
        ineligible: ['2026-12-09', '2026-12-10', '2026-12-11'],
      },
      {
        label: 'interval ended on 16 Dec',
        data: seedWith(data => { setNadiaIntervals(data, [['2026-12-05', '2026-12-16']]); dropNadiaRecords(data, date => date >= '2026-12-16') }),
        ineligible: ['2026-12-16', '2026-12-17', FRIDAY],
      },
    ]
    for (const { label, data, ineligible } of variants) {
      const h = await employee({ storage: storageWith('ON_TIME', data) })
      assert.deepEqual(h.notices, [], `${label}: the crafted dataset is used as stored`)
      const days = await h.api.attendance.calendar('2026-12')
      assert.deepEqual(days, datesOf('2026-12').map(date => expectedDay(data, NADIA, date, PRESET_NOW.ON_TIME)), label)
      for (const date of ineligible) assert.deepEqual(byDate(days).get(date), { date, kind: 'INELIGIBLE' }, `${label} ${date}`)
      if (ineligible.includes(FRIDAY)) {
        await apiError(h.api.attendance.submit(payload()), 422, 'NOT_ELIGIBLE', [], label)
        assertNothingCommitted(h)
      }
    }
  })

  test('month lengths, leap years and four-digit edge years included', async () => {
    const h = await employee()
    const cases: [string, number][] = [
      ['2026-02', 28], ['2028-02', 29], ['2000-02', 29], ['2100-02', 28], ['2026-04', 30], ['2026-12', 31],
      ['0004-02', 29], ['0000-02', 29], ['9999-12', 31],
    ]
    for (const [month, length] of cases) {
      const days = await h.api.attendance.calendar(month)
      assert.equal(days.length, length, month)
      assert.deepEqual(days.map(day => day.date), datesOf(month), month)
    }
  })

  test('malformed months are 422 INVALID_MONTH with fields.month', async () => {
    const h = await employee()
    const months: unknown[] = ['2026-13', '2026-00', '2026-1', '26-12', '2026-12-01', ' 2026-12', '2026-12 ', '2026/12',
      '2026-12\n', '', '２０２６-１２', '+2026-12', 'Desember 2026', 202612, null, undefined, {}, ['2026-12']]
    for (const month of months) {
      await apiError(h.api.attendance.calendar(month as string), 422, 'INVALID_MONTH', ['month'], String(JSON.stringify(month)))
    }
  })

  test('rapid month switching: out-of-order and aborted responses never mix months', async () => {
    const h = await employee()
    const months = ['2026-10', '2026-11', '2026-12']
    h.gate.hold()
    const pending = Promise.all(months.map(month => h.api.attendance.calendar(month)))
    h.gate.releaseReverse()
    const results = await pending
    results.forEach((days, index) => assert.deepEqual(days.map(day => day.date), datesOf(months[index]!)))
    const controller = new AbortController()
    const stale = aborted(h.api.attendance.calendar('2026-11', { signal: controller.signal }))
    const fresh = h.api.attendance.calendar('2026-12')
    controller.abort()
    await stale
    h.gate.releaseAll()
    assert.deepEqual((await fresh).map(day => day.date), datesOf('2026-12'))
  })
})

describe('attendance.submit: the server decides at commit', () => {
  test('07:30 → HADIR 0 and 08:12 → TERLAMBAT 12, with employee, date and time from the server', async () => {
    const onTime = await employee()
    const hadir = await onTime.api.attendance.submit(payload())
    assertRecord(hadir, { status: 'HADIR', lateMinutes: 0, at: at('07:30:00'), label: 'Lokasi perangkat · akurasi ±23 m' })
    assert.deepEqual(shape(await onTime.api.attendance.state()), expected(at('07:30:00'), { state: 'SUDAH_ABSEN', canSubmit: false, record: hadir }))
    const late = await employee({ scenario: 'LATE' })
    assertRecord(await late.api.attendance.submit(payload()), { status: 'TERLAMBAT', lateMinutes: 12, at: at('08:12:00') })
  })

  test('the preset clock keeps running: ON_TIME plus 30 min 1 s commits TERLAMBAT 1', async () => {
    const h = await employee()
    h.advance(30 * 60 + 1)
    assertRecord(await h.api.attendance.submit(payload()), { status: 'TERLAMBAT', lateMinutes: 1, at: at('08:00:01') })
  })

  test('device timestamps and client-supplied record fields never decide the record', async () => {
    const h = await employee({ scenario: 'LATE' })
    const arya = storedDataset(h.storage, 'LATE').records.filter(row => row.employeeId === 'EMP-002')
    const location = { ...DEVICE, capturedAt: at('07:00:00'), label: 'Kantor pusat Jakarta', altitude: 12 }
    const record = await submitRaw(h.api, {
      ...payload(), location,
      id: `EMP-002:${FRIDAY}`, employeeId: 'EMP-002', date: THURSDAY, checkedInAt: at('07:00:00'),
      status: 'HADIR', lateMinutes: 0, locationLabel: 'Kantor pusat Jakarta',
    })
    assertRecord(record, { status: 'TERLAMBAT', lateMinutes: 12, at: at('08:12:00'), label: 'Lokasi perangkat · akurasi ±23 m' })
    assert.deepEqual(storedDataset(h.storage, 'LATE').records.filter(row => row.employeeId === 'EMP-002'), arya, "Arya's records are untouched")
    // Only the four location fields reach the in-memory evidence store.
    assert.deepEqual(h.store.locations.get('LATE')?.get(record.id), { ...DEVICE, capturedAt: at('07:00:00') })
  })

  test('a boundary crossed during latency is decided at commit', async () => {
    const cases: [string, number, { status: 'HADIR' | 'TERLAMBAT'; lateMinutes: number; at: Instant }][] = [
      ['07:59:59', 1, { status: 'HADIR', lateMinutes: 0, at: at('08:00:00') }],
      ['08:00:00', 1, { status: 'TERLAMBAT', lateMinutes: 1, at: at('08:00:01') }],
      ['08:00:00', 119, { status: 'TERLAMBAT', lateMinutes: 1, at: at('08:01:59') }],
      ['08:00:00', 120, { status: 'TERLAMBAT', lateMinutes: 2, at: at('08:02:00') }],
      ['05:59:59', 1, { status: 'HADIR', lateMinutes: 0, at: at('06:00:00') }],
    ]
    for (const [start, latency, result] of cases) {
      const h = await realEmployee(at(start))
      const predicted = await h.api.attendance.state()
      h.gate.hold()
      const pending = h.api.attendance.submit(payload())
      h.advance(latency)
      h.gate.release()
      assertRecord(await pending, result, `${start} + ${latency} s`)
      if (start === '08:00:00') assert.equal(predicted.state, 'TEPAT_WAKTU', 'the prediction at send time was on time')
    }
  })

  test('crossing 17:00:00 during latency → 422 ATTENDANCE_WINDOW_CLOSED, nothing written, key not consumed', async () => {
    const h = await realEmployee(at('16:59:59'))
    assert.equal((await h.api.attendance.state()).state, 'TERLAMBAT')
    const input = payload()
    h.gate.hold()
    const outcome = apiError(h.api.attendance.submit(input), 422, 'ATTENDANCE_WINDOW_CLOSED')
    h.advance(1)
    h.gate.release()
    await outcome
    h.gate.pass()
    assertNothingCommitted(h, 'REAL')
    assert.equal((await h.api.attendance.state()).state, 'DITUTUP')
    assert.deepEqual(today(await h.api.attendance.calendar('2026-12')), { date: FRIDAY, kind: 'CLOSED_TODAY' })
    await apiError(h.api.attendance.submit(payload({ key: input.idempotencyKey })), 422, 'ATTENDANCE_WINDOW_CLOSED')
    assertNothingCommitted(h, 'REAL')
  })

  test('BEFORE_OPEN, CLOSED and WEEKEND reject with 422 and write nothing; a refused key still works once open', async () => {
    for (const scenario of ['BEFORE_OPEN', 'CLOSED', 'WEEKEND'] as const) {
      const h = await employee({ scenario })
      await apiError(h.api.attendance.submit(payload()), 422, 'ATTENDANCE_WINDOW_CLOSED', [], scenario)
      assertNothingCommitted(h, scenario, NADIA, wibParts(PRESET_NOW[scenario]).date)
      assert.notEqual((await h.api.attendance.state()).state, 'SUDAH_ABSEN', scenario)
    }
    const h = await employee({ scenario: 'BEFORE_OPEN' })
    const input = payload()
    await apiError(h.api.attendance.submit(input), 422, 'ATTENDANCE_WINDOW_CLOSED')
    h.advance(30 * 60)
    assertRecord(await h.api.attendance.submit(payload({ key: input.idempotencyKey })), { status: 'HADIR', lateMinutes: 0, at: at('06:00:00') })
  })

  test('a submit that started on one WIB date never commits on the next', async () => {
    const h = await realEmployee(at('16:59:00', THURSDAY))
    h.gate.hold()
    const outcome = rejection(h.api.attendance.submit(payload()))
    h.advance(14 * 60 * 60) // Friday 06:59:00, when the window is open again
    h.gate.release()
    await outcome
    h.gate.pass()
    assert.deepEqual(storedRecords(h.storage, 'REAL', NADIA, THURSDAY), [])
    assert.deepEqual(storedRecords(h.storage, 'REAL', NADIA, FRIDAY), [])
    assert.deepEqual(evidenceCount(h, 'REAL'), { photos: 0, locations: 0, keys: 0 })
    assert.equal((await h.api.attendance.state()).state, 'TEPAT_WAKTU')
  })
})

describe('attendance.submit: idempotency and concurrency', () => {
  test('two parallel submits with the same key → one record and equal results', async () => {
    const h = await employee()
    const key = newKey()
    h.gate.hold()
    // Two attempts of one payload: separate File and location objects with equal content.
    const pending = Promise.all([h.api.attendance.submit(payload({ key })), h.api.attendance.submit(payload({ key }))])
    h.gate.releaseAll()
    const [first, second] = await pending
    assert.deepEqual(first, second)
    assertRecord(first, { status: 'HADIR', lateMinutes: 0, at: at('07:30:00') })
    assert.deepEqual(storedRecords(h.storage, 'ON_TIME'), [first])
    assert.deepEqual(evidenceCount(h, 'ON_TIME'), { photos: 1, locations: 1, keys: 1 })
  })

  test('parallel submits with different keys → one success, one 409 ALREADY_CHECKED_IN, one record', async () => {
    for (const order of ['in order', 'in reverse'] as const) {
      const h = await employee()
      const inputs = [payload(), payload({ photo: file(png(), 'absen.png', 'image/png'), location: SIMULATED })]
      h.gate.hold()
      const settled = Promise.allSettled(inputs.map(input => h.api.attendance.submit(input)))
      if (order === 'in reverse') h.gate.releaseReverse()
      else h.gate.releaseAll()
      const results = await settled
      const won = fulfilled(results)
      const lost = rejected(results)
      assert.equal(won.length, 1, order)
      assert.equal(lost.length, 1, order)
      const error = lost[0]
      assert.ok(error instanceof ApiError && error.status === 409 && error.code === 'ALREADY_CHECKED_IN', describeError(error))
      assert.deepEqual(storedRecords(h.storage, 'ON_TIME'), won, order)
      const winner = inputs[results.findIndex(result => result.status === 'fulfilled')]
      assert.ok(winner)
      assert.deepEqual(h.store.locations.get('ON_TIME')?.get(won[0]!.id), winner.location, 'the evidence kept is the winner’s')
      assert.deepEqual(evidenceCount(h, 'ON_TIME'), { photos: 1, locations: 1, keys: 1 }, order)
    }
  })

  test('parallel submits with the same key but different payloads → one success, one 409 IDEMPOTENCY_KEY_REUSED', async () => {
    const h = await employee()
    const key = newKey()
    h.gate.hold()
    const settled = Promise.allSettled([h.api.attendance.submit(payload({ key })), h.api.attendance.submit(payload({ key, location: SIMULATED }))])
    h.gate.releaseAll()
    const results = await settled
    const won = fulfilled(results)
    const lost = rejected(results)
    assert.equal(won.length, 1)
    assert.equal(lost.length, 1)
    const error = lost[0]
    assert.ok(error instanceof ApiError && error.status === 409 && error.code === 'IDEMPOTENCY_KEY_REUSED', describeError(error))
    assert.deepEqual(storedRecords(h.storage, 'ON_TIME'), won)
  })

  test('ten parallel attempts with ten keys, released in reverse → exactly one record', async () => {
    const h = await employee()
    h.gate.hold()
    const settled = Promise.allSettled(Array.from({ length: 10 }, () => h.api.attendance.submit(payload())))
    h.gate.releaseReverse()
    const results = await settled
    assert.equal(fulfilled(results).length, 1)
    for (const error of rejected(results)) {
      assert.ok(error instanceof ApiError && error.status === 409 && error.code === 'ALREADY_CHECKED_IN', describeError(error))
    }
    assert.equal(storedRecords(h.storage, 'ON_TIME').length, 1)
    assert.deepEqual(evidenceCount(h, 'ON_TIME'), { photos: 1, locations: 1, keys: 1 })
  })

  test('identical replay → the first record without a write; changed photo or location → 409 IDEMPOTENCY_KEY_REUSED; new key → 409 ALREADY_CHECKED_IN', async () => {
    const h = await employee()
    const key = newKey()
    const first = await h.api.attendance.submit(payload({ key }))
    const writes = h.storage.writes
    h.advance(45 * 60) // 08:15: a replay is not re-classified as late
    assert.deepEqual(await h.api.attendance.submit(payload({ key })), first)
    const changed: [string, AttendanceSubmitInput][] = [
      ['another photo (PNG)', payload({ key, photo: file(png(), 'absen.png', 'image/png') })],
      ['a photo that differs in one byte', payload({ key, photo: file(jpeg({ width: 9 })) })],
      ['latitude moved by 1e-7', payload({ key, location: { ...DEVICE, latitude: DEVICE.latitude + 1e-7 } })],
      ['another accuracy', payload({ key, location: { ...DEVICE, accuracyMeters: 24 } })],
      ['another capturedAt', payload({ key, location: { ...DEVICE, capturedAt: at('07:29:51') } })],
      ['the simulated location', payload({ key, location: SIMULATED })],
    ]
    for (const [label, input] of changed) await apiError(h.api.attendance.submit(input), 409, 'IDEMPOTENCY_KEY_REUSED', [], label)
    await apiError(h.api.attendance.submit(payload()), 409, 'ALREADY_CHECKED_IN', [], 'new key, same payload')
    await apiError(h.api.attendance.submit(payload({ location: SIMULATED })), 409, 'ALREADY_CHECKED_IN', [], 'new key, new payload')
    assert.equal(h.storage.writes, writes, 'replays and conflicts never write')
    assert.deepEqual(storedRecords(h.storage, 'ON_TIME'), [first])
    assert.deepEqual(h.store.locations.get('ON_TIME')?.get(first.id), DEVICE, 'the evidence stays with the first payload')
    assert.deepEqual(await h.api.attendance.submit(payload({ key })), first, 'conflicts do not disturb the original key')
  })

  test('response lost after a commit at 16:59:59: identical replays at 17:00:00 and later return that record', async () => {
    const h = await realEmployee(at('16:59:59'))
    const input = payload()
    const committed = await h.api.attendance.submit(input) // the client never sees this response
    for (const now of [at('17:00:00'), at('17:00:01'), at('23:59:59')]) {
      h.advanceTo(now)
      assert.deepEqual(await h.api.attendance.submit(payload({ key: input.idempotencyKey })), committed, now)
    }
    assert.deepEqual(storedRecords(h.storage, 'REAL'), [committed])
    await apiError(h.api.attendance.submit(payload()), 409, 'ALREADY_CHECKED_IN')
    await apiError(h.api.attendance.submit(payload({ key: input.idempotencyKey, location: SIMULATED })), 409, 'IDEMPOTENCY_KEY_REUSED')
  })

  test("keys are scoped per employee and per scenario and survive logout; a replay never returns another employee's record", async () => {
    const h = await employee()
    const key = newKey()
    const nadia = await h.api.attendance.submit(payload({ key }))
    await h.api.auth.logout()
    await h.demo.login('EMPLOYEE')
    assert.deepEqual(await h.api.attendance.submit(payload({ key })), nadia, 'replay after logout and login')
    await h.api.auth.logout()
    await h.api.auth.login(fajarCredentials)
    const fajar = await h.api.attendance.submit(payload({ key }))
    assertRecord(fajar, { status: 'HADIR', lateMinutes: 0, at: at('07:30:00'), employeeId: FAJAR })
    assert.notEqual(fajar.id, nadia.id)
    await apiError(h.api.attendance.receipt(nadia.id), 403, 'FORBIDDEN')
    await h.demo.setScenario('LATE')
    assertRecord(await h.api.attendance.submit(payload({ key })), { status: 'TERLAMBAT', lateMinutes: 12, at: at('08:12:00'), employeeId: FAJAR })
    await h.demo.setScenario('ON_TIME')
    assert.deepEqual(await h.api.attendance.submit(payload({ key })), fajar)
    assert.equal(storedRecords(h.storage, 'ON_TIME', NADIA).length, 1)
    assert.equal(storedRecords(h.storage, 'ON_TIME', FAJAR).length, 1)
    assert.equal(storedRecords(h.storage, 'LATE', FAJAR).length, 1)
    assert.equal(storedRecords(h.storage, 'LATE', NADIA).length, 0)
  })

  test('without Web Crypto (insecure origin) the fallback fingerprint still tells payloads apart', async () => {
    const webCrypto = () => (globalThis as { crypto?: Crypto }).crypto
    const original = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
    assert.ok(original?.configurable)
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true, writable: true })
    try {
      assert.equal(webCrypto(), undefined)
      const h = await employee()
      const key = newKey()
      const record = await h.api.attendance.submit(payload({ key }))
      assert.deepEqual(await h.api.attendance.submit(payload({ key })), record)
      await apiError(h.api.attendance.submit(payload({ key, photo: file(jpeg({ width: 9 })) })), 409, 'IDEMPOTENCY_KEY_REUSED')
      await apiError(h.api.attendance.submit(payload({ key, location: { ...DEVICE, accuracyMeters: 23.5 } })), 409, 'IDEMPOTENCY_KEY_REUSED')
      assert.equal(storedRecords(h.storage, 'ON_TIME').length, 1)
    } finally {
      Object.defineProperty(globalThis, 'crypto', original)
    }
    assert.ok(webCrypto()?.subtle, 'Web Crypto is restored')
  })
})

describe('attendance.submit: validation', () => {
  test('a photo over 5 MiB → 413 PHOTO_TOO_LARGE with fields.photo; exactly 5 MiB is accepted', async () => {
    assert.equal(EVIDENCE_MAX_BYTES, 5 * 1024 * 1024)
    const h = await employee()
    const key = newKey()
    const header = jpeg()
    const oversized = new File([header, new Uint8Array(EVIDENCE_MAX_BYTES + 1 - header.length)], 'besar.jpg', { type: 'image/jpeg' })
    assert.equal(oversized.size, EVIDENCE_MAX_BYTES + 1)
    await apiError(h.api.attendance.submit(payload({ key, photo: oversized })), 413, 'PHOTO_TOO_LARGE', ['photo'])
    const oversizedText = new File([new Uint8Array(EVIDENCE_MAX_BYTES + 1).fill(0x41)], 'besar.jpg', { type: 'image/jpeg' })
    await apiError(h.api.attendance.submit(payload({ key, photo: oversizedText })), 413, 'PHOTO_TOO_LARGE', ['photo'])
    assertNothingCommitted(h)
    const exact = new Uint8Array(EVIDENCE_MAX_BYTES)
    exact.set(header)
    const record = await h.api.attendance.submit(payload({ key, photo: file(exact) }))
    assertRecord(record, { status: 'HADIR', lateMinutes: 0, at: at('07:30:00') })
    assert.equal(h.store.photos.get('ON_TIME')?.get(record.id)?.size, EVIDENCE_MAX_BYTES)
  })

  test('unreadable or non-image photos → 422 with fields.photo and nothing written', async () => {
    const h = await employee()
    const key = newKey()
    const text = (value: string, name: string, type: string) => new File([value], name, { type })
    class UnreadableBlob extends Blob {
      override arrayBuffer(): Promise<ArrayBuffer> { return Promise.reject(new Error('Pembacaan file gagal.')) }
    }
    const cases: [string, unknown][] = [
      ['text bytes named .jpg', text('ini bukan foto', 'absen.jpg', 'image/jpeg')],
      ['an empty file', new File([], 'kosong.jpg', { type: 'image/jpeg' })],
      ['a truncated JPEG without a frame header', file(truncatedJpeg())],
      ['a JPEG whose scan starts before any frame header', file(scanWithoutFrame())],
      ['JPEG magic bytes only', file(Uint8Array.from([0xff, 0xd8, 0xff]))],
      ['a JPEG with zero width', file(jpeg({ width: 0 }))],
      ['a JPEG with zero height', file(jpeg({ height: 0 }))],
      ['a PNG signature only', file(png().slice(0, 8), 'absen.png', 'image/png')],
      ['a PNG with zero height', file(png({ height: 0 }), 'absen.png', 'image/png')],
      ['a GIF named .jpg', file(Uint8Array.from([...Array.from('GIF89a', char => char.charCodeAt(0)), 1, 0, 1, 0, 0, 0, 0, 0x3b]))],
      ['a WebP named .png', text('RIFF\u0000\u0000\u0000\u0000WEBPVP8 ', 'absen.png', 'image/png')],
      ['SVG markup named .png', text('<svg xmlns="http://www.w3.org/2000/svg"/>', 'absen.png', 'image/png')],
      ['a blob that cannot be read', new UnreadableBlob([jpeg()], { type: 'image/jpeg' })],
      ['no photo', undefined],
      ['a null photo', null],
      ['a data URL string', 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2w=='],
      ['a blob-like object', { size: 1024, type: 'image/jpeg', name: 'absen.jpg' }],
      ['raw JPEG bytes instead of a Blob', jpeg()],
    ]
    for (const [label, photo] of cases) {
      const error = await apiError(submitRaw(h.api, { ...payload({ key }), photo }), 422, undefined, ['photo'], label)
      assert.deepEqual(Object.keys(error.fields ?? {}), ['photo'], `${label}: only the photo is reported`)
    }
    assertNothingCommitted(h)
    // The key used by every refused attempt is still unused.
    assertRecord(await h.api.attendance.submit(payload({ key })), { status: 'HADIR', lateMinutes: 0, at: at('07:30:00') })
  })

  test('valid photos are judged by their bytes, not by name or MIME type', async () => {
    const cases: [string, File, string][] = [
      ['a baseline JPEG', file(jpeg()), 'image/jpeg'],
      ['a progressive JPEG', file(jpeg({ progressive: true })), 'image/jpeg'],
      ['a PNG', file(png(), 'absen.png', 'image/png'), 'image/png'],
      ['a JPEG declared as text/plain', file(jpeg(), 'catatan.txt', 'text/plain'), 'image/jpeg'],
      ['a PNG named .jpg', file(png(), 'absen.jpg', 'image/jpeg'), 'image/png'],
    ]
    for (const [label, photo, type] of cases) {
      const h = await employee()
      const record = await h.api.attendance.submit(payload({ photo }))
      assertRecord(record, { status: 'HADIR', lateMinutes: 0, at: at('07:30:00') }, label)
      const evidence = h.store.photos.get('ON_TIME')?.get(record.id)
      assert.ok(evidence instanceof Blob, label)
      assert.notEqual(evidence, photo, `${label}: the store keeps its own copy`)
      assert.equal(evidence.type, type, label)
      assert.deepEqual(new Uint8Array(await evidence.arrayBuffer()), new Uint8Array(await photo.arrayBuffer()), label)
    }
  })

  test('invalid locations → 422 naming the field, nothing written', async () => {
    const h = await employee()
    const key = newKey()
    const cases: [string, Record<string, unknown>, string][] = [
      ['latitude above 90', { latitude: 90.000001 }, 'location.latitude'],
      ['latitude below -90', { latitude: -91 }, 'location.latitude'],
      ['longitude above 180', { longitude: 180.5 }, 'location.longitude'],
      ['longitude below -180', { longitude: -180.000001 }, 'location.longitude'],
      ['latitude NaN', { latitude: Number.NaN }, 'location.latitude'],
      ['longitude NaN', { longitude: Number.NaN }, 'location.longitude'],
      ['latitude Infinity', { latitude: Number.POSITIVE_INFINITY }, 'location.latitude'],
      ['longitude -Infinity', { longitude: Number.NEGATIVE_INFINITY }, 'location.longitude'],
      ['accuracy Infinity', { accuracyMeters: Number.POSITIVE_INFINITY }, 'location.accuracyMeters'],
      ['accuracy NaN', { accuracyMeters: Number.NaN }, 'location.accuracyMeters'],
      ['negative accuracy', { accuracyMeters: -1 }, 'location.accuracyMeters'],
      ['slightly negative accuracy', { accuracyMeters: -0.001 }, 'location.accuracyMeters'],
      ['latitude as text', { latitude: '-6.2001234' }, 'location.latitude'],
      ['missing longitude', { longitude: undefined }, 'location.longitude'],
      ['capturedAt without an offset', { capturedAt: '2026-12-18T07:29:50' }, 'location.capturedAt'],
      ['capturedAt as a date only', { capturedAt: FRIDAY }, 'location.capturedAt'],
      ['capturedAt on an impossible date', { capturedAt: '2026-02-30T07:29:50+07:00' }, 'location.capturedAt'],
      ['capturedAt at hour 24', { capturedAt: '2026-12-18T24:00:00+07:00' }, 'location.capturedAt'],
      ['capturedAt as free text', { capturedAt: 'kemarin pagi' }, 'location.capturedAt'],
      ['capturedAt empty', { capturedAt: '' }, 'location.capturedAt'],
      ['capturedAt as epoch milliseconds', { capturedAt: instantMs(at('07:29:50')) }, 'location.capturedAt'],
      ['capturedAt null', { capturedAt: null }, 'location.capturedAt'],
    ]
    for (const [label, change, field] of cases) {
      await apiError(submitRaw(h.api, { ...payload({ key }), location: { ...DEVICE, ...change } }), 422, undefined, [field], label)
    }
    for (const location of [undefined, null, 'Surabaya', [DEVICE.latitude, DEVICE.longitude], 42]) {
      await apiError(submitRaw(h.api, { ...payload({ key }), location }), 422, undefined, ['location'], String(JSON.stringify(location)))
    }
    assertNothingCommitted(h)
    assertRecord(await h.api.attendance.submit(payload({ key })), { status: 'HADIR', lateMinutes: 0, at: at('07:30:00') })
  })

  test('location boundaries are accepted', async () => {
    const changes: Partial<AttendanceLocation>[] = [
      { latitude: 90 }, { latitude: -90 }, { longitude: 180 }, { longitude: -180 }, { accuracyMeters: 0 }, { latitude: 0, longitude: 0 },
    ]
    for (const change of changes) {
      const h = await employee()
      assertRecord(await h.api.attendance.submit(payload({ location: { ...DEVICE, ...change } })),
        { status: 'HADIR', lateMinutes: 0, at: at('07:30:00') }, JSON.stringify(change))
    }
  })

  test('missing or malformed idempotency keys → 422 fields.idempotencyKey; UUIDs are accepted', async () => {
    const h = await employee()
    const keys: unknown[] = [undefined, null, '', 'a1b2c3', 'x'.repeat(15), 'a'.repeat(129), '00000000 0000 4000 8000 000000000001',
      '00000000/0000/4000/8000/000000000001', 'ğ'.repeat(36), 1234567890123456, {}, [newKey()]]
    for (const idempotencyKey of keys) {
      await apiError(submitRaw(h.api, { ...payload(), idempotencyKey }), 422, undefined, ['idempotencyKey'], String(JSON.stringify(idempotencyKey)))
    }
    assertNothingCommitted(h)
    for (const key of [randomUUID(), randomUUID().toUpperCase()]) {
      const fresh = await employee()
      assertRecord(await fresh.api.attendance.submit(payload({ key })), { status: 'HADIR', lateMinutes: 0, at: at('07:30:00') }, key)
    }
  })

  test('non-object input → 422 with fields, nothing written', async () => {
    const h = await employee()
    for (const value of [undefined, null, 'absen', 42, true, [], file(jpeg())]) {
      const error = await apiError(submitRaw(h.api, value), 422, undefined, [], String(value))
      assert.ok(error.fields && Object.keys(error.fields).length > 0, `${String(value)} names the missing fields`)
    }
    assertNothingCommitted(h)
  })

  test('every invalid part is reported at once, without echoing raw values', async () => {
    const h = await employee()
    const error = await apiError(
      submitRaw(h.api, { photo: undefined, location: { ...DEVICE, latitude: 123.4567, accuracyMeters: -5 }, idempotencyKey: 'pendek' }),
      422, undefined, ['photo', 'location.latitude', 'location.accuracyMeters', 'idempotencyKey'])
    const text = JSON.stringify({ message: error.message, fields: error.fields })
    for (const raw of ['123.4567', String(DEVICE.longitude), 'pendek', DEVICE.capturedAt]) assert.ok(!text.includes(raw), raw)
    assertNothingCommitted(h)
  })
})

describe('attendance.receipt', () => {
  test('the own receipt is exactly the record metadata', async () => {
    const h = await employee()
    const record = await h.api.attendance.submit(payload())
    const receipt = await h.api.attendance.receipt(record.id)
    assert.deepEqual(receipt, record)
    assert.deepEqual(Object.keys(receipt).sort(), RECORD_KEYS)
    assertMetadataOnly(receipt)
    assertNoCoordinates(receipt, DEVICE)
    const seeded = storedDataset(h.storage, 'ON_TIME').records.find(row => row.employeeId === NADIA && row.date < FRIDAY)
    assert.ok(seeded)
    assert.deepEqual(await h.api.attendance.receipt(seeded.id), seeded)
  })

  test("another employee's record → 403; an unknown id → 404", async () => {
    const h = await employee()
    const arya = storedDataset(h.storage, 'ON_TIME').records.find(row => row.employeeId !== NADIA)
    assert.ok(arya)
    await apiError(h.api.attendance.receipt(arya.id), 403, 'FORBIDDEN')
    const unknown: unknown[] = [`${NADIA}:${FRIDAY}`, `${NADIA}:2026-12-10`, 'tidak-ada', '', ' ', '__proto__', 'constructor',
      `${NADIA}:${THURSDAY} `, 42, null]
    for (const id of unknown) await apiError(h.api.attendance.receipt(id as string), 404, undefined, [], String(JSON.stringify(id)))
    // A record created now by another employee is just as private.
    await h.api.auth.logout()
    await h.api.auth.login(fajarCredentials)
    const fajar = await h.api.attendance.submit(payload())
    await h.api.auth.logout()
    await h.demo.login('EMPLOYEE')
    await apiError(h.api.attendance.receipt(fajar.id), 403, 'FORBIDDEN')
  })
})

describe('privacy and persistence', () => {
  test('dexa.wfh.mock.v1 keeps metadata with a coarse label; evidence lives only in the in-memory maps', async () => {
    const h = await employee()
    const photo = file(jpeg())
    const input = payload({ photo, location: SIMULATED })
    const record = await h.api.attendance.submit(input)
    assert.equal(record.locationLabel, 'Lokasi simulasi (Surabaya)')
    const stored = storedRecords(h.storage, 'ON_TIME')
    assert.deepEqual(stored, [record])
    assert.deepEqual(Object.keys(stored[0]!).sort(), RECORD_KEYS)
    const raw = h.storage.getItem(STORAGE_KEY) ?? ''
    const forbidden = ['base64', 'data:', 'blob:', '"photo', '"latitude"', '"longitude"', '"accuracyMeters"', '"capturedAt"', '"location"',
      'fingerprint', 'idempotency', input.idempotencyKey, String(SIMULATED.latitude), String(SIMULATED.longitude), SIMULATED.capturedAt, 'JFIF']
    for (const value of forbidden) assert.ok(!raw.includes(value), `persisted data must not contain ${value}`)
    const evidence = h.store.photos.get('ON_TIME')?.get(record.id)
    assert.ok(evidence instanceof Blob)
    assert.notEqual(evidence, photo)
    assert.deepEqual(new Uint8Array(await evidence.arrayBuffer()), new Uint8Array(await photo.arrayBuffer()))
    const location = h.store.locations.get('ON_TIME')?.get(record.id)
    assert.deepEqual(location, SIMULATED, 'HRD keeps the precise location')
    assert.notEqual(location, input.location)
    assert.deepEqual([...(h.store.idempotency.get('ON_TIME')?.values() ?? [])].map(entry => entry.recordId), [record.id])
    assert.deepEqual([...h.store.photos.keys()], ['ON_TIME'])
    assert.deepEqual([...h.store.locations.keys()], ['ON_TIME'])
  })

  test('a device fix gets a generic label with its accuracy and never coordinates', async () => {
    const cases: [AttendanceLocation, string][] = [
      [DEVICE, 'Lokasi perangkat · akurasi ±23 m'],
      [{ ...DEVICE, accuracyMeters: 0 }, 'Lokasi perangkat · akurasi ±0 m'],
      [{ ...DEVICE, accuracyMeters: 150 }, 'Lokasi perangkat · akurasi ±150 m'],
      // Close to the simulated point is still a device fix.
      [{ ...SIMULATED, latitude: SIMULATED.latitude + 0.001 }, 'Lokasi perangkat · akurasi ±18 m'],
    ]
    for (const [location, label] of cases) {
      const h = await employee()
      const record = await h.api.attendance.submit(payload({ location }))
      assert.equal(record.locationLabel, label)
      assertNoCoordinates(storedDataset(h.storage, 'ON_TIME'), location, label)
    }
    const h = await employee()
    const coarse = await h.api.attendance.submit(payload({ location: { ...DEVICE, accuracyMeters: 25_000 } }))
    assert.ok(coarse.locationLabel?.startsWith('Lokasi perangkat') && coarse.locationLabel.length <= 80, String(coarse.locationLabel))
    assertNoCoordinates(coarse, DEVICE)
  })

  test("demo.reset() clears only the active scenario's evidence and keys", async () => {
    const h = await employee({ scenario: 'LATE' })
    const lateInput = payload()
    const lateRecord = await h.api.attendance.submit(lateInput)
    await h.demo.setScenario('ON_TIME')
    const onTimeInput = payload()
    await h.api.attendance.submit(onTimeInput)
    assert.deepEqual(evidenceCount(h, 'ON_TIME'), { photos: 1, locations: 1, keys: 1 })
    await h.demo.reset()
    assert.equal(h.store.photos.has('ON_TIME'), false)
    assert.equal(h.store.locations.has('ON_TIME'), false)
    assert.equal(h.store.idempotency.has('ON_TIME'), false)
    assert.deepEqual(evidenceCount(h, 'LATE'), { photos: 1, locations: 1, keys: 1 })
    assert.deepEqual(storedRecords(h.storage, 'ON_TIME'), [])
    assert.deepEqual(storedRecords(h.storage, 'LATE'), [lateRecord])
    assert.equal((await h.api.attendance.state()).state, 'TEPAT_WAKTU', 'the reset keeps the session and empties today')
    // The key was forgotten together with the evidence: reusing it for another payload is no conflict.
    assertRecord(await h.api.attendance.submit(payload({ key: onTimeInput.idempotencyKey, photo: file(png(), 'absen.png', 'image/png') })),
      { status: 'HADIR', lateMinutes: 0, at: at('07:30:00') })
    await h.demo.setScenario('LATE')
    assert.deepEqual(await h.api.attendance.submit(payload({ key: lateInput.idempotencyKey })), lateRecord, 'LATE keeps its keys')
  })

  test('a new client on the same storage sees the record but holds no evidence or keys', async () => {
    const storage = new MemoryStorage()
    const first = await employee({ storage })
    const input = payload()
    const record = await first.api.attendance.submit(input)
    const second = await employee({ storage })
    assert.deepEqual(shape(await second.api.attendance.state()), expected(at('07:30:00'), { state: 'SUDAH_ABSEN', canSubmit: false, record }))
    assert.deepEqual(await second.api.attendance.receipt(record.id), record)
    assert.equal(second.store.photos.size, 0)
    assert.equal(second.store.locations.size, 0)
    assert.equal(second.store.idempotency.size, 0)
    // The in-memory key cannot be recovered after a reload; the replay still never adds a record.
    await apiError(second.api.attendance.submit(payload({ key: input.idempotencyKey })), 409, 'ALREADY_CHECKED_IN')
    assert.deepEqual(storedRecords(storage, 'ON_TIME'), [record])
  })

  test('state, calendar, submit and receipt responses carry metadata only', async () => {
    const h = await employee()
    const submitted = await h.api.attendance.submit(payload())
    const responses: Record<string, unknown> = {
      submit: submitted,
      state: await h.api.attendance.state(),
      calendar: await h.api.attendance.calendar('2026-12'),
      receipt: await h.api.attendance.receipt(submitted.id),
    }
    for (const [name, value] of Object.entries(responses)) {
      assertMetadataOnly(value, name)
      assertNoCoordinates(value, DEVICE, name)
    }
    for (const day of await h.api.attendance.calendar('2026-12')) {
      if (day.kind === 'RECORDED') assert.deepEqual(Object.keys(day.record).sort(), RECORD_KEYS, day.date)
    }
  })

  test('a storage write failure keeps the committed record in memory and reports MEMORY_ONLY', async () => {
    const h = await employee()
    h.storage.failWrites = true
    const input = payload()
    const record = await h.api.attendance.submit(input)
    assert.ok(h.notices.includes('MEMORY_ONLY'))
    assert.deepEqual(shape(await h.api.attendance.state()), expected(at('07:30:00'), { state: 'SUDAH_ABSEN', canSubmit: false, record }))
    assert.deepEqual(await h.api.attendance.submit(payload({ key: input.idempotencyKey })), record)
    await apiError(h.api.attendance.submit(payload()), 409, 'ALREADY_CHECKED_IN')
  })

  test('responses are copies: mutating them changes nothing on the server', async () => {
    const h = await employee()
    const record = await h.api.attendance.submit(payload())
    const original = structuredClone(record)
    Object.assign(record, { status: 'TERLAMBAT', lateMinutes: 99, locationLabel: 'Diubah klien' })
    const state = await h.api.attendance.state()
    if (state.state === 'SUDAH_ABSEN') Object.assign(state.record, { checkedInAt: at('06:00:00') })
    const days = await h.api.attendance.calendar('2026-12')
    for (const day of days) if (day.kind === 'RECORDED') Object.assign(day.record, { employeeId: 'EMP-002' })
    const self = await h.api.employees.self()
    Object.assign(self, { name: 'Bukan Nadia' })
    Object.assign(self.division, { name: 'Diubah' })
    assert.deepEqual(await h.api.attendance.receipt(original.id), original)
    assert.deepEqual(storedRecords(h.storage, 'ON_TIME'), [original])
    assert.equal((await h.api.employees.self()).name, 'Nadia Putri')
    assert.equal((await h.api.employees.self()).division.name, 'IT')
    assert.deepEqual(await h.api.attendance.calendar('2026-12'), datesOf('2026-12').map(date =>
      expectedDay(storedDataset(h.storage, 'ON_TIME'), NADIA, date, PRESET_NOW.ON_TIME)))
  })
})

describe('simulated failure', () => {
  test('a simulated 500 writes nothing; a retry with the same key commits exactly once', async () => {
    const h = await employee()
    const input = payload()
    h.demo.setFailureEnabled(true)
    h.random.value = 0 // 300 ms latency and the 20 % failure branch
    await apiError(h.api.attendance.submit(input), 500, 'SIMULATED_FAILURE')
    await apiError(h.api.attendance.submit(payload({ key: input.idempotencyKey })), 500, 'SIMULATED_FAILURE')
    h.random.value = 0.5
    assertNothingCommitted(h)
    assert.equal((await h.api.attendance.state()).state, 'TEPAT_WAKTU')
    const writes = h.storage.writes
    const record = await h.api.attendance.submit(payload({ key: input.idempotencyKey }))
    assertRecord(record, { status: 'HADIR', lateMinutes: 0, at: at('07:30:00') })
    assert.equal(h.storage.writes, writes + 1)
    assert.deepEqual(await h.api.attendance.submit(payload({ key: input.idempotencyKey })), record)
    h.random.value = 0
    await apiError(h.api.attendance.submit(payload({ key: input.idempotencyKey })), 500, 'SIMULATED_FAILURE')
    h.random.value = 0.5
    assert.equal(h.storage.writes, writes + 1, 'exactly one write for the record')
    assert.deepEqual(storedRecords(h.storage, 'ON_TIME'), [record])
    assert.deepEqual(evidenceCount(h, 'ON_TIME'), { photos: 1, locations: 1, keys: 1 })
  })

  test('auth and role are still checked before the simulated failure', async () => {
    const h = createHarness()
    h.demo.setFailureEnabled(true)
    h.random.value = 0
    await apiError(h.api.attendance.submit(payload()), 401, 'UNAUTHENTICATED')
    await apiError(h.api.attendance.state(), 401, 'UNAUTHENTICATED')
    await h.demo.login('ADMIN_HRD') // demo controls are exempt from the failure
    await apiError(h.api.attendance.submit(payload()), 403, 'FORBIDDEN')
    await apiError(h.api.attendance.calendar('2026-12'), 403, 'FORBIDDEN')
  })
})

describe('context binding during latency', () => {
  test('logout → 401 (or abort) and no record, also when the same user signs in again', async () => {
    const h = await employee()
    h.gate.hold()
    const outcome = rejection(h.api.attendance.submit(payload()))
    h.gate.pass()
    await h.api.auth.logout()
    h.gate.release()
    const error = await outcome
    assert.ok(isAbort(error) || (error instanceof ApiError && error.status === 401), describeError(error))
    await h.demo.login('EMPLOYEE')
    assertNothingCommitted(h)
    // Logout and login of the same account is still a new session.
    h.gate.hold()
    const again = aborted(h.api.attendance.submit(payload()))
    h.gate.pass()
    await h.api.auth.logout()
    await h.demo.login('EMPLOYEE')
    h.gate.release()
    await again
    assertNothingCommitted(h)
    assert.equal((await h.api.attendance.state()).state, 'TEPAT_WAKTU')
  })

  test('demo.reset() → AbortError and nothing in the new dataset', async () => {
    const h = await employee()
    h.gate.hold()
    const outcome = aborted(h.api.attendance.submit(payload()))
    h.gate.pass()
    await h.demo.reset()
    h.gate.release()
    await outcome
    assertNothingCommitted(h)
    assert.equal((await h.api.attendance.state()).state, 'TEPAT_WAKTU')
  })

  test('demo.setScenario() → AbortError and nothing in either scenario, even after switching back', async () => {
    const h = await employee()
    h.gate.hold()
    const outcome = aborted(h.api.attendance.submit(payload()))
    h.gate.pass()
    await h.demo.setScenario('LATE')
    h.gate.release()
    await outcome
    assert.equal((await h.api.attendance.state()).state, 'TERLAMBAT')
    assertNothingCommitted(h, 'LATE')
    await h.demo.setScenario('ON_TIME')
    assert.equal((await h.api.attendance.state()).state, 'TEPAT_WAKTU')
    assertNothingCommitted(h, 'ON_TIME')
    h.gate.hold()
    const roundTrip = aborted(h.api.attendance.submit(payload()))
    h.gate.pass()
    await h.demo.setScenario('LATE')
    await h.demo.setScenario('ON_TIME')
    h.gate.release()
    await roundTrip
    assertNothingCommitted(h, 'ON_TIME')
    assertNothingCommitted(h, 'LATE')
  })

  test('logout + login as another employee → no record for either account', async () => {
    const h = await employee()
    h.gate.hold()
    const outcome = rejection(h.api.attendance.submit(payload()))
    h.gate.pass()
    await h.api.auth.logout()
    assert.equal((await h.api.auth.login(fajarCredentials)).employeeId, FAJAR)
    h.gate.release()
    await outcome
    // A direct sign-in over the session (without logout) is the same kind of switch.
    await h.api.auth.logout()
    await h.demo.login('EMPLOYEE')
    h.gate.hold()
    const direct = rejection(h.api.attendance.submit(payload()))
    h.gate.pass()
    await h.api.auth.login(fajarCredentials)
    h.gate.release()
    await direct
    assertNothingCommitted(h, 'ON_TIME', NADIA)
    assert.deepEqual(storedRecords(h.storage, 'ON_TIME', FAJAR), [])
    assert.equal((await h.api.attendance.state()).state, 'TEPAT_WAKTU', 'Fajar has not checked in')
    await h.api.auth.logout()
    await h.demo.login('EMPLOYEE')
    assert.equal((await h.api.attendance.state()).state, 'TEPAT_WAKTU', 'Nadia has not checked in')
  })

  test('a context change after the latency, while the photo is still being read, still prevents the commit', async () => {
    const changes: [string, (h: Harness) => Promise<void>, DemoScenario][] = [
      ['logout', async h => { await h.api.auth.logout() }, 'ON_TIME'],
      ['account switch', async h => { await h.api.auth.logout(); await h.api.auth.login(fajarCredentials) }, 'ON_TIME'],
      ['reset', async h => { await h.demo.reset() }, 'ON_TIME'],
      ['scenario switch', async h => { await h.demo.setScenario('LATE') }, 'LATE'],
    ]
    for (const [label, change, scenario] of changes) {
      const h = await employee()
      const photo = new HeldBlob([jpeg()], { type: 'image/jpeg' })
      const outcome = rejection(submitRaw(h.api, { ...payload(), photo }), label)
      await until(() => photo.reading, `${label}: the adapter reading the photo`)
      await change(h)
      photo.release()
      const error = await outcome
      assert.ok(isAbort(error), `${label}: ${describeError(error)}`)
      assert.deepEqual(storedRecords(h.storage, 'ON_TIME'), [], label)
      if (scenario !== 'ON_TIME') assert.deepEqual(storedRecords(h.storage, scenario), [], label)
      assert.deepEqual(evidenceCount(h, 'ON_TIME'), { photos: 0, locations: 0, keys: 0 }, label)
    }
  })

  test('abort before or during latency → AbortError and no record', async () => {
    const h = await employee()
    h.gate.hold()
    await aborted(h.api.attendance.submit(payload(), { signal: AbortSignal.abort() }))
    assert.equal(h.gate.size, 0, 'a pre-aborted request never waits')
    const controller = new AbortController()
    const outcome = aborted(h.api.attendance.submit(payload(), { signal: controller.signal }))
    assert.equal(h.gate.size, 1)
    controller.abort()
    await outcome
    // Even a latency source that ignores the signal cannot let an aborted request commit.
    h.gate.honorAbort = false
    const late = new AbortController()
    const ignored = aborted(h.api.attendance.submit(payload(), { signal: late.signal }))
    late.abort()
    h.gate.release()
    await ignored
    h.gate.pass()
    assertNothingCommitted(h)
    assert.equal((await h.api.attendance.state()).state, 'TEPAT_WAKTU')
  })

  test('reads in flight never deliver data across logout, account, scenario or reset', async () => {
    const h = await employee()
    const ownSeeded = storedDataset(h.storage, 'ON_TIME').records.find(row => row.employeeId === NADIA)
    assert.ok(ownSeeded)
    const switches: [string, () => Promise<unknown>, (error: unknown) => boolean][] = [
      ['logout', () => h.api.auth.logout(), error => isAbort(error) || (error instanceof ApiError && error.status === 401)],
      ['account switch', async () => { await h.api.auth.logout(); await h.api.auth.login(fajarCredentials) }, isAbort],
      ['scenario switch', () => h.demo.setScenario('CLOSED'), isAbort],
      ['reset', () => h.demo.reset(), isAbort],
      ['quick login as HRD', () => h.demo.login('ADMIN_HRD'), error => error instanceof ApiError && error.status === 403],
    ]
    for (const [label, change, expectedError] of switches) {
      h.gate.pass()
      await h.api.auth.logout()
      await h.demo.setScenario('ON_TIME')
      await h.demo.login('EMPLOYEE')
      h.gate.hold()
      const reads: Promise<unknown>[] = [
        h.api.attendance.state(), h.api.attendance.calendar('2026-12'),
        h.api.attendance.receipt(ownSeeded.id), h.api.employees.self(),
      ]
      const settled: Promise<PromiseSettledResult<unknown>[]> = Promise.allSettled(reads)
      assert.equal(h.gate.size, reads.length, label)
      h.gate.pass()
      await change()
      h.gate.releaseAll()
      const results: PromiseSettledResult<unknown>[] = await settled
      for (const result of results) {
        const reason: unknown = result.status === 'rejected' ? result.reason : undefined
        assert.equal(result.status, 'rejected', `${label}: a stale read must not resolve`)
        assert.ok(expectedError(reason), `${label}: ${describeError(reason)}`)
      }
    }
  })
})

describe('employees.self and the deferred methods', () => {
  test('self returns the session employee with division IT and no credentials', async () => {
    const h = await employee()
    const self = await h.api.employees.self()
    assert.deepEqual(self, storedDataset(h.storage, 'ON_TIME').employees.find(row => row.id === NADIA))
    assert.equal(self.id, NADIA)
    assert.equal(self.nik, 'EMP-001')
    assert.equal(self.name, 'Nadia Putri')
    assert.deepEqual(self.division, { id: 'IT', code: 'IT', name: 'IT' })
    assert.equal(self.avatarUrl, null)
    assert.equal(self.active, true)
    assert.equal(self.deletedAt, null)
    const text = JSON.stringify(self).toLowerCase()
    for (const forbidden of ['password', 'token', 'credential', 'session', mockCredentials.employee.password.toLowerCase()]) {
      assert.ok(!text.includes(forbidden), forbidden)
    }
    await h.api.auth.logout()
    await h.api.auth.login(fajarCredentials)
    const fajar = await h.api.employees.self()
    assert.equal(fajar.id, FAJAR)
    assert.equal(fajar.name, 'Fajar Hidayat')
    assert.equal(fajar.division.code, 'QA')
  })

  test('monitoring.photo: EMPLOYEE 403 even for an own record, HRD gets the evidence (S3B); attendance.history (S3A) is EMPLOYEE-only', async () => {
    const h = await employee()
    const record = await h.api.attendance.submit(payload())
    const filter = { month: '2026-12', page: 1, pageSize: 10 }
    await apiError(h.api.monitoring.photo(record.id), 403, 'FORBIDDEN')
    await apiError(h.api.monitoring.photo('tidak-ada'), 403, 'FORBIDDEN')
    const own = await h.api.attendance.history(filter)
    assert.ok(own.items.some(day => day.kind === 'RECORDED' && day.record.id === record.id))
    await h.demo.login('ADMIN_HRD')
    const evidence = await h.api.monitoring.photo(record.id)
    assert.ok(evidence instanceof Blob && evidence.size > 0)
    await apiError(h.api.attendance.history(filter), 403, 'FORBIDDEN')
    await h.api.auth.logout()
    await apiError(h.api.monitoring.photo(record.id), 401, 'UNAUTHENTICATED')
  })
})

// Integrator fix: a preset clock restarts at its anchor on every scenario switch and page load.
// It must never start before a check-in already stored in that scenario, otherwise state and
// calendar say "not yet" while submit answers 409.
describe('scenario clock after switching back or reloading', () => {
  test('a preset re-opens no earlier than its latest stored check-in, so state, calendar and submit agree', async () => {
    const h = await employee()
    h.advance(90)
    const record = await h.api.attendance.submit(payload())
    assert.equal(record.status, 'HADIR')
    await h.demo.setScenario('LATE')
    await h.demo.setScenario('ON_TIME')
    const state = await h.api.attendance.state()
    assert.equal(state.state, 'SUDAH_ABSEN')
    assert.ok(instantMs(state.serverNow) >= instantMs(record.checkedInAt), 'clock resumes at or after the stored check-in')
    assert.equal(today(await h.api.attendance.calendar('2026-12'))?.kind, 'RECORDED')
    await apiError(h.api.attendance.submit(payload()), 409, 'ALREADY_CHECKED_IN')
  })

  test('a new client on the same storage resumes after the stored check-in; fresh seeds keep the anchor', async () => {
    const first = await employee()
    first.advance(150)
    const record = await first.api.attendance.submit(payload())
    const second = await employee({ storage: first.storage })
    const state = await second.api.attendance.state()
    assert.equal(state.state, 'SUDAH_ABSEN')
    assert.equal(instantMs(state.serverNow), instantMs(record.checkedInAt))
    await second.demo.setScenario('LATE')
    assert.equal(wibParts((await second.api.attendance.state()).serverNow).time, '08:12:00')
  })
})
