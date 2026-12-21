import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hashPassword, verifyPassword } from '../src/common/password'

test('hash scrypt bersalt berformat PHC, muat di password_hash dan dapat diverifikasi', async () => {
  const first = await hashPassword('rahasia-uji')
  const second = await hashPassword('rahasia-uji')
  assert.match(first, /^\$scrypt\$ln=14,r=8,p=5\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/)
  assert.ok(first.length <= 255 && /^[\x20-\x7e]+$/.test(first))
  assert.notEqual(first, second)
  assert.doesNotMatch(first, /rahasia/)
  assert.equal(await verifyPassword('rahasia-uji', first), true)
  assert.equal(await verifyPassword('rahasia-uji', second), true)
  assert.equal(await verifyPassword('rahasia-salah', first), false)
})

test('hash rusak atau parameter di luar batas selalu ditolak', async () => {
  const valid = await hashPassword('rahasia-uji')
  assert.equal(await verifyPassword('rahasia-uji', ''), false)
  assert.equal(await verifyPassword('rahasia-uji', valid.replace('ln=14', 'ln=30')), false)
  assert.equal(await verifyPassword('rahasia-uji', valid.replace('$scrypt$', '$argon2id$')), false)
})
