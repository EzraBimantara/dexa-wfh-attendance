import { Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common'
import { API_CONFIG, type ApiConfig } from '../config'
import { invalidCredentials, unauthenticated } from '../common/errors'
import type { CookieOptions, HttpRequest, HttpResponse } from '../common/http'
import { OptionalSession, Public } from './auth.guard'
import { AuthService } from './auth.service'
import { CSRF_HEADER, SESSION_COOKIE, SESSION_TTL_MS, csrfToken, sessionCookieOptions, type User } from './session'

/** auth.login, auth.me dan auth.logout (B0 §5 #1–3) di bawah prefix /api. */
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Req() request: HttpRequest, @Res({ passthrough: true }) response: HttpResponse): Promise<User> {
    // Hanya JSON: form lintas situs tidak dapat mengirim kredensial ke login.
    const session = request.is('application/json') ? await this.auth.login(request.body, new Date()) : null
    if (!session) throw invalidCredentials()
    // Token mentah hanya dikirim lewat cookie HttpOnly, setelah baris sesi tersimpan.
    response.cookie(SESSION_COOKIE, session.cookie, { ...this.cookieOptions(), maxAge: SESSION_TTL_MS })
    response.setHeader(CSRF_HEADER, csrfToken(this.config.csrfSecret, session.token))
    return session.user
  }

  /** Reload: sesi dipulihkan dari cookie, dan token CSRF yang sama dikirim ulang. Tidak menulis ke DB. */
  @Get('me')
  me(@Req() request: HttpRequest, @Res({ passthrough: true }) response: HttpResponse): User {
    if (!request.auth) throw unauthenticated()
    response.setHeader(CSRF_HEADER, csrfToken(this.config.csrfSecret, request.auth.token))
    return request.auth.user
  }

  /** Idempoten: tanpa sesi valid tetap 204. Dengan sesi valid, AuthGuard sudah memeriksa CSRF. */
  @OptionalSession()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() request: HttpRequest, @Res({ passthrough: true }) response: HttpResponse): Promise<void> {
    if (request.auth) await this.auth.revoke(request.auth.tokenHash, new Date())
    response.clearCookie(SESSION_COOKIE, this.cookieOptions())
  }

  private cookieOptions(): CookieOptions {
    return sessionCookieOptions(this.config.nodeEnv === 'production')
  }
}
