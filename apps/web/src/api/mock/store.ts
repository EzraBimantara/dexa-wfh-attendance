import type { AttendanceLocation, DemoScenario, Instant, LocalDate, User } from '../../types'
import { datasetSchema, envelopeSchema } from './schema'
import type { Dataset, Envelope } from './schema'
import { createSeed } from './seed'

export const STORAGE_KEY = 'dexa.wfh.mock.v1'
export interface StoragePort { getItem(key: string): string | null; setItem(key: string, value: string): void }
export type StorageNotice = 'MEMORY_ONLY' | 'DATA_RESET'

export class MockStore {
  private envelope: Envelope = { version: 1, scenarios: {} }
  private storage?: StoragePort
  // These fields deliberately have no persistence path.
  session: User | null = null
  readonly photos = new Map<DemoScenario, Map<string, Blob>>()
  readonly locations = new Map<DemoScenario, Map<string, AttendanceLocation>>()
  // Idempotency keys per scenario: "<employeeId>:<key>" -> payload fingerprint + record id.
  readonly idempotency = new Map<DemoScenario, Map<string, { fingerprint: string; recordId: string }>>()
  // Profile photos per scenario: employeeId -> object URL of the adapter's own Blob copy. Kept
  // apart from attendance evidence; the persisted dataset keeps avatarUrl null.
  readonly profilePhotos = new Map<DemoScenario, Map<string, string>>()

  constructor(storage?: StoragePort, private readonly notice: (value: StorageNotice) => void = () => {}) {
    this.storage = storage
    if (!storage) { notice('MEMORY_ONLY'); return }
    try {
      const raw = storage.getItem(STORAGE_KEY)
      if (raw) {
        const parsed = envelopeSchema.safeParse(JSON.parse(raw))
        if (parsed.success && Object.entries(parsed.data.scenarios).every(([key, data]) => key === data?.scenario)) {
          this.envelope = parsed.data
        } else notice('DATA_RESET')
      }
    } catch {
      // Keep usable memory even for blocked storage or malformed JSON.
      this.storage = undefined
      notice('MEMORY_ONLY')
    }
  }

  bootstrap(scenario: DemoScenario, now: Instant): Dataset {
    const existing = this.envelope.scenarios[scenario]
    if (existing) return existing
    const dataset = createSeed(scenario, now)
    this.save(dataset)
    return this.envelope.scenarios[scenario]!
  }

  save(dataset: Dataset): void {
    const safe = datasetSchema.parse(dataset)
    this.envelope.scenarios[safe.scenario] = safe
    if (!this.storage) return
    try { this.storage.setItem(STORAGE_KEY, JSON.stringify(envelopeSchema.parse(this.envelope))) }
    catch { this.storage = undefined; this.notice('MEMORY_ONLY') }
  }

  reset(scenario: DemoScenario, now: Instant): Dataset {
    const dataset = createSeed(scenario, now)
    this.clearSession()
    this.photos.delete(scenario)
    this.locations.delete(scenario)
    this.idempotency.delete(scenario)
    for (const url of this.profilePhotos.get(scenario)?.values() ?? []) URL.revokeObjectURL(url)
    this.profilePhotos.delete(scenario)
    this.save(dataset)
    return this.envelope.scenarios[scenario]!
  }

  clearSession(): void { this.session = null }
}

export function isEligible(dataset: Dataset, employeeId: string, date: LocalDate): boolean {
  const employee = dataset.employees.find(row => row.id === employeeId)
  return !!employee && date >= employee.eligibleFrom && dataset.activeIntervals.some(interval =>
    interval.employeeId === employeeId && date >= interval.from && (!interval.to || date < interval.to))
}
