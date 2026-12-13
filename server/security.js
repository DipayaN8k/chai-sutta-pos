import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scryptAsync = promisify(scrypt)

// scrypt with a random salt per password. These settings are one of OWASP's recommended sets
// (N = 2^15, r = 8, p = 3). The settings are stored with each hash, so they can be raised later.
const SCRYPT = { N: 32768, r: 8, p: 3 }
const MAXMEM = 64 * 1024 * 1024
const PREFIX = `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$`

export const randomToken = () => randomBytes(32).toString('base64url')
export const sha256 = value => createHash('sha256').update(value).digest('hex')

/** Returns "scrypt$N$r$p$salt$key". The password itself is never stored. */
export async function hashPassword(password) {
  const salt = randomBytes(16)
  const key = await scryptAsync(password, salt, 32, { ...SCRYPT, maxmem: MAXMEM })
  return `${PREFIX}${salt.toString('base64')}$${key.toString('base64')}`
}

export async function verifyPassword(password, stored) {
  let settings = { N: 32768, r: 8, p: 1 } // the first format, "salt:key"
  let [salt, key] = stored.split(':')
  if (stored.startsWith('scrypt$')) {
    const [, N, r, p, s, k] = stored.split('$')
    settings = { N: Number(N), r: Number(r), p: Number(p) }
    salt = s
    key = k
  }
  const expected = Buffer.from(key, 'base64')
  const actual = await scryptAsync(password, Buffer.from(salt, 'base64'), expected.length, { ...settings, maxmem: MAXMEM })
  return timingSafeEqual(actual, expected)
}

export const needsRehash = stored => !stored.startsWith(PREFIX)

// ---- One-use recovery codes ----

/** 80 random bits, written as XXXX-XXXX-XXXX-XXXX. */
export function newRecoveryCode() {
  return [...randomBytes(16)].map(b => B32[b & 31]).join('').match(/.{4}/g).join('-')
}
export const hashRecoveryCode = code => sha256(String(code).toUpperCase().replace(/[^A-Z0-9]/g, ''))

// ---- Time-based one-time codes (RFC 6238), for the manager's second login step ----

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function newTotpSecret() {
  const bits = [...randomBytes(20)].map(b => b.toString(2).padStart(8, '0')).join('')
  return bits.match(/.{5}/g).map(chunk => B32[parseInt(chunk, 2)]).join('')
}

function base32Decode(secret) {
  const bits = [...secret].map(c => B32.indexOf(c).toString(2).padStart(5, '0')).join('')
  return Buffer.from(bits.match(/.{8}/g).map(byte => parseInt(byte, 2)))
}

export function totpCode(secret, step) {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const mac = createHmac('sha1', base32Decode(secret)).update(counter).digest()
  const offset = mac[mac.length - 1] & 15
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

export const totpStep = (now = Date.now()) => Math.floor(now / 30_000)

/** Returns the matching time step, or null. A step that was already used is refused. */
export function matchTotp(secret, code, lastStep) {
  if (!/^\d{6}$/.test(code)) return null
  const current = totpStep()
  for (const step of [current - 1, current, current + 1]) {
    if (step > lastStep && timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code))) return step
  }
  return null
}

// ---- Cookies ----

export function readCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return rest.join('=')
  }
  return null
}
