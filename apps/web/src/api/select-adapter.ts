import type { ApiClient } from './client'
import { ApiError } from './errors'

export type ApiConfig = { mode?: string; baseUrl?: string; dev: boolean }
export type AdapterLoaders = {
  mock: (dev: boolean) => Promise<ApiClient>
  http: (baseUrl: string) => Promise<ApiClient>
}

export async function selectAdapter(config: ApiConfig, loaders: AdapterLoaders): Promise<ApiClient> {
  if (config.mode === 'mock') return loaders.mock(config.dev)
  if (config.mode !== 'http') throw new ApiError(422, 'INVALID_API_MODE', 'VITE_API_MODE wajib mock atau http.')
  let url: URL
  try { url = new URL(config.baseUrl ?? '') } catch {
    throw new ApiError(422, 'INVALID_API_BASE_URL', 'Mode HTTP memerlukan VITE_API_BASE_URL yang valid.')
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new ApiError(422, 'INVALID_API_BASE_URL', 'Base URL harus HTTP(S) tanpa credential.')
  }
  return loaders.http(url.href)
}
