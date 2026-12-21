import { IDEMPOTENCY_HEADER, REPLAYED_HEADER } from './attendance/check-in'
import { CSRF_HEADER } from './auth/session'

/**
 * CORS API: hanya origin web yang dikonfigurasi, dengan cookie. Preflight mengizinkan header custom kontrak
 * (`X-CSRF-Token`, `Idempotency-Key`); browser boleh membaca `X-CSRF-Token` dan `Idempotency-Replayed`.
 */
export function corsOptions(webOrigin: string): {
  origin: string[]
  credentials: true
  allowedHeaders: string[]
  exposedHeaders: string[]
} {
  return {
    origin: [webOrigin],
    credentials: true,
    allowedHeaders: ['Content-Type', CSRF_HEADER, IDEMPOTENCY_HEADER],
    exposedHeaders: [CSRF_HEADER, REPLAYED_HEADER],
  }
}
