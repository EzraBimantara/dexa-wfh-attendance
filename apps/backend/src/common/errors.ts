import { Catch, HttpException, Logger, type ArgumentsHost } from '@nestjs/common'
import { BaseExceptionFilter } from '@nestjs/core'
import { API_PREFIX, type HttpRequest, type HttpResponse } from './http'

/** Body error kontrak B0 §10. Status diambil dari status HTTP; tanpa stack trace, path, SQL atau hash. */
export interface ErrorBody {
  readonly code: string
  readonly message: string
  readonly fields?: Readonly<Record<string, readonly string[]>>
}

/** Error API yang body-nya aman dikirim apa adanya. */
export class ApiException extends HttpException {
  constructor(status: number, readonly body: ErrorBody) {
    super(body, status)
  }
}

export const unauthenticated = (): ApiException =>
  new ApiException(401, { code: 'UNAUTHENTICATED', message: 'Silakan masuk terlebih dahulu.' })
export const invalidCredentials = (): ApiException =>
  new ApiException(401, { code: 'INVALID_CREDENTIALS', message: 'Email atau kata sandi tidak sesuai, atau akun tidak tersedia.' })
export const forbidden = (): ApiException =>
  new ApiException(403, { code: 'FORBIDDEN', message: 'Anda tidak memiliki akses ke fitur ini.' })
export const csrfInvalid = (): ApiException =>
  new ApiException(403, { code: 'CSRF_TOKEN_INVALID', message: 'Permintaan tidak dapat diverifikasi. Muat ulang halaman lalu coba lagi.' })

const NOT_FOUND: ErrorBody = { code: 'NOT_FOUND', message: 'Resource tidak ditemukan.' }
const VALIDATION_ERROR: ErrorBody = { code: 'VALIDATION_ERROR', message: 'Data yang dikirim tidak valid.' }
const INTERNAL_ERROR: ErrorBody = { code: 'INTERNAL_ERROR', message: 'Terjadi kesalahan pada server. Coba lagi nanti.' }
const LOGIN_PATH = `/${API_PREFIX}/auth/login`

function routePath(path: string): string {
  return path.toLowerCase().replace(/\/+$/, '')
}

export function isApiPath(path: string): boolean {
  const route = routePath(path)
  return route === `/${API_PREFIX}` || route.startsWith(`/${API_PREFIX}/`)
}

/** Error body-parser (mis. 413 atau 415) yang tidak dibungkus Nest menjadi HttpException. */
function clientErrorStatus(error: unknown): number | undefined {
  const { status, expose } = (error ?? {}) as { status?: unknown; expose?: unknown }
  return typeof status === 'number' && expose === true && status >= 400 && status < 500 ? status : undefined
}

/**
 * Exception → ErrorBody B0. Body rusak, tipe konten salah atau terlalu besar menjadi 422 VALIDATION_ERROR
 * (B0 §4), kecuali pada login yang selalu 401 INVALID_CREDENTIALS generik (B0 §3). Selain itu 500.
 */
export function errorResponse(exception: unknown, request: { readonly method: string; readonly path: string }): { status: number; body: ErrorBody } {
  if (exception instanceof ApiException) return { status: exception.getStatus(), body: exception.body }
  const status = exception instanceof HttpException ? exception.getStatus() : clientErrorStatus(exception)
  if (status === 401) return { status, body: unauthenticated().body }
  if (status === 403) return { status, body: forbidden().body }
  if (status === 404) return { status, body: NOT_FOUND }
  if (status !== undefined && status >= 400 && status < 500) {
    const login = request.method === 'POST' && routePath(request.path) === LOGIN_PATH
    return login ? { status: 401, body: invalidCredentials().body } : { status: 422, body: VALIDATION_ERROR }
  }
  return { status: 500, body: INTERNAL_ERROR }
}

/** Kode untuk log server: code ErrorBody, code error Node/driver, atau nama error. Tanpa pesan, SQL atau stack. */
export function failureCode(error: unknown): string {
  if (error instanceof ApiException) return error.body.code
  const { code, name } = (error ?? {}) as { code?: unknown; name?: unknown }
  return typeof code === 'string' ? code : typeof name === 'string' ? name : 'unknown'
}

/** Filter global. Route di luar /api (GET /health B1) memakai perilaku bawaan Nest. */
@Catch()
export class ApiExceptionFilter extends BaseExceptionFilter {
  private readonly logger = new Logger('Api')

  override catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp()
    const request = http.getRequest<HttpRequest>()
    if (host.getType() !== 'http' || !isApiPath(request.path)) return super.catch(exception, host)
    const { status, body } = errorResponse(exception, request)
    // Log server hanya method, path dan kode error: tanpa parameter SQL, cookie, token atau stack trace.
    if (status >= 500) this.logger.error(`${request.method} ${request.path} gagal (${failureCode(exception)})`)
    http.getResponse<HttpResponse>().status(status).json(body)
  }
}
