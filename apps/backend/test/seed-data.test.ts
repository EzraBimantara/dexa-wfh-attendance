import assert from 'node:assert/strict'
import { inflateSync, crc32 } from 'node:zlib'
import { test } from 'node:test'
import { atWib, isWorkday, lateMinutes, wibDate, withinCheckInWindow } from '../src/common/wib'
import {
  SEED_DIVISIONS, SEED_EMPLOYEES, SEED_HRD, SEED_TEST_EMPLOYEE, payloadSha256, planAttendances, seedWindow, syntheticEvidencePng,
} from '../src/database/seed-data'

// Senin 21 Desember 2026 pukul 09.00 WIB.
const REFERENCE = new Date('2026-12-21T02:00:00.000Z')

test('roster sama dengan fixture frontend: 6 divisi, 17 karyawan, Nadia EMP-001, HRD terpisah', () => {
  assert.deepEqual(SEED_DIVISIONS.map(division => division.code), ['IT', 'HR', 'FINANCE', 'OPERATIONS', 'QA', 'RND'])
  assert.equal(SEED_EMPLOYEES.length, 17)
  assert.deepEqual(SEED_EMPLOYEES.map(employee => employee.nik), Array.from({ length: 17 }, (_, i) => `EMP-${String(i + 1).padStart(3, '0')}`))
  assert.equal(new Set(SEED_EMPLOYEES.map(employee => employee.email)).size, 17)
  assert.deepEqual(SEED_TEST_EMPLOYEE, { index: 0, nik: 'EMP-001', name: 'Nadia Putri', email: 'nadia.putri@dexa.example', divisionCode: 'IT' })
  assert.equal(SEED_HRD.email, 'ratna.wulandari@dexa.example')
  assert.ok(!SEED_EMPLOYEES.some(employee => employee.email === SEED_HRD.email))
  for (const employee of SEED_EMPLOYEES) assert.equal(employee.email, employee.email.trim().toLowerCase())
})

test('aturan waktu port rules.ts: jendela 06:00–17:00 WIB, telat floor minimal 1 menit', () => {
  const at = (time: string) => atWib('2026-12-21', time)
  assert.equal(lateMinutes(at('08:00:00')), 0)
  assert.equal(lateMinutes(at('08:00:01')), 1)
  assert.equal(lateMinutes(at('08:01:01')), 1)
  assert.equal(lateMinutes(at('08:10:00')), 10)
  assert.equal(lateMinutes(at('16:59:59')), 539)
  assert.equal(withinCheckInWindow(at('05:59:59')), false)
  assert.equal(withinCheckInWindow(at('06:00:00')), true)
  assert.equal(withinCheckInWindow(at('17:00:00')), false)
  assert.equal(wibDate(new Date('2026-12-20T17:00:00.000Z')), '2026-12-21')
})

test('riwayat 14 tanggal WIB: hanya hari kerja eligible, jam di dalam jendela, tanpa masa depan', () => {
  const { from, today } = seedWindow(REFERENCE)
  assert.deepEqual({ from, today }, { from: '2026-12-08', today: '2026-12-21' })
  const plan = planAttendances(REFERENCE)
  assert.equal(plan.length, 135)
  const keys = new Set<string>()
  for (const item of plan) {
    assert.ok(item.date >= from && item.date <= today && isWorkday(item.date), item.date)
    assert.equal(wibDate(item.checkedInAt), item.date)
    assert.ok(withinCheckInWindow(item.checkedInAt) && item.checkedInAt <= REFERENCE)
    assert.equal(item.lateMinutes, lateMinutes(item.checkedInAt))
    assert.equal(item.status, item.lateMinutes > 0 ? 'TERLAMBAT' : 'HADIR')
    assert.match(item.idempotencyKey, /^[A-Za-z0-9_-]{16,128}$/)
    assert.ok(Math.abs(item.latitude) <= 90 && Math.abs(item.longitude) <= 180 && item.accuracyMeters >= 0)
    assert.equal(item.latitude, Math.round(item.latitude * 1e6) / 1e6)
    assert.ok(item.locationCapturedAt < item.checkedInAt)
    assert.equal(item.locationLabel, `Lokasi perangkat · akurasi ±${item.accuracyMeters} m`)
    keys.add(`${item.employee.nik}|${item.date}`)
  }
  assert.equal(keys.size, plan.length)
  assert.deepEqual(new Set(plan.map(item => item.status)), new Set(['HADIR', 'TERLAMBAT']))
  const workdays = new Set(plan.map(item => item.date)).size
  assert.ok(plan.length < workdays * SEED_EMPLOYEES.length, 'ada hari kerja tanpa record')
})

test('hari acuan: 10 tepat waktu, 2 terlambat, 5 tanpa record termasuk Nadia', () => {
  const todays = planAttendances(REFERENCE).filter(item => item.date === '2026-12-21')
  assert.equal(todays.filter(item => item.status === 'HADIR').length, 10)
  assert.equal(todays.filter(item => item.status === 'TERLAMBAT').length, 2)
  assert.ok(!todays.some(item => item.employee.nik === SEED_TEST_EMPLOYEE.nik))
})

test('deterministik untuk acuan sama; check-in yang belum terjadi dan akhir pekan tidak dibuat', () => {
  assert.deepEqual(planAttendances(REFERENCE), planAttendances(new Date(REFERENCE.getTime())))
  const early = planAttendances(new Date('2026-12-21T00:30:00.000Z')).filter(item => item.date === '2026-12-21')
  assert.deepEqual([early.length, early.filter(item => item.status === 'TERLAMBAT').length], [10, 0])
  assert.equal(planAttendances(new Date('2026-12-20T23:59:59.000Z')).filter(item => item.date === '2026-12-21').length, 0)
  const saturday = planAttendances(new Date('2026-12-19T05:00:00.000Z'))
  assert.ok(saturday.length > 0 && !saturday.some(item => !isWorkday(item.date)))
})

test('bukti PNG sintetis valid dan fingerprint mengikuti rumus kontrak §7', () => {
  const png = syntheticEvidencePng(3)
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  assert.ok(png.length > 0 && png.length <= 5 * 1024 * 1024)
  let offset = 8
  const types: string[] = []
  let pixels = Buffer.alloc(0)
  while (offset < png.length) {
    const length = png.readUInt32BE(offset)
    const type = png.toString('ascii', offset + 4, offset + 8)
    const data = png.subarray(offset + 8, offset + 8 + length)
    assert.equal(png.readUInt32BE(offset + 8 + length), crc32(png.subarray(offset + 4, offset + 8 + length)), type)
    if (type === 'IHDR') assert.deepEqual([data.readUInt32BE(0), data.readUInt32BE(4), data[8], data[9]], [64, 64, 8, 2])
    if (type === 'IDAT') pixels = inflateSync(data)
    types.push(type)
    offset += 12 + length
  }
  assert.deepEqual(types, ['IHDR', 'IDAT', 'IEND'])
  assert.equal(pixels.length, (64 * 3 + 1) * 64)
  const [item] = planAttendances(REFERENCE)
  assert.ok(item)
  assert.match(payloadSha256(png, item), /^[0-9a-f]{64}$/)
  assert.notEqual(payloadSha256(png, item), payloadSha256(png, { ...item, accuracyMeters: item.accuracyMeters + 1 }))
})
