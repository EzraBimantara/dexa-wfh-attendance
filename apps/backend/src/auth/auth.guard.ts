import { Inject, Injectable, SetMetadata, type CanActivate, type ExecutionContext } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { parse as parseCookies } from 'cookie'
import { API_CONFIG, type ApiConfig } from '../config'
import { csrfInvalid, forbidden, unauthenticated } from '../common/errors'
import type { HttpRequest, HttpResponse } from '../common/http'
import { AuthService } from './auth.service'
import { SESSION_COOKIE, csrfMatches, parseSessionToken, sessionCookieOptions, type Role } from './session'

type AuthMode = 'public' | 'optional'
const AUTH_MODE = 'dexa:auth-mode'
const ROLES = 'dexa:roles'
const MUTATIONS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** Route tanpa sesi (login, health). Mutasinya tetap wajib Origin web yang sah. */
export const Public = () => SetMetadata(AUTH_MODE, 'public')
/** Sesi dibaca bila ada (logout idempoten); CSRF hanya diwajibkan bila sesinya valid. */
export const OptionalSession = () => SetMetadata(AUTH_MODE, 'optional')
/** Batasi route ke role tertentu. Tanpa metadata, semua role yang bersesi diizinkan. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles)

/**
 * Guard global API HTTP. Route bersesi adalah default, sehingga route baru tidak terbuka tanpa sengaja.
 * Urutan: Origin mutasi (403) → sesi (401) → CSRF mutasi (403) → role (403).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(AuthService) private readonly sessions: Pick<AuthService, 'authenticate'>,
    @Inject(API_CONFIG) private readonly config: Pick<ApiConfig, 'nodeEnv' | 'webOrigin' | 'csrfSecret'>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()]
    const http = context.switchToHttp()
    const request = http.getRequest<HttpRequest>()
    const mutation = MUTATIONS.has(request.method)
    // Proteksi CSRF login dan lapis kedua mutasi: hanya origin web yang dikonfigurasi; tanpa Origin ditolak.
    if (mutation && request.headers.origin !== this.config.webOrigin) throw csrfInvalid()
    const mode = this.reflector.getAllAndOverride<AuthMode | undefined>(AUTH_MODE, targets)
    if (mode === 'public') return true

    const cookie = request.headers.cookie === undefined ? undefined : parseCookies(request.headers.cookie)[SESSION_COOKIE]
    const token = parseSessionToken(cookie)
    const auth = token ? await this.sessions.authenticate(token, new Date()) : null
    request.auth = auth
    if (!auth) {
      if (mode === 'optional') return true
      if (cookie !== undefined) {
        http.getResponse<HttpResponse>().clearCookie(SESSION_COOKIE, sessionCookieOptions(this.config.nodeEnv === 'production'))
      }
      throw unauthenticated()
    }
    // Token CSRF harus milik sesi ini; bila salah, sesi tidak diubah.
    if (mutation && !csrfMatches(this.config.csrfSecret, auth.token, request.headers['x-csrf-token'])) throw csrfInvalid()
    // Role selalu dari DB, tidak pernah dari payload client.
    const roles = this.reflector.getAllAndOverride<readonly Role[] | undefined>(ROLES, targets)
    if (roles?.length && !roles.includes(auth.user.role)) throw forbidden()
    return true
  }
}
