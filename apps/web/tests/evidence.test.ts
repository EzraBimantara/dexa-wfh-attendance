// Adversarial tests for src/lib/files/evidence.ts: the photo checks shared by the mock adapter
// (server-side validation) and CameraCapture (early feedback). Only the leading bytes decide
// the type, the size is checked before anything is read, and a JPEG/PNG must carry a usable
// header. Every image below is synthetic bytes; no real photo is used.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  EVIDENCE_MAX_BYTES, EVIDENCE_TYPES, evidenceMessages, inspectEvidence, readImageHeader, sniffImageType,
} from '../src/lib/files/evidence'
import type { EvidenceIssue } from '../src/lib/files/evidence'

// ---------------------------------------------------------------------------------------------
// Synthetic image bytes

type Bytes = readonly number[]
const be16 = (value: number): Bytes => [(value >>> 8) & 0xff, value & 0xff]
const be32 = (value: number): Bytes => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]
const ascii = (text: string): Bytes => Array.from(text, char => char.charCodeAt(0))
const zeros = (length: number): Bytes => new Array<number>(length).fill(0)
const join = (...parts: readonly (Bytes | Uint8Array)[]): Uint8Array => Uint8Array.from(parts.flatMap(part => Array.from(part)))

// JPEG: SOI, marker segments (FF xx + big-endian length that counts itself), scan data, EOI.
const SOI: Bytes = [0xff, 0xd8]
const EOI: Bytes = [0xff, 0xd9]
const segment = (marker: number, body: Bytes): Bytes => [0xff, marker, ...be16(body.length + 2), ...body]
const APP0 = segment(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, ...be16(72), ...be16(72), 0, 0])
const APP1 = segment(0xe1, [...ascii('Exif'), 0, 0, ...ascii('MM'), 0, 42, 0, 0, 0, 8, ...zeros(24)])
const DQT = segment(0xdb, [0, ...new Array<number>(64).fill(1)])
// A Huffman table whose first bytes would read as a 22136 x 4660 frame if DHT were taken for SOFn.
const DHT = segment(0xc4, [0x00, 0x12, 0x34, 0x56, 0x78, ...zeros(11), 0x00])
// SOFn: precision, height, width, three components (id, sampling factors, quantisation table).
const frame = (marker: number, width: number, height: number): Bytes =>
  segment(marker, [8, ...be16(height), ...be16(width), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1])
const SOS = segment(0xda, [3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0])
// Entropy-coded data with a stuffed FF 00 and a restart marker.
const SCAN: Bytes = [0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56]
const jpeg = (sof: Bytes): Uint8Array => join(SOI, APP0, DQT, sof, DHT, SOS, SCAN, EOI)

// A valid baseline JPEG padded with zero scan data to exactly `size` bytes.
function paddedJpeg(size: number): Uint8Array {
  const bytes = new Uint8Array(size)
  bytes.set(join(SOI, APP0, DQT, frame(0xc0, 1920, 1080), DHT, SOS), 0)
  bytes.set(EOI, size - EOI.length)
  return bytes
}

// PNG: signature, then chunks (length, type, data, CRC). The header parser never checks CRCs.
const PNG_SIGNATURE: Bytes = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const chunk = (type: string, data: Bytes): Bytes => [...be32(data.length), ...ascii(type), ...data, 0, 0, 0, 0]
const ihdr = (width: number, height: number): Bytes => chunk('IHDR', [...be32(width), ...be32(height), 8, 2, 0, 0, 0])
const IDAT = chunk('IDAT', [0x78, 0x9c, 0x63, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01])
const IEND = chunk('IEND', [])
const png = (width: number, height: number): Uint8Array => join(PNG_SIGNATURE, ihdr(width, height), IDAT, IEND)

// Files a person might pick by mistake, plus deterministic garbage.
const NON_IMAGES: Readonly<Record<string, Uint8Array>> = {
  text: join(ascii('Halo, ini bukan foto.\n')),
  svg: join(ascii('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>')),
  gif: join(ascii('GIF89a'), [1, 0, 1, 0, 0, 0, 0]),
  webp: join(ascii('RIFF'), be32(26), ascii('WEBPVP8 '), zeros(18)),
  bmp: join(ascii('BM'), zeros(52)),
  heic: join(be32(24), ascii('ftypheic'), zeros(12)),
  pdf: join(ascii('%PDF-1.7\n')),
  garbage: Uint8Array.from({ length: 64 }, (_, index) => (index * 73 + 41) % 256),
}

// ---------------------------------------------------------------------------------------------
// Spies

const READ_METHODS = ['arrayBuffer', 'bytes', 'text', 'stream', 'slice'] as const

// Replaces every way of reading a real Blob with a spy that fails; the true size is kept.
function unreadable<T extends Blob>(blob: T): { blob: T; reads: () => number } {
  let reads = 0
  for (const method of READ_METHODS) {
    Object.defineProperty(blob, method, { configurable: true, value: () => { reads++; throw new Error(`${method} must not be called`) } })
  }
  return { blob, reads: () => reads }
}

// Counts arrayBuffer() calls on a real Blob without changing what it returns.
function counted<T extends Blob>(blob: T): { blob: T; reads: () => number } {
  let reads = 0
  const read = blob.arrayBuffer.bind(blob)
  Object.defineProperty(blob, 'arrayBuffer', { configurable: true, value: () => { reads++; return read() } })
  return { blob, reads: () => reads }
}

// Fails the test if anything is written to the console while `run` is pending.
async function withSilentConsole(run: () => Promise<void>): Promise<void> {
  const methods = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const
  const original = methods.map(method => console[method])
  const calls: string[] = []
  for (const method of methods) console[method] = () => { calls.push(method) }
  try { await run() } finally { methods.forEach((method, index) => { console[method] = original[index]! }) }
  assert.deepEqual(calls, [], 'evidence checks never log')
}

// ---------------------------------------------------------------------------------------------

describe('evidence limits and messages', () => {
  test('5 MiB is exactly 5 242 880 bytes and only JPEG and PNG are accepted', () => {
    assert.equal(EVIDENCE_MAX_BYTES, 5_242_880)
    assert.deepEqual([...EVIDENCE_TYPES], ['image/jpeg', 'image/png'])
  })

  test('every issue has a user-facing Indonesian message', () => {
    const issues: EvidenceIssue[] = ['EMPTY', 'TOO_LARGE', 'UNSUPPORTED_TYPE', 'UNREADABLE']
    assert.deepEqual(Object.keys(evidenceMessages).sort(), [...issues].sort())
    for (const issue of issues) assert.ok(evidenceMessages[issue].trim().length > 10, issue)
    assert.match(evidenceMessages.TOO_LARGE, /5 MB/)
    assert.match(evidenceMessages.UNSUPPORTED_TYPE, /JPG/)
    assert.match(evidenceMessages.UNSUPPORTED_TYPE, /PNG/)
  })
})

describe('sniffImageType', () => {
  test('JPEG is FF D8 FF and PNG the full 8-byte signature, both at offset 0', () => {
    assert.equal(sniffImageType(Uint8Array.from([0xff, 0xd8, 0xff])), 'image/jpeg')
    assert.equal(sniffImageType(jpeg(frame(0xc0, 640, 480))), 'image/jpeg')
    assert.equal(sniffImageType(jpeg(frame(0xc2, 640, 480))), 'image/jpeg')
    assert.equal(sniffImageType(join(PNG_SIGNATURE)), 'image/png')
    assert.equal(sniffImageType(png(320, 240)), 'image/png')
    // A view into a larger buffer is read from the start of the view.
    const shifted = join([0x00, 0x00], jpeg(frame(0xc0, 1, 1)))
    assert.equal(sniffImageType(shifted.subarray(2)), 'image/jpeg')
    assert.equal(sniffImageType(shifted), null)
  })

  test('empty, 1 byte, truncated or damaged signatures and other formats are not images', () => {
    const cases: Readonly<Record<string, Uint8Array>> = {
      empty: new Uint8Array(0),
      '1 byte': Uint8Array.from([0xff]),
      '2 JPEG bytes': Uint8Array.from([0xff, 0xd8]),
      'FF D8 without a marker': Uint8Array.from([0xff, 0xd8, 0x00, 0xe0]),
      '7 of 8 PNG signature bytes': join(PNG_SIGNATURE.slice(0, 7)),
      'PNG signature damaged by CRLF conversion': join([0x89, 0x50, 0x4e, 0x47, 0x0a, 0x1a, 0x0a], ihdr(1, 1)),
      'lowercase png signature': join([0x89, 0x70, 0x6e, 0x67, 0x0d, 0x0a, 0x1a, 0x0a], ihdr(1, 1)),
      'JPEG magic at offset 1': join([0x00], jpeg(frame(0xc0, 1, 1))),
      ...NON_IMAGES,
    }
    for (const [name, bytes] of Object.entries(cases)) assert.equal(sniffImageType(bytes), null, name)
  })
})

describe('readImageHeader', () => {
  test('baseline (SOF0) and progressive (SOF2) JPEG take width and height from the frame header', () => {
    assert.deepEqual(readImageHeader(jpeg(frame(0xc0, 640, 480))), { type: 'image/jpeg', width: 640, height: 480 })
    assert.deepEqual(readImageHeader(jpeg(frame(0xc2, 1280, 720))), { type: 'image/jpeg', width: 1280, height: 720 })
    assert.deepEqual(readImageHeader(jpeg(frame(0xc1, 3, 2))), { type: 'image/jpeg', width: 3, height: 2 })
    // Big-endian, width and height never swapped, the full 16-bit range.
    assert.deepEqual(readImageHeader(jpeg(frame(0xc0, 0x0102, 0x0201))), { type: 'image/jpeg', width: 258, height: 513 })
    assert.deepEqual(readImageHeader(jpeg(frame(0xc2, 65535, 65535))), { type: 'image/jpeg', width: 65535, height: 65535 })
  })

  test('fill bytes, APPn, standalone markers and DHT/JPG/DAC segments before the frame are skipped', () => {
    const bytes = join(SOI,
      [0xff, 0xff], APP0, // fill bytes before APP0 (JFIF)
      [0xff, 0xff, 0xff], APP1, // and before APP1 (Exif)
      [0xff, 0x01], [0xff, 0xd0], // TEM and RST0 carry no length field
      DQT, DHT,
      segment(0xc8, [8, 0x40, 0x00, 0x40, 0x00]), // JPG (reserved) is not a frame
      segment(0xcc, [8, 0x40, 0x00, 0x40, 0x00]), // DAC is not a frame
      [0xff, 0xff], frame(0xc2, 2, 3), DHT, SOS, SCAN, EOI)
    assert.deepEqual(readImageHeader(bytes), { type: 'image/jpeg', width: 2, height: 3 })
  })

  test('an Exif APP1 embedding a whole thumbnail JPEG (with its own EOI) does not end the walk', () => {
    // Camera files carry a complete thumbnail (SOI ... SOF0 ... EOI) inside APP1; it is skipped by length.
    const thumbnail = Array.from(jpeg(frame(0xc0, 160, 120)))
    const exif = segment(0xe1, [...ascii('Exif'), 0, 0, ...ascii('MM'), 0, 42, 0, 0, 0, 8, ...thumbnail])
    const photo = join(SOI, exif, DQT, frame(0xc0, 4032, 3024), DHT, SOS, SCAN, EOI)
    assert.deepEqual(readImageHeader(photo), { type: 'image/jpeg', width: 4032, height: 3024 })
  })

  test('PNG takes width and height from IHDR as unsigned big-endian 32-bit values', () => {
    assert.deepEqual(readImageHeader(png(320, 240)), { type: 'image/png', width: 320, height: 240 })
    assert.deepEqual(readImageHeader(png(0x01020304, 0x00010000)), { type: 'image/png', width: 16_909_060, height: 65_536 })
    assert.deepEqual(readImageHeader(png(1, 1)), { type: 'image/png', width: 1, height: 1 })
  })

  test('JPEG magic without a usable frame header is unreadable', () => {
    const cases: Readonly<Record<string, Uint8Array>> = {
      'magic only': Uint8Array.from([0xff, 0xd8, 0xff]),
      'SOI and EOI only': join(SOI, EOI),
      'scan data before any frame': join(SOI, APP0, DQT, DHT, SOS, SCAN, EOI),
      'ends after APP0': join(SOI, APP0),
      'segment runs past the end': join(SOI, segment(0xe1, zeros(40)).slice(0, 20)),
      'frame header cut before the width': join(SOI, APP0, frame(0xc0, 640, 480).slice(0, 8)),
      'zero width': jpeg(frame(0xc0, 0, 480)),
      'zero height': jpeg(frame(0xc2, 640, 0)),
      'segment length below 2': join(SOI, [0xff, 0xe0, 0x00, 0x01], frame(0xc0, 640, 480), EOI),
      'no marker after a segment': join(SOI, APP0, [0x00, 0x00, 0x00, 0x00], frame(0xc0, 640, 480), EOI),
      'fill bytes up to the end': join(SOI, new Array<number>(16).fill(0xff)),
      // The image ends (EOI) before any frame header; a decoder stops there ("no image").
      'end of image before the frame': join(SOI, APP0, EOI, frame(0xc0, 640, 480), SOS, SCAN, EOI),
      // EOI has no length field: the bytes after it are never read as one.
      'end of image followed by length-like bytes': join(SOI, APP0, EOI, [0x00, 0x02], frame(0xc0, 640, 480), EOI),
      // A frame segment too short to hold its own dimensions; the next segment is not a size.
      'frame header shorter than its dimensions': join(SOI, [0xff, 0xc0, 0x00, 0x02], DQT, frame(0xc0, 640, 480), EOI),
    }
    const accepted = Object.entries(cases).filter(([, bytes]) => sniffImageType(bytes) !== 'image/jpeg' || readImageHeader(bytes) !== null)
    assert.deepEqual(accepted.map(([name, bytes]) => [name, readImageHeader(bytes)]), [])
  })

  test('PNG without a valid IHDR is unreadable', () => {
    const cases: Readonly<Record<string, Uint8Array>> = {
      'signature only': join(PNG_SIGNATURE),
      'zero width': png(0, 240),
      'zero height': png(320, 0),
      'first chunk is not IHDR': join(PNG_SIGNATURE, IDAT, ihdr(320, 240), IEND),
      'lowercase ihdr': join(PNG_SIGNATURE, chunk('iHDR', [...be32(320), ...be32(240), 8, 2, 0, 0, 0]), IEND),
      'IHDR length is not 13': join(PNG_SIGNATURE, chunk('IHDR', [...be32(320), ...be32(240), 8, 2, 0, 0]), IEND),
      'cut inside the height': join(PNG_SIGNATURE, ihdr(320, 240)).slice(0, 23),
    }
    for (const [name, bytes] of Object.entries(cases)) {
      assert.equal(sniffImageType(bytes), 'image/png', `${name}: still sniffed as PNG`)
      assert.equal(readImageHeader(bytes), null, name)
    }
  })

  test('anything that is not JPEG or PNG has no header', () => {
    assert.equal(readImageHeader(new Uint8Array(0)), null)
    assert.equal(readImageHeader(Uint8Array.from([0xff])), null)
    for (const [name, bytes] of Object.entries(NON_IMAGES)) assert.equal(readImageHeader(bytes), null, name)
  })
})

describe('inspectEvidence', () => {
  test('accepts JPEG and PNG by content; the declared MIME type and file name are ignored', async () => {
    assert.deepEqual(await inspectEvidence(new File([jpeg(frame(0xc0, 640, 480))], 'foto.png', { type: 'image/png' })),
      { ok: true, type: 'image/jpeg', width: 640, height: 480 })
    assert.deepEqual(await inspectEvidence(new File([png(320, 240)], 'foto.jpg', { type: 'image/jpeg' })),
      { ok: true, type: 'image/png', width: 320, height: 240 })
    assert.deepEqual(await inspectEvidence(new Blob([jpeg(frame(0xc2, 1280, 720))])),
      { ok: true, type: 'image/jpeg', width: 1280, height: 720 })
  })

  test('the result carries only the verdict and dimensions, never file content', async () => {
    const result = await inspectEvidence(new File([png(2, 2)], 'foto.png', { type: 'image/png' }))
    assert.deepEqual(Object.keys(result).sort(), ['height', 'ok', 'type', 'width'])
    assert.deepEqual(Object.keys(await inspectEvidence(new Blob([NON_IMAGES.text!]))).sort(), ['issue', 'ok'])
  })

  test('text, garbage and other formats are UNSUPPORTED_TYPE even when declared as JPEG', async () => {
    for (const [name, bytes] of Object.entries(NON_IMAGES)) {
      assert.deepEqual(await inspectEvidence(new File([bytes], 'foto.jpg', { type: 'image/jpeg' })),
        { ok: false, issue: 'UNSUPPORTED_TYPE' }, name)
    }
  })

  test('1 byte is UNSUPPORTED_TYPE; magic bytes alone are UNREADABLE', async () => {
    assert.deepEqual(await inspectEvidence(new Blob([Uint8Array.from([0xff])])), { ok: false, issue: 'UNSUPPORTED_TYPE' })
    assert.deepEqual(await inspectEvidence(new Blob([Uint8Array.from([0xff, 0xd8, 0xff])])), { ok: false, issue: 'UNREADABLE' })
  })

  test('JPEG magic without SOF and PNG with zero width are UNREADABLE', async () => {
    assert.deepEqual(await inspectEvidence(new File([join(SOI, APP0, DQT, DHT, SOS, SCAN, EOI)], 'foto.jpg', { type: 'image/jpeg' })),
      { ok: false, issue: 'UNREADABLE' })
    assert.deepEqual(await inspectEvidence(new File([png(0, 240)], 'foto.png', { type: 'image/png' })),
      { ok: false, issue: 'UNREADABLE' })
  })

  test('an empty file is EMPTY and is never read', async () => {
    assert.deepEqual(await inspectEvidence(new Blob([])), { ok: false, issue: 'EMPTY' })
    const empty = unreadable(new File([], 'kosong.jpg', { type: 'image/jpeg' }))
    assert.deepEqual(await inspectEvidence(empty.blob), { ok: false, issue: 'EMPTY' })
    assert.equal(empty.reads(), 0)
  })

  test('a file whose bytes cannot be read is UNREADABLE (rejected or thrown)', async () => {
    const rejecting = new Blob([jpeg(frame(0xc0, 640, 480))])
    Object.defineProperty(rejecting, 'arrayBuffer', { value: () => Promise.reject(new DOMException('gone', 'NotReadableError')) })
    assert.deepEqual(await inspectEvidence(rejecting), { ok: false, issue: 'UNREADABLE' })
    const throwing = unreadable(new Blob([jpeg(frame(0xc0, 640, 480))]))
    assert.deepEqual(await inspectEvidence(throwing.blob), { ok: false, issue: 'UNREADABLE' })
    assert.equal(throwing.reads(), 1)
  })

  test('a file of exactly 5 MiB is accepted and read once', async () => {
    const exact = counted(new File([paddedJpeg(EVIDENCE_MAX_BYTES)], 'kamera.jpg', { type: 'image/jpeg' }))
    assert.equal(exact.blob.size, 5 * 1024 * 1024)
    assert.deepEqual(await inspectEvidence(exact.blob), { ok: true, type: 'image/jpeg', width: 1920, height: 1080 })
    assert.equal(exact.reads(), 1)
  })

  test('5 MiB + 1 byte is TOO_LARGE without reading a single byte', async () => {
    // A real, valid JPEG one byte over the limit: every read method throws if touched.
    const over = unreadable(new File([paddedJpeg(EVIDENCE_MAX_BYTES + 1)], 'besar.jpg', { type: 'image/jpeg' }))
    assert.equal(over.blob.size, EVIDENCE_MAX_BYTES + 1)
    assert.deepEqual(await inspectEvidence(over.blob), { ok: false, issue: 'TOO_LARGE' })
    assert.equal(over.reads(), 0)
    // A Blob that claims 4 GiB: reading it would fail, so TOO_LARGE proves it was never read.
    const claimed = unreadable(new Blob([jpeg(frame(0xc0, 640, 480))], { type: 'image/jpeg' }))
    Object.defineProperty(claimed.blob, 'size', { value: 4 * 1024 ** 3 })
    assert.deepEqual(await inspectEvidence(claimed.blob), { ok: false, issue: 'TOO_LARGE' })
    assert.equal(claimed.reads(), 0)
  })

  test('nothing is logged for valid, invalid or unreadable files', async () => {
    await withSilentConsole(async () => {
      await inspectEvidence(new Blob([jpeg(frame(0xc0, 640, 480))]))
      await inspectEvidence(new Blob([png(0, 1)]))
      await inspectEvidence(new Blob([NON_IMAGES.garbage!]))
      await inspectEvidence(unreadable(new Blob([png(1, 1)])).blob)
    })
  })
})
