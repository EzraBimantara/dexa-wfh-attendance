import { createHash } from 'node:crypto'
import { crc32, deflateSync } from 'node:zlib'
import { addDays, atWib, isWorkday, lateMinutes, wibDate } from '../common/wib'

export type DivisionCode = 'IT' | 'HR' | 'FINANCE' | 'OPERATIONS' | 'QA' | 'RND'

/** Sama dengan apps/web/src/api/mock/seed.ts: enam divisi, 17 karyawan, satu Admin HRD terpisah. */
export const SEED_DIVISIONS: readonly { readonly code: DivisionCode; readonly name: string }[] = [
  { code: 'IT', name: 'IT' },
  { code: 'HR', name: 'Human Resources' },
  { code: 'FINANCE', name: 'Finance' },
  { code: 'OPERATIONS', name: 'Operations' },
  { code: 'QA', name: 'Quality Assurance' },
  { code: 'RND', name: 'Research & Development' },
]

const ROSTER: readonly (readonly [DivisionCode, readonly string[]])[] = [
  ['IT', ['Nadia Putri', 'Arya Pratama', 'Dimas Saputra', 'Salsabila Rahma']],
  ['HR', ['Rani Maharani', 'Bima Wicaksono']],
  ['FINANCE', ['Melati Sari', 'Kevin Wijaya', 'Indra Nugraha']],
  ['OPERATIONS', ['Rendy Kurniawan', 'Dian Lestari', 'Galih Santoso', 'Ayu Puspita']],
  ['QA', ['Fajar Hidayat', 'Anisa Safitri']],
  ['RND', ['Surya Aditya', 'Tiara Kusuma']],
]

export interface SeedPerson { readonly name: string; readonly email: string }
export interface SeedEmployee extends SeedPerson {
  readonly index: number
  readonly nik: string
  readonly divisionCode: DivisionCode
}

/** NIK EMP-001…EMP-017 dan email sintetis @dexa.example, urutan sama dengan fixture frontend. */
export const SEED_EMPLOYEES: readonly SeedEmployee[] = ROSTER
  .flatMap(([divisionCode, names]) => names.map(name => ({ divisionCode, name })))
  .map(({ divisionCode, name }, index) => ({
    index,
    nik: `EMP-${String(index + 1).padStart(3, '0')}`,
    name,
    email: `${name.toLowerCase().replaceAll(' ', '.')}@dexa.example`,
    divisionCode,
  }))

/** Nadia Putri EMP-001: akun uji karyawan dan jangkar tanggal acuan seed. */
export const SEED_TEST_EMPLOYEE: SeedEmployee = SEED_EMPLOYEES[0] as SeedEmployee
export const SEED_HRD: SeedPerson = { name: 'Ratna Wulandari', email: 'ratna.wulandari@dexa.example' }

export const HISTORY_DAYS = 14

export interface PlannedAttendance {
  readonly employee: SeedEmployee
  readonly date: string
  readonly checkedInAt: Date
  readonly status: 'HADIR' | 'TERLAMBAT'
  readonly lateMinutes: number
  readonly latitude: number
  readonly longitude: number
  readonly accuracyMeters: number
  readonly locationCapturedAt: Date
  readonly locationLabel: string
  readonly idempotencyKey: string
}

/** 14 tanggal kalender WIB yang berakhir pada tanggal WIB acuan. */
export function seedWindow(reference: Date): { readonly from: string; readonly today: string } {
  const today = wibDate(reference)
  return { from: addDays(today, -(HISTORY_DAYS - 1)), today }
}

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6
}

/**
 * Rencana absensi dengan pola seed mock frontend. Hari acuan: 10 tepat waktu, 2 terlambat dan 5 tanpa
 * record, termasuk Nadia. Hari lain bervariasi. Hanya hari kerja, jam 07:00 atau 08:10 WIB, dan tidak
 * melewati instant acuan. Status turunan (BELUM_ABSEN, TANPA_CATATAN) tidak pernah disimpan.
 */
export function planAttendances(reference: Date): PlannedAttendance[] {
  const { from, today } = seedWindow(reference)
  const plan: PlannedAttendance[] = []
  for (let offset = 0; offset < HISTORY_DAYS; offset++) {
    const date = addDays(from, offset)
    if (!isWorkday(date)) continue
    for (const employee of SEED_EMPLOYEES) {
      const { index } = employee
      const isToday = date === today
      if (isToday ? index === 0 || index >= 13 : (index + offset) % 5 === 0) continue
      const late = isToday ? index >= 11 : (index + offset) % 4 === 0
      const checkedInAt = atWib(date, late ? '08:10:00' : '07:00:00')
      if (checkedInAt.getTime() > reference.getTime()) continue
      const minutes = lateMinutes(checkedInAt)
      // Koordinat sintetis di sekitar Jakarta, bukan lokasi orang sungguhan.
      const accuracyMeters = 8 + ((index * 7 + offset * 3) % 25)
      plan.push({
        employee,
        date,
        checkedInAt,
        status: minutes > 0 ? 'TERLAMBAT' : 'HADIR',
        lateMinutes: minutes,
        latitude: round6(-6.2 + (index % 6) * 0.0125 + (offset % 3) * 0.0004),
        longitude: round6(106.8166 + (index % 4) * 0.0111 - (offset % 2) * 0.0003),
        accuracyMeters,
        locationCapturedAt: new Date(checkedInAt.getTime() - (20 + (index % 5) * 7) * 1000),
        // Label kasar kontrak §7, tanpa geocoding.
        locationLabel: `Lokasi perangkat · akurasi ±${Math.round(accuracyMeters)} m`,
        idempotencyKey: `seed-${employee.nik}-${date.replaceAll('-', '')}`,
      })
    }
  }
  return plan
}

/** Fingerprint kontrak §7: SHA-256(byte foto ‖ 0x00 ‖ JSON [latitude, longitude, accuracyMeters, capturedAt]). */
export function payloadSha256(photo: Buffer, item: Pick<PlannedAttendance, 'latitude' | 'longitude' | 'accuracyMeters' | 'locationCapturedAt'>): string {
  const location = JSON.stringify([item.latitude, item.longitude, item.accuracyMeters, item.locationCapturedAt.toISOString()])
  return createHash('sha256').update(photo).update(Buffer.from([0])).update(location, 'utf8').digest('hex')
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, checksum])
}

/** PNG RGB 64×64 sintetis: gradasi netral dengan rona per karyawan. Fixture lokal, bukan foto orang. */
export function syntheticEvidencePng(tint: number): Buffer {
  const size = 64
  const stride = size * 3 + 1
  const base = [120 + ((tint * 37) % 90), 130 + ((tint * 53) % 80), 140 + ((tint * 29) % 80)]
  const pixels = Buffer.alloc(stride * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const shade = Math.round(((x + y) / (2 * (size - 1))) * 80)
      // Kanal 70–249; byte filter tiap baris tetap 0 (None).
      base.forEach((channel, rgb) => { pixels[y * stride + 1 + x * 3 + rgb] = channel - shade + 30 })
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8 // bit depth
  header[9] = 2 // truecolor RGB; compression, filter dan interlace 0
  return Buffer.concat([PNG_SIGNATURE, pngChunk('IHDR', header), pngChunk('IDAT', deflateSync(pixels)), pngChunk('IEND', Buffer.alloc(0))])
}
