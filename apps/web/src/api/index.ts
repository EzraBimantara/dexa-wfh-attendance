import type { ApiClient } from './client'
import { selectAdapter } from './select-adapter'
import { ApiError, normalizeError } from './errors'

let bootstrap: Promise<ApiClient> | undefined
const notices = new Set<string>()
export function getApiNotices(): readonly string[] { return [...notices] }

export function getApiClient(): Promise<ApiClient> {
  // Shared promise prevents StrictMode/re-render from creating another seed or clock.
  bootstrap ??= selectAdapter({
    mode: import.meta.env.VITE_API_MODE,
    baseUrl: import.meta.env.VITE_API_BASE_URL,
    dev: import.meta.env.DEV,
  }, {
    // Compile-time gate as for the demo panel (AppShell): an HTTP build drops the mock adapter, its
    // seed fixtures and demo controls entirely. selectAdapter only calls this loader in mock mode.
    mock: import.meta.env.VITE_API_MODE !== 'mock'
      ? () => Promise.reject(new ApiError(422, 'INVALID_API_MODE', 'Adapter mock tidak tersedia pada build ini.'))
      : async dev => {
        const { createMockClient } = await import('./mock')
        let storage: Storage | undefined
        try { storage = window.localStorage } catch { /* Store reports memory fallback. */ }
        return createMockClient({ dev, storage, notice: notice => notices.add(notice === 'MEMORY_ONLY'
          ? 'Penyimpanan lokal tidak tersedia. Data simulasi hanya bertahan selama tab terbuka.'
          : 'Dataset lokal tidak kompatibel. Data simulasi dibuat ulang.') })
      },
    http: async baseUrl => (await import('./http')).createHttpClient(baseUrl),
  }).catch((error: unknown) => { bootstrap = undefined; throw normalizeError(error) })
  return bootstrap
}
