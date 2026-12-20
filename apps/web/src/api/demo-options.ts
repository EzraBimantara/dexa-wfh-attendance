import type { DemoScenario } from '../types'

// Labels for the DEV + mock demo panel. The clock anchors themselves live in mock/clock.ts.
export const demoOptions: readonly { value: DemoScenario; label: string; hint: string }[] = [
  { value: 'BEFORE_OPEN', label: 'Sebelum buka', hint: 'Jumat 05.30 WIB' },
  { value: 'ON_TIME', label: 'Tepat waktu', hint: 'Jumat 07.30 WIB' },
  { value: 'LATE', label: 'Terlambat', hint: 'Jumat 08.12 WIB' },
  { value: 'CLOSED', label: 'Ditutup', hint: 'Jumat 17.30 WIB' },
  { value: 'WEEKEND', label: 'Akhir pekan', hint: 'Sabtu 07.30 WIB' },
  { value: 'REAL', label: 'Waktu aktual', hint: 'Mengikuti jam server' },
]

// Simulated location for DEV + mock only. The UI offers it solely as an explicit choice and
// labels it; HTTP never fabricates coordinates. The adapter stores only the coarse label.
export const DEMO_LOCATION = {
  latitude: -7.2575, longitude: 112.7521, accuracyMeters: 18, label: 'Lokasi simulasi (Surabaya)',
} as const

export function demoLabel(value: DemoScenario): string {
  return demoOptions.find(option => option.value === value)?.label ?? value
}
