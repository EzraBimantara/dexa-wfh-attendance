import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto'

/**
 * Hash password scrypt bawaan node:crypto dengan salt acak per user, disimpan dalam format PHC:
 * `$scrypt$ln=14,r=8,p=5$<salt>$<hash>` (base64 tanpa padding). Parameter N=2^14, r=8, p=5 adalah
 * salah satu konfigurasi minimum OWASP untuk scrypt dan muat di batas memori default Node (32 MiB).
 */
const COST_LOG2 = 14
const BLOCK_SIZE = 8
const PARALLELISM = 5
const SALT_BYTES = 16
const KEY_BYTES = 32
const PHC = /^\$scrypt\$ln=(\d{1,2}),r=(\d{1,2}),p=(\d{1,2})\$([A-Za-z0-9+/]{22,})\$([A-Za-z0-9+/]{43,})$/

function derive(password: string, salt: Buffer, length: number, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, length, options, (error, key) => (error ? reject(error) : resolve(key)))
  })
}

function base64(bytes: Buffer): string {
  return bytes.toString('base64').replace(/=+$/, '')
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES)
  const key = await derive(password, salt, KEY_BYTES, { N: 2 ** COST_LOG2, r: BLOCK_SIZE, p: PARALLELISM })
  return `$scrypt$ln=${COST_LOG2},r=${BLOCK_SIZE},p=${PARALLELISM}$${base64(salt)}$${base64(key)}`
}

/** Verifikasi waktu-konstan. Format tidak dikenal atau parameter di luar batas selalu false. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const match = PHC.exec(stored)
  if (!match) return false
  const [cost, block, parallel] = [Number(match[1]), Number(match[2]), Number(match[3])]
  if (cost < 10 || cost > 17 || block < 1 || block > 8 || parallel < 1 || parallel > 16) return false
  const salt = Buffer.from(match[4] ?? '', 'base64')
  const expected = Buffer.from(match[5] ?? '', 'base64')
  const actual = await derive(password, salt, expected.length, { N: 2 ** cost, r: block, p: parallel, maxmem: 256 * 1024 * 1024 })
  return timingSafeEqual(actual, expected)
}
