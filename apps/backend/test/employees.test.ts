import assert from 'node:assert/strict'
import { test } from 'node:test'
import { crc32 } from 'node:zlib'
import { ApiException } from '../src/common/errors'
import { syntheticEvidencePng } from '../src/database/seed-data'
import {
  assertOfficeEmail, duplicateFields, employeeConflict, employeeDto, employeePage, isId, parseEmployeeChanges, parseListQuery,
  parseNewEmployee, type Employee, type EmployeeRow,
} from '../src/employees/employee-rules'
import { PROFILE_PHOTO_MAX_BYTES, acceptPhoto, avatarUrl, inspectPhoto, isAvatarKey, newAvatarKey } from '../src/employees/photo'

const BASE = 'http://127.0.0.1:3000/api'

function rejection(run: () => unknown): { status: number; code: string; fields?: Readonly<Record<string, readonly string[]>> } {
  try {
    run()
  } catch (error) {
    assert.ok(error instanceof ApiException, String(error))
    return { status: error.getStatus(), code: error.body.code, ...(error.body.fields && { fields: error.body.fields }) }
  }
  assert.fail('tidak ditolak')
}

test('form create: normalisasi employee-schema, active boolean JSON dan "true"/"false" multipart, field asing diabaikan', () => {
  const body = {
    name: '  Budi   Santoso ', nik: ' emp-018 ', email: ' Budi.Santoso@Dexa.Example ', divisionId: ' 3 ', active: false,
    role: 'ADMIN_HRD', password: 'x', passwordHash: 'x', deletedAt: '2026-01-01', avatarStorageKey: '../.env', userId: '18', id: '1',
  }
  const expected = { name: 'Budi Santoso', nik: 'EMP-018', email: 'budi.santoso@dexa.example', divisionId: '3', active: false }
  assert.deepEqual(parseNewEmployee(body, 'json'), expected)
  assert.deepEqual(parseNewEmployee({ ...body, active: 'false' }, 'multipart'), expected)
  assert.equal(parseNewEmployee({ ...body, active: 'true' }, 'multipart').active, true)
  assert.equal(parseNewEmployee({ ...body, active: true }, 'json').active, true)
  for (const [active, format] of [['false', 'json'], [false, 'multipart'], ['False', 'multipart'], ['0', 'multipart'], [0, 'json'], [null, 'json']] as const) {
    assert.deepEqual(rejection(() => parseNewEmployee({ ...body, active }, format)).fields, { active: ['Status akun tidak valid.'] }, `${String(active)} ${format}`)
  }
  const missing = rejection(() => parseNewEmployee({}, 'multipart'))
  assert.deepEqual([missing.status, missing.code, Object.keys(missing.fields ?? {})], [422, 'VALIDATION_ERROR', ['name', 'nik', 'email', 'divisionId', 'active']])
})

test('form: batas 120/32/254/40, format NIK dan email; PATCH membedakan field absen dari string kosong', () => {
  const valid = { name: 'A', nik: 'A', email: 'a@dexa.example', divisionId: '1', active: 'true' }
  assert.ok(parseNewEmployee({ ...valid, name: 'n'.repeat(120), nik: 'N'.repeat(32), email: `${'e'.repeat(241)}@dexa.example` }, 'multipart'))
  const cases: [Record<string, unknown>, Record<string, string[]>][] = [
    [{ name: 'n'.repeat(121) }, { name: ['Isi nama lengkap, maksimal 120 karakter.'] }],
    [{ name: '   ' }, { name: ['Isi nama lengkap, maksimal 120 karakter.'] }],
    [{ nik: 'N'.repeat(33) }, { nik: ['Isi NIK, maksimal 32 karakter.'] }],
    [{ nik: 'EMP 018' }, { nik: ['NIK hanya berisi huruf, angka atau tanda - . / _ tanpa spasi.'] }],
    [{ email: `${'e'.repeat(242)}@dexa.example` }, { email: ['Masukkan alamat email kantor yang valid.'] }],
    [{ email: 'bukan-email' }, { email: ['Masukkan alamat email kantor yang valid.'] }],
    [{ divisionId: 'd'.repeat(41) }, { divisionId: ['Pilih divisi karyawan.'] }],
    [{ divisionId: 3 }, { divisionId: ['Pilih divisi karyawan.'] }],
  ]
  for (const [override, fields] of cases) {
    assert.deepEqual(rejection(() => parseNewEmployee({ ...valid, ...override }, 'multipart')).fields, fields, JSON.stringify(override))
  }
  assert.deepEqual(parseEmployeeChanges({}, 'multipart'), {})
  assert.deepEqual(parseEmployeeChanges({ nik: 'emp-2', other: 'x' }, 'multipart'), { nik: 'EMP-2' })
  assert.deepEqual(parseEmployeeChanges({ active: false }, 'json'), { active: false })
  assert.deepEqual(rejection(() => parseEmployeeChanges({ name: '' }, 'multipart')).fields, { name: ['Isi nama lengkap, maksimal 120 karakter.'] })
})

test('domain email kantor dari konfigurasi; konflik dan duplicate key dipetakan ke fields B0, error DB lain tidak', () => {
  assert.doesNotThrow(() => assertOfficeEmail('a@dexa.example', 'dexa.example'))
  assert.doesNotThrow(() => assertOfficeEmail(undefined, 'dexa.example'))
  for (const email of ['a@gmail.com', 'a@sub.dexa.example', 'a@dexa.example.com']) {
    assert.deepEqual(rejection(() => assertOfficeEmail(email, 'dexa.example')),
      { status: 422, code: 'VALIDATION_ERROR', fields: { email: ['Gunakan email kantor berakhiran @dexa.example.'] } })
  }
  assert.deepEqual(employeeConflict(true, true).body, {
    code: 'EMPLOYEE_CONFLICT', message: 'NIK dan email sudah digunakan.',
    fields: { nik: ['NIK sudah terdaftar. Gunakan NIK lain.'], email: ['Email sudah digunakan oleh akun lain.'] },
  })
  assert.deepEqual(employeeConflict(false, true).body.fields, { email: ['Email sudah digunakan oleh akun lain.'] })
  const duplicate = (key: string) => ({ code: 'ER_DUP_ENTRY', sqlMessage: `Duplicate entry 'o'x@dexa.example' for key '${key}'` })
  assert.deepEqual(duplicateFields(duplicate('users.uq_users_email')), { nik: false, email: true })
  assert.deepEqual(duplicateFields(duplicate('employees.uq_employees_nik')), { nik: true, email: false })
  assert.equal(duplicateFields(duplicate('employees.uq_employees_avatar')), null)
  assert.equal(duplicateFields({ code: 'ER_CHECK_CONSTRAINT_VIOLATED', sqlMessage: "Check constraint 'ck' is violated." }), null)
  assert.equal(duplicateFields(new Error('koneksi putus')), null)
})

test('query list: default B0, nilai string Express, array/rentang/pasangan sort tidak valid → 422', () => {
  assert.deepEqual(parseListQuery(undefined), { page: 1, pageSize: 10, search: '', sortBy: 'updatedAt', direction: 'desc' })
  assert.deepEqual(
    parseListQuery({ page: '2', pageSize: '100', search: ' emp ', divisionId: '3', active: 'false', sortBy: 'nik', direction: 'asc', x: 'y' }),
    { page: 2, pageSize: 100, search: ' emp ', divisionId: '3', active: false, sortBy: 'nik', direction: 'asc' },
  )
  const invalid: Record<string, unknown>[] = [
    { page: '0' }, { page: '1001' }, { page: '1.5' }, { pageSize: '101' }, { page: ['1', '2'] }, { search: 's'.repeat(101) },
    { active: 'yes' }, { divisionId: '' }, { sortBy: 'email', direction: 'asc' }, { sortBy: 'name' }, { direction: 'desc' },
  ]
  for (const query of invalid) {
    const result = rejection(() => parseListQuery(query))
    assert.deepEqual([result.status, result.code], [422, 'VALIDATION_ERROR'], JSON.stringify(query))
  }
})

function employee(id: string, nik: string, name: string, updatedAt: string): Employee {
  const division = { id: '1', code: 'IT', name: 'Teknologi Informasi' }
  return {
    id, nik, name, email: `${nik.toLowerCase()}@dexa.example`, divisionId: '1', division, active: true, avatarUrl: null, city: null,
    eligibleFrom: '2026-12-01', createdAt: updatedAt, updatedAt, deletedAt: null,
  }
}

test('list: search nama/NIK/email, sort collator numerik dan tie-breaker stabil sebelum pagination, page dijepit', () => {
  const scope = [
    employee('3', 'EMP-10', 'Citra', '2026-12-20T01:00:00.000Z'),
    employee('1', 'EMP-2', 'Andi', '2026-12-20T01:00:00.000Z'),
    employee('2', 'EMP-1', 'budi', '2026-12-19T01:00:00.000Z'),
  ]
  const ids = (query: Partial<ReturnType<typeof parseListQuery>>) =>
    employeePage(scope, { ...parseListQuery(undefined), ...query }).items.map(row => row.id)
  assert.deepEqual(ids({}), ['1', '3', '2'], 'updatedAt desc, lalu NIK numerik')
  assert.deepEqual(ids({ sortBy: 'nik', direction: 'desc' }), ['3', '1', '2'], 'EMP-10 > EMP-2 (useNextNik)')
  assert.deepEqual(ids({ sortBy: 'name', direction: 'asc' }), ['1', '2', '3'], 'case-insensitive')
  assert.deepEqual(ids({ search: '  BUDI ' }), ['2'])
  assert.deepEqual(ids({ search: 'emp-1' }), ['3', '2'])
  assert.deepEqual(ids({ search: 'emp-10@dexa' }), ['3'])
  const page = employeePage(scope, { ...parseListQuery(undefined), page: 9, pageSize: 2 })
  assert.deepEqual([page.page, page.pageSize, page.totalItems, page.items.length], [2, 2, 3, 1])
  const empty = employeePage([], { ...parseListQuery(undefined), page: 5 })
  assert.deepEqual(empty, { items: [], page: 1, pageSize: 10, totalItems: 0 })
})

test('DTO Employee: id string, active boolean, Instant ISO, avatarUrl dengan ?v=updated_at; id path kanonik', () => {
  const row: EmployeeRow = {
    id: '21', nik: 'EMP-021', name: 'Sinta', email: 'sinta@dexa.example', divisionId: 2, divisionCode: 'HR', divisionName: 'Human Resources',
    active: 0, hasAvatar: '1', city: null, eligibleFrom: '2026-12-21',
    createdAt: new Date('2026-12-21T01:00:00.000Z'), updatedAt: new Date('2026-12-21T02:00:00.500Z'), deletedAt: null,
  }
  assert.deepEqual(employeeDto(row, BASE), {
    id: '21', nik: 'EMP-021', name: 'Sinta', email: 'sinta@dexa.example', divisionId: '2',
    division: { id: '2', code: 'HR', name: 'Human Resources' }, active: false,
    avatarUrl: `${BASE}/employees/21/avatar?v=${Date.parse('2026-12-21T02:00:00.500Z')}`, city: null, eligibleFrom: '2026-12-21',
    createdAt: '2026-12-21T01:00:00.000Z', updatedAt: '2026-12-21T02:00:00.500Z', deletedAt: null,
  })
  assert.equal(employeeDto({ ...row, hasAvatar: 0 }, BASE).avatarUrl, null)
  assert.equal(avatarUrl(BASE, '21', false, new Date()), null)
  for (const id of ['1', '18446744073709551615']) assert.ok(isId(id), id)
  for (const id of ['0', '007', '-1', '1a', 'me', '', ' 1', '1'.repeat(21)]) assert.ok(!isId(id), id)
})

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, checksum])
}

// JPEG struktural: SOI, APP0, SOF0 1×1, SOS, data entropy, EOI. Decoder tidak dipakai server.
const JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00,
  0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xd2, 0xcf, 0x20, 0xff, 0xd9,
])

test('foto profil: isi JPEG/PNG utuh diterima; kosong, bukan gambar, terpotong atau CRC rusak ditolak', () => {
  const png = syntheticEvidencePng(10)
  assert.deepEqual(inspectPhoto(png), { ok: true, mime: 'image/png', width: 64, height: 64 })
  assert.deepEqual(inspectPhoto(JPEG), { ok: true, mime: 'image/jpeg', width: 1, height: 1 })
  const corruptCrc = Buffer.from(png)
  corruptCrc[30] = (corruptCrc[30] ?? 0) ^ 0xff
  const issues: [string, Buffer, string][] = [
    ['kosong', Buffer.alloc(0), 'EMPTY'],
    ['teks dengan nama .png', Buffer.from('bukan gambar'), 'UNSUPPORTED_TYPE'],
    ['GIF', Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1'), 'UNSUPPORTED_TYPE'],
    ['PNG terpotong', png.subarray(0, png.length - 20), 'UNREADABLE'],
    ['PNG CRC rusak', corruptCrc, 'UNREADABLE'],
    ['PNG tanpa IDAT', Buffer.concat([png.subarray(0, 33), chunk('IEND', Buffer.alloc(0))]), 'UNREADABLE'],
    ['PNG hanya signature', png.subarray(0, 8), 'UNREADABLE'],
    ['JPEG tanpa EOI', JPEG.subarray(0, JPEG.length - 2), 'UNREADABLE'],
    ['JPEG scan sebelum frame', Buffer.concat([JPEG.subarray(0, 20), JPEG.subarray(33)]), 'UNREADABLE'],
    ['JPEG hanya magic byte', Buffer.from([0xff, 0xd8, 0xff]), 'UNREADABLE'],
  ]
  for (const [label, bytes, issue] of issues) assert.deepEqual(inspectPhoto(bytes), { ok: false, issue }, label)

  assert.equal(acceptPhoto(undefined), null)
  assert.deepEqual(acceptPhoto({ buffer: png }), { bytes: png, mime: 'image/png' })
  assert.deepEqual(rejection(() => acceptPhoto({ buffer: Buffer.from('x') })),
    { status: 422, code: 'INVALID_PHOTO', fields: { profilePhoto: ['Gunakan foto berformat JPG atau PNG.'] } })
  assert.deepEqual(rejection(() => acceptPhoto({ buffer: Buffer.alloc(PROFILE_PHOTO_MAX_BYTES + 1) })),
    { status: 413, code: 'PHOTO_TOO_LARGE', fields: { profilePhoto: ['Ukuran foto profil maksimal 2 MB.'] } })
})

test('key avatar dibuat server dan hanya pola avatars/<uuid>.<ext> yang dibaca atau dihapus', () => {
  const [png, jpg] = [newAvatarKey('image/png'), newAvatarKey('image/jpeg')]
  assert.match(png, /^avatars\/[0-9a-f-]{36}\.png$/)
  assert.match(jpg, /^avatars\/[0-9a-f-]{36}\.jpg$/)
  assert.notEqual(png, newAvatarKey('image/png'))
  assert.ok(isAvatarKey(png) && isAvatarKey(jpg))
  const foreign = ['avatars/../.env', 'attendance/2026/12/0b5c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d.png', `${png}/x`, `/${png}`,
    'avatars\\0b5c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d.png', null, undefined]
  for (const key of foreign) assert.ok(!isAvatarKey(key), String(key))
})
