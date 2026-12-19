import type { ApiError as ApiErrorContract } from '../types'

export class ApiError extends Error implements ApiErrorContract {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly fields?: Readonly<Record<string, readonly string[]>>,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export function normalizeError(error: unknown): Error {
  if (error instanceof ApiError || (error instanceof Error && error.name === 'AbortError')) return error
  return new ApiError(0, 'NETWORK_ERROR', 'Tidak dapat terhubung. Silakan coba lagi.')
}

export function notImplemented(): never {
  throw new ApiError(501, 'NOT_IMPLEMENTED', 'Operasi ini belum tersedia pada Slice 0.')
}
