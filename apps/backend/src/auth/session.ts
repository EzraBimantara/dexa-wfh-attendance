import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { CookieOptions } from '../common/http'
import { avatarUrl } from '../employees/photo'

export type Role = 'EMPLOYEE' | 'ADMIN_HRD'

/** DTO User kontrak B0 §6, sama dengan apps/web/src/types/auth.ts. */
export type User = { id: string; name: string; email: string; avatarUrl: string | null }
  & ({ role: 'EMPLOYEE'; employeeId: string } | { role: 'ADMIN_HRD'; employeeId: null })

/** Identitas request yang lolos validasi sesi. Token mentah hanya hidup di memori request. */
export interface AuthContext {
  readonly user: User
  readonly token: Buffer
  readonly tokenHash: string
}

export const SESSION_COOKIE = 'dexa_session'
export const CSRF_HEADER = 'X-CSRF-Token'
/** Absolut 12 jam tanpa sliding (B0 §3). */
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000
const TOKEN_BYTES = 32

/** HttpOnly, SameSite=Lax, Path=/ (B0 §3); Secure hanya di production (HTTPS). */
export function sessionCookieOptions(secure: boolean): CookieOptions {
  return { httpOnly: true, sameSite: 'lax', path: '/', secure }
}

/** Token opaque 32 byte dari CSPRNG. Cookie berisi base64url-nya; DB hanya menyimpan SHA-256. */
export function issueSessionToken(): { readonly cookie: string; readonly token: Buffer } {
  const token = randomBytes(TOKEN_BYTES)
  return { cookie: token.toString('base64url'), token }
}

/** Nilai cookie → token 32 byte, atau null bila bentuknya tidak mungkin diterbitkan server. */
export function parseSessionToken(value: unknown): Buffer | null {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) return null
  const token = Buffer.from(value, 'base64url')
  return token.length === TOKEN_BYTES && token.toString('base64url') === value ? token : null
}

export function sessionTokenHash(token: Buffer): string {
  return createHash('sha256').update(token).digest('hex')
}

/** X-CSRF-Token = base64url(HMAC-SHA256(secret, token sesi)) (B0 §3): stabil per sesi dan dapat dipulihkan lewat me. */
export function csrfToken(secret: string, token: Buffer): string {
  return createHmac('sha256', secret).update(token).digest('base64url')
}

export function csrfMatches(secret: string, token: Buffer, provided: unknown): boolean {
  if (typeof provided !== 'string') return false
  const expected = Buffer.from(csrfToken(secret, token))
  const actual = Buffer.from(provided)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/** Body login valid: email dinormalisasi seperti B0 dan frontend (trim + lowercase), password apa adanya. */
export function parseCredentials(body: unknown): { readonly email: string; readonly password: string } | null {
  if (typeof body !== 'object' || body === null) return null
  const { email, password } = body as Record<string, unknown>
  if (typeof email !== 'string' || typeof password !== 'string') return null
  const normalized = email.trim().toLowerCase()
  if (normalized.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(normalized)) return null
  if (password.length < 1 || password.length > 128) return null
  return { email: normalized, password }
}

/** Kolom akun yang dibaca saat login dan validasi sesi. */
export interface AccountRow {
  readonly id: string
  readonly role: string
  readonly email: string
  readonly name: string
  readonly isActive: number | boolean
  readonly employeeId: string | null
  readonly employeeDeletedAt: Date | null
  /** 1 bila employees.avatar_storage_key terisi (kolom key sendiri tidak dibaca). */
  readonly hasAvatar: number | string | null
  readonly employeeUpdatedAt: Date | null
}

export interface SessionRow extends AccountRow {
  readonly expiresAt: Date
  readonly revokedAt: Date | null
}

/**
 * Akun yang boleh memiliki sesi: aktif; EMPLOYEE wajib punya baris employees yang belum soft delete,
 * ADMIN_HRD tanpa employee. avatarUrl dihitung sama dengan DTO Employee (B0 §6), HRD selalu null.
 */
export function activeUser(row: AccountRow, apiBaseUrl: string): User | null {
  if (Number(row.isActive) !== 1) return null
  const identity = { id: String(row.id), name: row.name, email: row.email }
  if (row.role === 'ADMIN_HRD') return { ...identity, avatarUrl: null, role: 'ADMIN_HRD', employeeId: null }
  if (row.role === 'EMPLOYEE' && row.employeeId !== null && row.employeeDeletedAt === null) {
    const employeeId = String(row.employeeId)
    const avatar = row.employeeUpdatedAt ? avatarUrl(apiBaseUrl, employeeId, Number(row.hasAvatar) === 1, row.employeeUpdatedAt) : null
    return { ...identity, avatarUrl: avatar, role: 'EMPLOYEE', employeeId }
  }
  return null
}

/** Syarat B0 §3: sesi ada, belum dicabut, belum kedaluwarsa menurut waktu server, dan akunnya masih aktif. */
export function sessionUser(row: SessionRow | undefined, now: Date, apiBaseUrl: string): User | null {
  if (!row || row.revokedAt !== null || row.expiresAt.getTime() <= now.getTime()) return null
  return activeUser(row, apiBaseUrl)
}
