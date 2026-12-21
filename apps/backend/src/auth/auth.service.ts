import { Inject, Injectable, type OnModuleInit } from '@nestjs/common'
import { randomBytes } from 'node:crypto'
import { DataSource } from 'typeorm'
import { hashPassword, verifyPassword } from '../common/password'
import { API_CONFIG, type ApiConfig } from '../config'
import {
  SESSION_TTL_MS, activeUser, issueSessionToken, parseCredentials, sessionTokenHash, sessionUser,
  type AccountRow, type AuthContext, type SessionRow, type User,
} from './session'

const ACCOUNT_COLUMNS = `u.id, u.role, u.email, u.name, u.is_active AS isActive,
  e.id AS employeeId, e.deleted_at AS employeeDeletedAt,
  (e.avatar_storage_key IS NOT NULL) AS hasAvatar, e.updated_at AS employeeUpdatedAt`

export interface IssuedSession {
  readonly user: User
  readonly cookie: string
  readonly token: Buffer
}

interface Queryable {
  query(sql: string, parameters?: unknown[]): Promise<unknown>
}

/**
 * Dipakai transaksi deaktivasi dan soft delete B3: cabut semua sesi aktif user dengan manager transaksi
 * tersebut, sehingga cookie lama langsung ditolak. Reaktivasi tidak menghidupkannya kembali.
 */
export async function revokeUserSessions(runner: Queryable, userId: string, now: Date): Promise<void> {
  await runner.query('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [now, userId])
}

@Injectable()
export class AuthService implements OnModuleInit {
  private dummyHash?: Promise<string>

  constructor(
    private readonly dataSource: DataSource,
    @Inject(API_CONFIG) private readonly config: Pick<ApiConfig, 'apiBaseUrl'>,
  ) {}

  /** Hash dummy disiapkan saat start agar login pertama dengan email tak dikenal tidak lebih lambat. */
  onModuleInit(): void {
    void this.dummy()
  }

  /**
   * Login B0 §3. Tepat satu verifikasi scrypt per body valid; email tidak dikenal atau hash NULL memakai hash
   * dummy. Alasan gagal apa pun menghasilkan null. Kegagalan DB tetap dilempar agar menjadi 500, bukan 401.
   */
  async login(body: unknown, now: Date): Promise<IssuedSession | null> {
    const credentials = parseCredentials(body)
    if (!credentials) return null
    const [account] = await this.query<AccountRow & { readonly passwordHash: string | null }>(
      `SELECT ${ACCOUNT_COLUMNS}, u.password_hash AS passwordHash
       FROM users u LEFT JOIN employees e ON e.user_id = u.id WHERE u.email = ?`,
      [credentials.email],
    )
    const verified = await verifyPassword(credentials.password, account?.passwordHash ?? await this.dummy())
    const user = verified && account ? activeUser(account, this.config.apiBaseUrl) : null
    if (!user) return null
    const { cookie, token } = issueSessionToken()
    await this.dataSource.query(
      'INSERT INTO sessions (token_hash, user_id, created_at, expires_at, revoked_at) VALUES (?, ?, ?, ?, NULL)',
      [sessionTokenHash(token), user.id, now, new Date(now.getTime() + SESSION_TTL_MS)],
    )
    return { user, cookie, token }
  }

  /** Validasi sesi per request terhadap status akun terkini. Hanya membaca. */
  async authenticate(token: Buffer, now: Date): Promise<AuthContext | null> {
    const tokenHash = sessionTokenHash(token)
    const [row] = await this.query<SessionRow>(
      `SELECT s.expires_at AS expiresAt, s.revoked_at AS revokedAt, ${ACCOUNT_COLUMNS}
       FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN employees e ON e.user_id = u.id
       WHERE s.token_hash = ?`,
      [tokenHash],
    )
    const user = sessionUser(row, now, this.config.apiBaseUrl)
    return user ? { user, token, tokenHash } : null
  }

  /** Logout: isi revoked_at sesi ini. Sesi yang sudah dicabut tidak diubah. */
  async revoke(tokenHash: string, now: Date): Promise<void> {
    await this.dataSource.query('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL', [now, tokenHash])
  }

  private dummy(): Promise<string> {
    this.dummyHash ??= hashPassword(randomBytes(32).toString('base64url'))
    return this.dummyHash
  }

  private async query<T>(sql: string, parameters: unknown[]): Promise<T[]> {
    return (await this.dataSource.query(sql, parameters)) as T[]
  }
}
