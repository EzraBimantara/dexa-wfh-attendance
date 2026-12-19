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

export function demoLabel(value: DemoScenario): string {
  return demoOptions.find(option => option.value === value)?.label ?? value
}
