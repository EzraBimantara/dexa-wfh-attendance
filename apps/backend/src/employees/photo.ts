import { randomUUID } from 'node:crypto'
import { crc32 } from 'node:zlib'
import sharp from 'sharp'
import { ApiException } from '../common/errors'

/**
 * Foto profil (B0 §8): satu file `profilePhoto` JPEG/PNG maksimal 2 MiB. Isi diperiksa dari byte; MIME dan nama
 * file dari client diabaikan. Urutannya magic byte dan header dimensi (port apps/web/src/lib/files/evidence.ts),
 * struktur container (PNG utuh sampai IEND dengan CRC benar, JPEG dengan frame, scan dan EOI), lalu decode seluruh
 * piksel dengan sharp. Helper yang sama dipakai foto bukti absensi (5 MiB); batas byte dicek pemanggil lebih dulu.
 */
export const PROFILE_PHOTO_FIELD = 'profilePhoto'
export const PROFILE_PHOTO_MAX_BYTES = 2 * 1024 * 1024
/** Lebar × tinggi maksimal: foto ponsel 50 MP masih diterima, bom dekompresi ditolak dari header sebelum decode. */
export const PHOTO_MAX_PIXELS = 50_000_000

// Setiap upload di-decode sekali lalu dibuang; cache operasi libvips hanya akan menahan memori.
sharp.cache(false)

export type PhotoMime = 'image/jpeg' | 'image/png'
export type PhotoIssue = 'EMPTY' | 'UNSUPPORTED_TYPE' | 'UNREADABLE'
export type PhotoInspection =
  | { readonly ok: true; readonly mime: PhotoMime; readonly width: number; readonly height: number }
  | { readonly ok: false; readonly issue: PhotoIssue }

/** Sama dengan profilePhotoMessages di evidence.ts. */
export const photoMessages = {
  EMPTY: 'File foto kosong. Pilih file lain.',
  TOO_LARGE: 'Ukuran foto profil maksimal 2 MB.',
  UNSUPPORTED_TYPE: 'Gunakan foto berformat JPG atau PNG.',
  UNREADABLE: 'Foto tidak dapat dibaca. Pilih file lain.',
  REQUIRED: 'Foto profil wajib diisi.',
} as const

interface Size { readonly width: number; readonly height: number }

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const JPEG_EOI = Buffer.from([0xff, 0xd9])

function sniff(bytes: Buffer): PhotoMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= PNG_SIGNATURE.length && bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return 'image/png'
  return null
}

// PNG: chunk pertama IHDR 13 byte berdimensi > 0, setiap chunk lengkap dengan CRC benar, minimal satu IDAT,
// lalu IEND. Data setelah IEND diabaikan seperti decoder.
function png(bytes: Buffer): Size | null {
  let offset = PNG_SIGNATURE.length
  let size: Size | null = null
  let data = false
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset)
    const end = offset + 12 + length
    if (end > bytes.length) return null
    const type = bytes.toString('latin1', offset + 4, offset + 8)
    if (crc32(bytes.subarray(offset + 4, offset + 8 + length)) !== bytes.readUInt32BE(offset + 8 + length)) return null
    if (!size) {
      if (type !== 'IHDR' || length !== 13) return null
      size = { width: bytes.readUInt32BE(offset + 8), height: bytes.readUInt32BE(offset + 12) }
      if (!size.width || !size.height) return null
    } else if (type === 'IDAT') {
      data = true
    } else if (type === 'IEND') {
      return data ? size : null
    }
    offset = end
  }
  return null
}

// JPEG: telusuri segmen marker seperti evidence.ts. Frame SOFn wajib ada sebelum scan (SOS), dan setelah
// scan harus ada EOI. File terpotong kehilangan EOI dan ditolak.
function jpeg(bytes: Buffer): Size | null {
  let offset = 2
  let size: Size | null = null
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null
    let marker = bytes[offset + 1] ?? 0
    while (marker === 0xff && offset + 2 < bytes.length) {
      offset++
      marker = bytes[offset + 1] ?? 0
    }
    if (marker === 0xd9) return null
    // Marker tanpa panjang (TEM, RSTn, SOI).
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2
      continue
    }
    if (offset + 4 > bytes.length) return null
    const length = bytes.readUInt16BE(offset + 2)
    if (length < 2 || offset + 2 + length > bytes.length) return null
    const frame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    if (frame) {
      if (length < 8) return null
      size = { width: bytes.readUInt16BE(offset + 7), height: bytes.readUInt16BE(offset + 5) }
      if (!size.width || !size.height) return null
    }
    if (marker === 0xda) return size && bytes.lastIndexOf(JPEG_EOI) >= offset + 2 + length ? size : null
    offset += 2 + length
  }
  return null
}

/**
 * Decode seluruh piksel dengan sharp (libvips). `failOn: 'warning'` adalah level yang dianjurkan sharp untuk input
 * tidak tepercaya: data rusak, file terpotong dan gambar di atas batas piksel ditolak. Format yang dibaca decoder
 * harus sama dengan hasil sniff. Keluaran hanya kanal pertama agar memori kecil, lalu dibuang.
 */
async function decodes(bytes: Buffer, mime: PhotoMime): Promise<boolean> {
  try {
    const image = sharp(bytes, { failOn: 'warning', limitInputPixels: PHOTO_MAX_PIXELS })
    const { format } = await image.metadata()
    if (format !== (mime === 'image/png' ? 'png' : 'jpeg')) return false
    await image.extractChannel(0).raw().toBuffer()
    return true
  } catch {
    return false
  }
}

/** Ukuran byte dicek multer saat menerima upload (413); di sini hanya isi file. */
export async function inspectPhoto(bytes: Buffer): Promise<PhotoInspection> {
  if (bytes.length === 0) return { ok: false, issue: 'EMPTY' }
  const mime = sniff(bytes)
  if (!mime) return { ok: false, issue: 'UNSUPPORTED_TYPE' }
  const size = mime === 'image/png' ? png(bytes) : jpeg(bytes)
  return size && await decodes(bytes, mime) ? { ok: true, mime, ...size } : { ok: false, issue: 'UNREADABLE' }
}

export interface AcceptedPhoto { readonly bytes: Buffer; readonly mime: PhotoMime }

const photoField = (message: string): Record<string, string[]> => ({ [PROFILE_PHOTO_FIELD]: [message] })

export const photoTooLarge = (): ApiException =>
  new ApiException(413, { code: 'PHOTO_TOO_LARGE', message: photoMessages.TOO_LARGE, fields: photoField(photoMessages.TOO_LARGE) })
export const photoRequired = (): ApiException =>
  new ApiException(422, { code: 'VALIDATION_ERROR', message: photoMessages.REQUIRED, fields: photoField(photoMessages.REQUIRED) })

/** File opsional → foto tervalidasi, atau 413/422 dengan `fields.profilePhoto` (B0 §8). */
export async function acceptPhoto(file: { readonly buffer: Buffer } | undefined): Promise<AcceptedPhoto | null> {
  if (!file) return null
  if (file.buffer.length > PROFILE_PHOTO_MAX_BYTES) throw photoTooLarge()
  const inspection = await inspectPhoto(file.buffer)
  if (!inspection.ok) {
    const message = photoMessages[inspection.issue]
    throw new ApiException(422, { code: 'INVALID_PHOTO', message, fields: photoField(message) })
  }
  return { bytes: file.buffer, mime: inspection.mime }
}

/**
 * Key storage avatar dibuat server: `avatars/<uuid>.<ext>` relatif terhadap STORAGE_ROOT, terpisah dari
 * foto bukti `attendance/...`. Hanya key berpola ini yang pernah dibaca atau dihapus.
 */
const AVATAR_KEY = /^avatars\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|png)$/

export function newAvatarKey(mime: PhotoMime): string {
  return `avatars/${randomUUID()}.${mime === 'image/png' ? 'png' : 'jpg'}`
}

export function isAvatarKey(key: unknown): key is string {
  return typeof key === 'string' && AVATAR_KEY.test(key)
}

/** B0 §6: `{base}/employees/{id}/avatar?v={updated_at ms}` bila avatar ada; v mencegah cache avatar lama. */
export function avatarUrl(apiBaseUrl: string, employeeId: string, hasAvatar: boolean, updatedAt: Date): string | null {
  return hasAvatar ? `${apiBaseUrl}/employees/${employeeId}/avatar?v=${updatedAt.getTime()}` : null
}
