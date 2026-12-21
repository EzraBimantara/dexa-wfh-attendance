import { ConfigError } from '../config'
import { describeDbError } from '../database/connection'

/** Kegagalan yang pesannya sudah aman ditampilkan apa adanya. */
export class SafeError extends Error {
  override readonly name = 'SafeError'
}

export function describeFailure(error: unknown): string {
  if (error instanceof ConfigError || error instanceof SafeError) return error.message
  const { code, address, port } = (error ?? {}) as { code?: unknown; address?: unknown; port?: unknown }
  if (code === 'EADDRINUSE') {
    const where = typeof address === 'string' && typeof port === 'number' ? ` ${address}:${port}` : ''
    return `Port${where} sudah dipakai proses lain (EADDRINUSE). Proses itu tidak dihentikan; ubah port di .env atau hentikan secara manual.`
  }
  return describeDbError(error)
}

/**
 * Menjalankan entrypoint. Kegagalan dicetak tanpa stack trace, credential atau teks query, lalu proses
 * keluar dengan kode 1. Bila masih ada handle terbuka, proses dipaksa keluar agar tidak menggantung.
 */
export function runEntrypoint(label: string, main: () => Promise<void>): void {
  main().catch((error: unknown) => {
    console.error(`[${label}] ${describeFailure(error)}`)
    process.exitCode = 1
    setTimeout(() => process.exit(1), 2000).unref()
  })
}
