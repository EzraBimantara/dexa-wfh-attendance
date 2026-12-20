// Framework-free checks for attendance evidence photos. The mock adapter uses them as the
// server-side validation and CameraCapture uses them for early feedback, so both agree on
// the same rules. Nothing here logs, stores or uploads file content.

export const EVIDENCE_MAX_BYTES = 5 * 1024 * 1024
export const EVIDENCE_TYPES = ['image/jpeg', 'image/png'] as const
export type EvidenceType = (typeof EVIDENCE_TYPES)[number]
export type EvidenceIssue = 'EMPTY' | 'TOO_LARGE' | 'UNSUPPORTED_TYPE' | 'UNREADABLE'
export type EvidenceInspection =
  | { ok: true; type: EvidenceType; width: number; height: number }
  | { ok: false; issue: EvidenceIssue }

export const evidenceMessages: Record<EvidenceIssue, string> = {
  EMPTY: 'File foto kosong. Ambil ulang atau pilih file lain.',
  TOO_LARGE: 'Ukuran foto maksimal 5 MB.',
  UNSUPPORTED_TYPE: 'Gunakan foto berformat JPG atau PNG.',
  UNREADABLE: 'Foto tidak dapat dibaca. Ambil ulang atau pilih file lain.',
}

// Profile photo (employees.updateOwnPhoto): JPG/PNG, 2 MiB, never attendance evidence.
export const PROFILE_PHOTO_MAX_BYTES = 2 * 1024 * 1024
export const profilePhotoMessages: Record<EvidenceIssue, string> = {
  EMPTY: 'File foto kosong. Pilih file lain.',
  TOO_LARGE: 'Ukuran foto profil maksimal 2 MB.',
  UNSUPPORTED_TYPE: 'Gunakan foto berformat JPG atau PNG.',
  UNREADABLE: 'Foto tidak dapat dibaca. Pilih file lain.',
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const

// The declared MIME type and file name are never trusted; only the leading bytes count.
export function sniffImageType(bytes: Uint8Array): EvidenceType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((value, index) => bytes[index] === value)) return 'image/png'
  return null
}

function uint16(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0)
}

function uint32(bytes: Uint8Array, offset: number): number {
  return (((bytes[offset] ?? 0) << 24) >>> 0) + ((bytes[offset + 1] ?? 0) << 16) + ((bytes[offset + 2] ?? 0) << 8) + (bytes[offset + 3] ?? 0)
}

// JPEG: walk the marker segments until a start-of-frame (SOFn) header that carries the
// dimensions. A file that reaches the scan data or the end of the image (EOI) without a frame
// header is not readable; a decoder stops there too.
function jpegDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  let offset = 2
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) return null
    let marker = bytes[offset + 1] ?? 0
    while (marker === 0xff && offset + 2 < bytes.length) { offset++; marker = bytes[offset + 1] ?? 0 }
    if (marker === 0xda || marker === 0xd9) return null
    // Standalone markers (TEM, RSTn, SOI) have no length field.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { offset += 2; continue }
    const length = uint16(bytes, offset + 2)
    if (length < 2) return null
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    if (isFrame) {
      // The segment itself must hold the fixed frame fields (length, precision, height, width,
      // component count); otherwise the "size" would be read from the next segment.
      if (length < 8 || offset + 8 >= bytes.length) return null
      const height = uint16(bytes, offset + 5)
      const width = uint16(bytes, offset + 7)
      return width > 0 && height > 0 ? { width, height } : null
    }
    offset += 2 + length
  }
  return null
}

// PNG: the first chunk must be a 13-byte IHDR with non-zero width and height.
function pngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24 || uint32(bytes, 8) !== 13) return null
  if (String.fromCharCode(bytes[12] ?? 0, bytes[13] ?? 0, bytes[14] ?? 0, bytes[15] ?? 0) !== 'IHDR') return null
  const width = uint32(bytes, 16)
  const height = uint32(bytes, 20)
  return width > 0 && height > 0 ? { width, height } : null
}

export function readImageHeader(bytes: Uint8Array): { type: EvidenceType; width: number; height: number } | null {
  const type = sniffImageType(bytes)
  if (!type) return null
  const size = type === 'image/jpeg' ? jpegDimensions(bytes) : pngDimensions(bytes)
  return size ? { type, ...size } : null
}

// Size is checked before reading so an oversized file is never loaded into memory. Profile
// photos use the same checks with their own limit (PROFILE_PHOTO_MAX_BYTES).
export async function inspectEvidence(file: Blob, maxBytes: number = EVIDENCE_MAX_BYTES): Promise<EvidenceInspection> {
  if (file.size === 0) return { ok: false, issue: 'EMPTY' }
  if (file.size > maxBytes) return { ok: false, issue: 'TOO_LARGE' }
  let bytes: Uint8Array
  try { bytes = new Uint8Array(await file.arrayBuffer()) } catch { return { ok: false, issue: 'UNREADABLE' } }
  if (!sniffImageType(bytes)) return { ok: false, issue: 'UNSUPPORTED_TYPE' }
  const header = readImageHeader(bytes)
  return header ? { ok: true, ...header } : { ok: false, issue: 'UNREADABLE' }
}
