// Display-only formatting. Attendance decisions use serverNow and rules.ts, never this module.
const wibDateTime = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
})

export function formatWibDateTime(epochMs: number): string {
  return `${wibDateTime.format(new Date(epochMs))} WIB`
}
