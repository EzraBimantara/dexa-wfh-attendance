import { deferredClient } from '../deferred-client'
import type { ApiClient } from '../client'
import { ApiError } from '../errors'

// Transport/DTO/multipart integration belongs to S4. Selection validates baseUrl.
export function createHttpClient(baseUrl: string): ApiClient {
  if (!URL.canParse(baseUrl)) throw new ApiError(422, 'INVALID_API_BASE_URL', 'Base URL tidak valid.')
  return deferredClient()
}
