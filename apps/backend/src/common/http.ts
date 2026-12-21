import type { IncomingHttpHeaders } from 'node:http'
import type { AuthContext } from '../auth/session'

/** Prefix route API. Kontrak B0 §4: path relatif terhadap VITE_API_BASE_URL, mis. http://127.0.0.1:3000/api. */
export const API_PREFIX = 'api'

/** Bagian file multipart dari multer (memory storage, lewat FileInterceptor) yang dipakai backend. */
export interface UploadedFile {
  readonly buffer: Buffer
}

/** Bagian request Express yang dipakai backend (tanpa @types/express). */
export interface HttpRequest {
  readonly method: string
  readonly path: string
  readonly headers: IncomingHttpHeaders
  readonly body?: unknown
  /** Query string parser Express 5 "simple": string, atau array bila key diulang. */
  readonly query?: Readonly<Record<string, unknown>>
  /** Diisi FileInterceptor untuk satu file multipart. */
  readonly file?: UploadedFile
  is(type: string): string | false | null
  /** Diisi AuthGuard: identitas sesi valid, atau null untuk route dengan sesi opsional. */
  auth?: AuthContext | null
}

export interface CookieOptions {
  readonly httpOnly: true
  readonly sameSite: 'lax'
  readonly path: '/'
  readonly secure: boolean
  readonly maxAge?: number
}

/** Bagian response Express yang dipakai backend. */
export interface HttpResponse {
  cookie(name: string, value: string, options: CookieOptions): unknown
  clearCookie(name: string, options: CookieOptions): unknown
  setHeader(name: string, value: string): unknown
  status(code: number): { json(body: unknown): unknown }
  /** Body biner; Express menjawab 304 bila ETag cocok dengan If-None-Match. */
  send(body: Buffer): unknown
}
