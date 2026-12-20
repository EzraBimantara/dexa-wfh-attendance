import { ApiError } from '../../api/errors'

// User-facing message of a failed query or action (Riwayat and Profil). Network failures get
// one fixed hint; API errors keep their message.
export function queryIssue(error: unknown): { message: string } | undefined {
  if (!error) return undefined
  if (error instanceof ApiError && error.status === 0) return { message: 'Tidak dapat terhubung. Periksa koneksi Anda, lalu coba lagi.' }
  return { message: error instanceof ApiError ? error.message : 'Data belum dapat dimuat.' }
}

export const isUnauthorized = (error: unknown) => error instanceof ApiError && error.status === 401
export const isAbortError = (error: unknown) => error instanceof Error && error.name === 'AbortError'
