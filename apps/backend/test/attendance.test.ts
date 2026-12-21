import assert from 'node:assert/strict'
import { test } from 'node:test'
import { crc32 } from 'node:zlib'
import sharp from 'sharp'
import {
  attendanceState, checkInStatus, classifyDay, isEligible, monthDates, parseHistoryQuery, parseMonth, queryHistory, recordDto,
  type AttendanceDay, type AttendanceRecord, type HistoryQuery,
} from '../src/attendance/attendance-rules'
import {
  EVIDENCE_MAX_BYTES, coarseLocationLabel, duplicateAttendance, isEvidenceKey, newEvidenceKey, parseCheckIn,
} from '../src/attendance/check-in'
import { ApiException } from '../src/common/errors'
import { atWib } from '../src/common/wib'
import { syntheticEvidencePng } from '../src/database/seed-data'

function rejection(run: () => unknown): { status: number; code: string; message: string; fields?: Readonly<Record<string, readonly string[]>> } {
  try {
    run()
  } catch (error) {
    assert.ok(error instanceof ApiException, String(error))
    return { status: error.getStatus(), code: error.body.code, message: error.body.message, ...(error.body.fields && { fields: error.body.fields }) }
  }
  assert.fail('tidak ditolak')
}

async function rejected(run: () => Promise<unknown>): Promise<{ status: number; code: string; message: string; fields?: Readonly<Record<string, readonly string[]>> }> {
  try {
    await run()
  } catch (error) {
    assert.ok(error instanceof ApiException, String(error))
    return { status: error.getStatus(), code: error.body.code, message: error.body.message, ...(error.body.fields && { fields: error.body.fields }) }
  }
  assert.fail('tidak ditolak')
}

const date = '2026-12-18' // Jumat
const wib = (day: string, time: string): Date => atWib(day, time)

function record(day: string, time: string, late: number, locationLabel: string | null = 'Lokasi perangkat'): AttendanceRecord {
  const base = { id: '7', employeeId: '1', date: day, checkedInAt: wib(day, time).toISOString(), locationLabel }
  return late ? { ...base, status: 'TERLAMBAT', lateMinutes: late } : { ...base, status: 'HADIR', lateMinutes: 0 }
}

test('tabel batas waktu rules.ts: state, canSubmit, menit telat, opensAt/cutoffAt UTC', () => {
  const vectors: [string, string, number | null][] = [
    ['05:59:59', 'BELUM_DIBUKA', null], ['06:00:00', 'TEPAT_WAKTU', 0], ['08:00:00', 'TEPAT_WAKTU', 0],
    ['08:00:01', 'TERLAMBAT', 1], ['08:01:01', 'TERLAMBAT', 1], ['08:12:00', 'TERLAMBAT', 12],
    ['16:59:59', 'TERLAMBAT', 539], ['17:00:00', 'DITUTUP', null],
  ]
  for (const [time, expected, minutes] of vectors) {
    const state = attendanceState(wib(date, time), null)
    assert.equal(state.state, expected, time)
    assert.equal(state.canSubmit, minutes !== null, time)
    assert.equal(state.serverNow, wib(date, time).toISOString())
    assert.equal(state.date, date)
    if (state.state === 'TERLAMBAT') assert.equal(state.lateMinutes, minutes)
    if (state.state === 'BELUM_DIBUKA') assert.equal(state.opensAt, '2026-12-17T23:00:00.000Z')
    if (state.state === 'TEPAT_WAKTU') assert.equal(state.cutoffAt, '2026-12-18T01:00:00.000Z')
  }
  // Milidetik tidak menggeser keputusan detik: 08:00:00.999 masih tepat waktu.
  assert.equal(attendanceState(new Date(wib(date, '08:00:00').getTime() + 999), null).state, 'TEPAT_WAKTU')
  assert.deepEqual(checkInStatus(wib(date, '08:00:00')), { status: 'HADIR', lateMinutes: 0 })
  assert.deepEqual(checkInStatus(wib(date, '16:59:59')), { status: 'TERLAMBAT', lateMinutes: 539 })
})

test('submit ditolak di luar jendela, termasuk request yang melewati 17:00 atau tengah malam saat diproses', () => {
  const closed = (now: Date) => rejection(() => checkInStatus(now))
  assert.deepEqual(closed(wib(date, '17:00:00')), { status: 422, code: 'ATTENDANCE_WINDOW_CLOSED', message: 'Absensi hari ini sudah ditutup pukul 17.00 WIB.' })
  assert.equal(closed(wib(date, '05:59:59')).message, 'Absensi belum dibuka. Absensi dibuka pukul 06.00 WIB.')
  assert.equal(closed(wib('2026-12-19', '07:30:00')).message, 'Hari ini libur. Absensi hanya pada hari kerja Senin–Jumat.')
  // Mulai Kamis 23:59:59, keputusan Jumat 00:00:01: tanggal baru belum dibuka, tidak ada tulis diam-diam.
  assert.equal(closed(wib(date, '00:00:01')).code, 'ATTENDANCE_WINDOW_CLOSED')
})

test('record sah tetap SUDAH_ABSEN setelah tutup; record lain hari, masa depan atau di luar jendela diabaikan', () => {
  const valid = record(date, '07:30:00', 0)
  assert.equal(attendanceState(wib(date, '17:30:00'), valid).state, 'SUDAH_ABSEN')
  assert.equal(classifyDay({ date, now: wib(date, '17:30:00'), eligible: true, record: valid }).kind, 'RECORDED')
  assert.equal(attendanceState(wib(date, '06:00:00'), valid).state, 'TEPAT_WAKTU', 'record di masa depan')
  assert.equal(attendanceState(wib('2026-12-21', '07:30:00'), valid).state, 'TEPAT_WAKTU', 'record hari lain')
  assert.equal(attendanceState(wib(date, '17:30:00'), record(date, '05:30:00', 0)).state, 'DITUTUP', 'di luar jendela')
  assert.equal(attendanceState(wib(date, '17:30:00'), { ...record(date, '08:12:00', 12), lateMinutes: 11 } as AttendanceRecord).state, 'DITUTUP', 'menit tidak konsisten')
})

test('Sabtu/Minggu LIBUR dan tanggal WIB berganti pada 17:00Z', () => {
  for (const day of ['2026-12-19', '2026-12-20']) {
    assert.equal(attendanceState(wib(day, '07:30:00'), null).state, 'LIBUR')
    assert.equal(classifyDay({ date: day, now: wib(day, '07:30:00'), eligible: true, record: null }).kind, 'LIBUR')
  }
  assert.equal(attendanceState(new Date('2026-12-18T16:59:59Z'), null).date, '2026-12-18')
  assert.equal(attendanceState(new Date('2026-12-18T17:00:00Z'), record(date, '07:30:00', 0)).state, 'LIBUR')
})

test('classifyDay: BELUM_ABSEN, CLOSED_TODAY, TANPA_CATATAN, FUTURE, INELIGIBLE, LIBUR', () => {
  const classify = (now: Date, change: Partial<{ date: string; eligible: boolean }> = {}) =>
    classifyDay({ date, now, eligible: true, record: null, ...change })
  assert.deepEqual(classify(wib(date, '05:30:00')), { date, kind: 'UNRECORDED', status: 'BELUM_ABSEN' })
  assert.deepEqual(classify(wib(date, '16:59:59')), { date, kind: 'UNRECORDED', status: 'BELUM_ABSEN' })
  assert.deepEqual(classify(wib(date, '17:00:00')), { date, kind: 'CLOSED_TODAY' })
  assert.deepEqual(classify(wib('2026-12-19', '00:00:00')), { date, kind: 'UNRECORDED', status: 'TANPA_CATATAN' })
  const now = wib(date, '08:12:00')
  assert.deepEqual(classify(now, { date: '2026-12-21' }), { date: '2026-12-21', kind: 'FUTURE' })
  assert.deepEqual(classify(now, { date: '2026-12-17', eligible: false }), { date: '2026-12-17', kind: 'INELIGIBLE' })
  assert.deepEqual(classify(now, { date: '2026-12-13' }), { date: '2026-12-13', kind: 'LIBUR' })
})

test('eligibility: sebelum bergabung dan selama nonaktif bukan hari kosong; bulan kabisat dan lintas bulan', () => {
  const periods = [{ activeFrom: '2026-11-25', activeTo: '2026-12-03' }, { activeFrom: '2026-12-08', activeTo: null }]
  const eligible = (day: string) => isEligible(day, '2026-11-25', periods)
  assert.deepEqual(['2026-11-24', '2026-11-25', '2026-12-02', '2026-12-03', '2026-12-07', '2026-12-08', '2027-01-04'].map(eligible),
    [false, true, true, false, false, true, true])
  assert.equal(isEligible('2026-12-10', '2026-12-11', periods), false, 'sebelum eligibleFrom')
  assert.equal(monthDates('2028-02').length, 29)
  assert.equal(monthDates('2026-02').at(-1), '2026-02-28')
  assert.deepEqual([monthDates('2026-12')[0], monthDates('2026-12').length], ['2026-12-01', 31])
  for (const month of ['2026-13', '2026-1', 202612, undefined, ['2026-12']]) {
    assert.deepEqual(rejection(() => parseMonth(month)).code, 'INVALID_MONTH')
  }
})

// Dataset tes S3A history.test.ts: 1–12 Des 2026, akhir pekan LIBUR.
const recorded = (day: string, time: string, late: number, label?: string | null): AttendanceDay => ({ date: day, kind: 'RECORDED', record: record(day, time, late, label) })
const missing = (day: string): AttendanceDay => ({ date: day, kind: 'UNRECORDED', status: 'TANPA_CATATAN' })
const DAYS: AttendanceDay[] = [
  recorded('2026-12-01', '07:40:00', 0), recorded('2026-12-02', '08:20:00', 20), missing('2026-12-03'),
  recorded('2026-12-04', '08:05:00', 5), { date: '2026-12-05', kind: 'LIBUR' }, { date: '2026-12-06', kind: 'LIBUR' },
  recorded('2026-12-07', '08:20:00', 20), recorded('2026-12-08', '07:55:00', 0), missing('2026-12-09'),
  recorded('2026-12-10', '09:00:00', 60), recorded('2026-12-11', '07:30:00', 0),
  { date: '2026-12-14', kind: 'CLOSED_TODAY' }, { date: '2026-12-15', kind: 'FUTURE' },
]
const filter = (change: Partial<HistoryQuery> = {}): HistoryQuery =>
  ({ month: '2026-12', page: 1, pageSize: 8, search: '', sortBy: 'date', direction: 'desc', ...change })

test('riwayat: filter dan "Paling terlambat" sebelum halaman, clamp halaman, search tanggal/status/jam/lokasi', () => {
  const late = filter({ status: 'TERLAMBAT', sortBy: 'lateMinutes', direction: 'desc', pageSize: 2 })
  const first = queryHistory(DAYS, late)
  const second = queryHistory(DAYS, { ...late, page: 2 })
  assert.equal(first.totalItems, 4)
  assert.deepEqual([...first.items, ...second.items].map(day => day.date), ['2026-12-10', '2026-12-07', '2026-12-02', '2026-12-04'])
  assert.equal(queryHistory(DAYS, { ...late, page: 9 }).page, 2)
  const all = queryHistory(DAYS, filter({ pageSize: 100 }))
  assert.equal(all.totalItems, 10, 'CLOSED_TODAY ikut di Semua; LIBUR dan FUTURE bukan baris')
  assert.deepEqual(all.items.slice(0, 2).map(day => day.date), ['2026-12-14', '2026-12-11'])
  assert.deepEqual(queryHistory(DAYS, filter({ pageSize: 8, page: 2 })).items.map(day => day.date), ['2026-12-02', '2026-12-01'])
  assert.deepEqual(queryHistory(DAYS, filter({ sortBy: 'date', direction: 'asc', pageSize: 1 })).items.map(day => day.date), ['2026-12-01'])
  assert.deepEqual(queryHistory(DAYS, filter({ search: '10/12/2026' })).items.map(day => day.date), ['2026-12-10'])
  assert.equal(queryHistory(DAYS, filter({ search: ' Tidak Ada Catatan ' })).totalItems, 2)
  assert.deepEqual(queryHistory(DAYS, filter({ search: '07:30' })).items.map(day => day.date), ['2026-12-11'])
  assert.deepEqual(queryHistory(DAYS, filter({ search: '07.30' })).items.map(day => day.date), ['2026-12-11'])
  assert.equal(queryHistory(DAYS, filter({ search: 'lokasi perangkat' })).totalItems, 7)
  assert.deepEqual(queryHistory(DAYS, filter({ search: 'jumat, 11 desember' })).items.map(day => day.date), ['2026-12-11'])
  assert.deepEqual(queryHistory(DAYS, filter({ search: 'terlambat 60 menit' })).items.map(day => day.date), ['2026-12-10'])
  assert.equal(queryHistory(DAYS, filter({ status: 'BELUM_ABSEN' })).totalItems, 0, 'CLOSED_TODAY tidak punya status bisnis')
  const empty = queryHistory([], filter({ page: 5 }))
  assert.deepEqual([empty.page, empty.totalItems, empty.items.length], [1, 0, 0])
})

test('query riwayat: default, pageSize 100 untuk ekspor, 422 INVALID_MONTH dan VALIDATION_ERROR', () => {
  assert.deepEqual(parseHistoryQuery({ month: '2026-12' }), { month: '2026-12', page: 1, pageSize: 10, search: '', sortBy: 'date', direction: 'desc' })
  assert.deepEqual(parseHistoryQuery({ month: '2026-12', page: '2', pageSize: '100', search: ' x ', status: 'TERLAMBAT', sortBy: 'lateMinutes', direction: 'desc', employeeId: '9' }),
    { month: '2026-12', page: 2, pageSize: 100, search: ' x ', status: 'TERLAMBAT', sortBy: 'lateMinutes', direction: 'desc' })
  assert.deepEqual(rejection(() => parseHistoryQuery({ month: '2026-13', page: '0' })).fields, { month: ['Gunakan format YYYY-MM.'], page: ['page harus bilangan bulat 1–1000.'] })
  assert.equal(rejection(() => parseHistoryQuery({})).code, 'INVALID_MONTH')
  for (const query of [{ pageSize: '101' }, { page: '1001' }, { page: '1.5' }, { status: 'ALPHA' }, { sortBy: 'date' }, { direction: 'asc' },
    { sortBy: 'name', direction: 'asc' }, { search: 'x'.repeat(101) }, { status: ['HADIR', 'TERLAMBAT'] }]) {
    const result = rejection(() => parseHistoryQuery({ month: '2026-12', ...query }))
    assert.deepEqual([result.status, result.code], [422, 'VALIDATION_ERROR'], JSON.stringify(query))
  }
})

function pngWith(extra: Buffer): Buffer {
  const png = syntheticEvidencePng(3)
  const length = Buffer.alloc(4)
  length.writeUInt32BE(extra.length)
  const body = Buffer.concat([Buffer.from('zzPd', 'ascii'), extra])
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body))
  // Chunk ancillary privat sebelum IEND (12 byte terakhir).
  return Buffer.concat([png.subarray(0, png.length - 12), length, body, checksum, png.subarray(png.length - 12)])
}

const KEY = '6f1c2a9e-4b7d-4e0a-9a51-3c2d8e7f1b20'
const location = { latitude: '-6.2', longitude: '106.8166', accuracyMeters: '18', capturedAt: '2026-12-18T01:11:40.000Z' }

/** Blok deflate pertama diberi tipe tidak valid; CRC IDAT dihitung ulang sehingga struktur PNG tetap utuh. */
function corruptIdat(png: Buffer): Buffer {
  const copy = Buffer.from(png)
  assert.equal(copy.toString('latin1', 37, 41), 'IDAT')
  const length = copy.readUInt32BE(33)
  copy[43] = (copy[43] ?? 0) | 0x06
  copy.writeUInt32BE(crc32(copy.subarray(37, 41 + length)), 41 + length)
  return copy
}

test('submit: field multipart ketat, nol valid, foto wajib dan di-decode dari isi, fingerprint ternormalisasi', async () => {
  const photo = { buffer: syntheticEvidencePng(1) }
  const input = await parseCheckIn({ ...location, employeeId: '99', status: 'HADIR', lateMinutes: '0', checkedInAt: '2026-01-01T00:00:00Z' }, KEY, photo)
  assert.deepEqual({ ...input, photo: input.photo.length, fingerprint: input.fingerprint.length }, {
    idempotencyKey: KEY, latitude: -6.2, longitude: 106.8166, accuracyMeters: 18, capturedAt: new Date('2026-12-18T01:11:40.000Z'),
    locationLabel: 'Lokasi perangkat · akurasi ±18 m', photo: photo.buffer.length, mime: 'image/png', fingerprint: 64,
  })
  // Nilai setara (format angka atau zona berbeda) → fingerprint sama; foto atau lokasi lain → berbeda.
  const same = await parseCheckIn({ latitude: '-6.20', longitude: '106.81660', accuracyMeters: '18.0', capturedAt: '2026-12-18T08:11:40+07:00' }, KEY, photo)
  assert.equal(same.fingerprint, input.fingerprint)
  assert.notEqual((await parseCheckIn({ ...location, accuracyMeters: '19' }, KEY, photo)).fingerprint, input.fingerprint)
  assert.notEqual((await parseCheckIn(location, KEY, { buffer: syntheticEvidencePng(2) })).fingerprint, input.fingerprint)
  const zero = await parseCheckIn({ latitude: '0', longitude: '-0', accuracyMeters: '0', capturedAt: '2026-12-18T01:11:40Z' }, KEY, photo)
  assert.deepEqual([zero.latitude, zero.accuracyMeters, zero.locationLabel], [0, 0, 'Lokasi perangkat · akurasi ±0 m'])
  assert.equal((await parseCheckIn({ ...location, latitude: '1e-7', accuracyMeters: '1.5e+3' }, KEY, photo)).accuracyMeters, 1500)
  for (const value of [90, -180]) {
    assert.equal((await parseCheckIn({ ...location, latitude: String(value / 2), longitude: String(value) }, KEY, photo)).longitude, value)
  }

  const invalid = await rejected(() => parseCheckIn({ latitude: '', longitude: ' 106.8', accuracyMeters: '-1', capturedAt: '2026-12-18T01:11:40' }, 'short', undefined))
  assert.deepEqual(invalid, {
    status: 422, code: 'VALIDATION_ERROR', message: 'Data absensi belum valid.',
    fields: {
      'Idempotency-Key': ['Idempotency key tidak valid.'], latitude: ['Latitude tidak valid.'], longitude: ['Longitude tidak valid.'],
      accuracyMeters: ['Akurasi lokasi tidak boleh negatif.'], capturedAt: ['Waktu lokasi tidak valid.'], photo: ['Foto wajib diisi.'],
    },
  })
  const field = async (change: Record<string, unknown>, key: unknown = KEY, file: { buffer: Buffer } | undefined = photo) =>
    Object.keys((await rejected(() => parseCheckIn({ ...location, ...change }, key, file))).fields ?? {})
  for (const latitude of ['NaN', 'Infinity', '1e999', '0x10', '+1', '.5', '5.', '1_0', '90.0000001', '-91', ['1', '2'], 1]) {
    assert.deepEqual(await field({ latitude }), ['latitude'], String(latitude))
  }
  assert.deepEqual(await field({ longitude: '180.000001' }), ['longitude'])
  for (const capturedAt of ['2026-02-30T01:00:00Z', '2026-12-18T24:00:00Z', '0999-12-31T23:59:59Z', '1000-01-01T06:00:00+07:00', 'kemarin', ['2026-12-18T01:11:40Z']]) {
    assert.deepEqual(await field({ capturedAt }), ['capturedAt'], String(capturedAt))
  }
  assert.deepEqual((await rejected(() => parseCheckIn(location, undefined, photo))).fields, { 'Idempotency-Key': ['Idempotency key wajib diisi.'] })
  assert.deepEqual(await field({}, `${KEY}, ${KEY}`), ['Idempotency-Key'], 'header ganda')
  assert.deepEqual(await field({}, KEY, { buffer: Buffer.alloc(0) }), ['photo'])
  assert.equal((await parseCheckIn(location, 'A'.repeat(128), photo)).idempotencyKey.length, 128)

  const fake = await rejected(() => parseCheckIn(location, KEY, { buffer: Buffer.from('GIF89a bukan jpeg') }))
  assert.deepEqual(fake, { status: 422, code: 'INVALID_PHOTO', message: 'Gunakan foto berformat JPG atau PNG.', fields: { photo: ['Gunakan foto berformat JPG atau PNG.'] } })
  assert.equal((await rejected(() => parseCheckIn(location, KEY, { buffer: photo.buffer.subarray(0, photo.buffer.length - 20) }))).code, 'INVALID_PHOTO')
  // Struktur utuh tetapi piksel tidak bisa di-decode → pesan bukti pada fields.photo.
  const unreadable = 'Foto tidak dapat dibaca. Ambil ulang atau pilih file lain.'
  assert.deepEqual(await rejected(() => parseCheckIn(location, KEY, { buffer: corruptIdat(photo.buffer) })),
    { status: 422, code: 'INVALID_PHOTO', message: unreadable, fields: { photo: [unreadable] } })
  assert.equal((await parseCheckIn(location, KEY, { buffer: await sharp(photo.buffer).jpeg().toBuffer() })).mime, 'image/jpeg')
  const exact = pngWith(Buffer.alloc(EVIDENCE_MAX_BYTES - syntheticEvidencePng(3).length - 12, 7))
  assert.equal(exact.length, EVIDENCE_MAX_BYTES)
  assert.equal((await parseCheckIn(location, KEY, { buffer: exact })).photo.length, EVIDENCE_MAX_BYTES)
  assert.deepEqual((await rejected(() => parseCheckIn(location, KEY, { buffer: Buffer.concat([exact, Buffer.from([0])]) }))).status, 413)
})

test('label lokasi kasar, key bukti privat dan pemetaan duplicate key', () => {
  assert.deepEqual([coarseLocationLabel(18.4), coarseLocationLabel(9999.4), coarseLocationLabel(9999.5)],
    ['Lokasi perangkat · akurasi ±18 m', 'Lokasi perangkat · akurasi ±9999 m', 'Lokasi perangkat'])
  const key = newEvidenceKey('image/jpeg', new Date('2026-12-31T17:30:00Z'))
  assert.match(key, /^attendance\/2027\/01\/[0-9a-f-]{36}\.jpg$/, 'bulan WIB, bukan UTC')
  assert.ok(isEvidenceKey(key) && isEvidenceKey(newEvidenceKey('image/png', new Date())))
  for (const foreign of ['attendance/../../.env', 'avatars/0b5c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d.png', `/${key}`, `${key}/x`, null]) {
    assert.equal(isEvidenceKey(foreign), false, String(foreign))
  }
  const duplicate = (key: string) => duplicateAttendance({ code: 'ER_DUP_ENTRY', sqlMessage: `Duplicate entry '1-x' for key 'attendances.${key}'` })
  assert.deepEqual(['uq_attendances_employee_date', 'uq_attendances_employee_idempotency', 'uq_attendances_photo'].map(duplicate), ['date', 'key', null])
  assert.equal(duplicateAttendance({ code: 'ER_LOCK_DEADLOCK', sqlMessage: 'Deadlock' }), null)
  assert.deepEqual(recordDto({ id: 341, employeeId: '1', date, checkedInAt: new Date('2026-12-18T01:12:05.120Z'), status: 'TERLAMBAT', lateMinutes: '12', locationLabel: null }),
    { id: '341', employeeId: '1', date, checkedInAt: '2026-12-18T01:12:05.120Z', locationLabel: null, status: 'TERLAMBAT', lateMinutes: 12 })
})
