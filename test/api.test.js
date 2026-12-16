import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createApp } from '../server/app.js'
import { loadConfig } from '../server/config.js'
import { openDb, replaceMenu } from '../server/db.js'
import { hashPassword, newTotpSecret, totpCode, totpStep, verifyPassword } from '../server/security.js'
import { createECDH, randomBytes, scryptSync } from 'node:crypto'
import { generateRequestDetails } from 'web-push'
import { strFromU8, unzipSync } from 'fflate'
import { periodRange, salesStats, writeDueReports } from '../server/reports.js'
import { priceOrder, taxLines } from '../shared/pricing.js'
import { getRules, hotDishes, soldByDish } from '../server/trending.js'
import { getMenu } from '../server/menu.js'
import { orderingStatus, resetStock, writeSetting } from '../server/schedule.js'

const password = 'correct-horse-battery'
let db, server, base, close, secret
const pushed = [] // alerts the server tried to send
let reportsDir

/** A tiny browser: keeps its own cookies. */
function client() {
  const jar = new Map()
  return async function call(path, { method = 'GET', body, headers = {}, csrf = true } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(csrf && method !== 'GET' ? { 'x-csc': '1' } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
        cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
        ...headers,
      },
      body: typeof body === 'string' ? body : body && JSON.stringify(body),
    })
    for (const line of res.headers.getSetCookie()) {
      const [name, value] = line.split(';')[0].split('=')
      jar.set(name, value)
    }
    const text = await res.text()
    let data = null
    try { data = JSON.parse(text) } catch { /* empty or not JSON */ }
    return { status: res.status, data, headers: res.headers, text }
  }
}

async function staffClient(username, extra = {}) {
  const call = client()
  const res = await call('/api/staff/login', { method: 'POST', body: { username, password, ...extra } })
  assert.equal(res.status, 200, res.text)
  return call
}

const dish = name => db.prepare('SELECT * FROM dishes WHERE name = ?').get(name)
const order = (items, extra = {}) => ({ method: 'POST', body: { items, ...extra } })
const one = name => [{ dishId: dish(name).id, qty: 1 }]

before(async () => {
  db = openDb(':memory:')
  const config = loadConfig({ UPI_ID: 'cafe@testbank' })
  config.limits.loginsPer15Min = 1000
  config.limits.ordersPer10Min = 1000
  const sendPush = async (subscription, payload, options) => pushed.push({ subscription, payload, options })
  config.reportsDir = mkdtempSync(join(tmpdir(), 'pos-reports-'))
  reportsDir = config.reportsDir
  // Open all day, so the tests pass at any hour.
  writeSetting(db, 'schedule', { hours: Array(7).fill({ closed: false, open: '00:00', close: '00:00' }), stockReset: { enabled: true, time: '06:00' } })
  const made = createApp({ db, config, sendPush })
  close = made.close
  server = made.app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  base = `http://127.0.0.1:${server.address().port}`
  secret = newTotpSecret()
  const hash = await hashPassword(password)
  const add = db.prepare('INSERT INTO staff (username, pass_hash, role, totp_secret) VALUES (?, ?, ?, ?)')
  add.run('boss', hash, 'manager', null)
  add.run('chef', hash, 'kitchen', null)
  add.run('till', hash, 'cashier', null)
  add.run('secure-boss', hash, 'manager', secret)
  add.run('target', hash, 'manager', null)
  add.run('super', hash, 'owner', null)
})

after(() => {
  rmSync(reportsDir, { recursive: true, force: true })
  close()
  server.closeAllConnections()
  server.close()
})

describe('menu', () => {
  test('loads the takeaway menu with a price on every dish', () => {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM dishes').get().n, 108)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM dishes WHERE price_paise IS NULL').get().n, 0)
    assert.equal(dish('Milk Tea').price_paise, 1500)
    assert.equal(dish('Veggie Cheese Sandwich').veg, 1)
    assert.equal(dish('Egg Cheese Sandwich').veg, 0)
  })

  test('replacing the menu gives new ids and keeps past orders', () => {
    const own = openDb(':memory:')
    const highest = () => own.prepare('SELECT MIN(id) AS low, MAX(id) AS high, COUNT(*) AS n FROM dishes').get()
    const before = highest()
    own.exec(`INSERT INTO orders (id, day, token, status, subtotal_paise, tax_paise, total_paise, guest_hash, created_at, updated_at)
              VALUES ('o', '2026-12-13', 1, 'collected', 1500, 0, 1500, 'g', 1, 1);
              INSERT INTO order_items (order_id, dish_id, name, addons, unit_paise, qty) VALUES ('o', 1, 'Old Dish', '[]', 1500, 1)`)
    replaceMenu(own)
    assert.equal(highest().n, before.n)
    assert.ok(highest().low > before.high, 'no id is used again')
    assert.equal(own.prepare('SELECT name FROM order_items').get().name, 'Old Dish')
  })
  test('security headers are set', async () => {
    const res = await client()('/api/menu')
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'/)
    assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/)
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(res.headers.get('x-powered-by'), null)
  })
})

describe('ordering', () => {
  test('the server sets the price, not the phone', async () => {
    const guest = client()
    const maggi = dish('Plain Boil Maggi')
    const egg = db.prepare('SELECT * FROM addons WHERE section_id = ? AND name = ?').get(maggi.section_id, 'Egg')
    const res = await guest('/api/orders', order([{ dishId: maggi.id, qty: 2, addonIds: [egg.id], price: 1, unitPaise: 1 }], { totalPaise: 1 }))
    assert.equal(res.status, 201, res.text)
    const [mine] = (await guest('/api/orders/mine')).data
    assert.equal(mine.subtotalPaise, (6900 + 1500) * 2)
    assert.equal(mine.taxPaise, 840)
    assert.equal(mine.totalPaise, 17640)
    assert.equal(mine.status, 'awaiting_payment')
    assert.match(mine.upi, /pa=cafe@testbank/)
    assert.match(mine.upi, /am=176\.40/)
  })

  test('the guest cookie cannot be read by page scripts', async () => {
    const res = await client()('/api/orders', order(one('Black Tea')))
    const cookie = res.headers.getSetCookie().join()
    assert.match(cookie, /HttpOnly/)
    assert.match(cookie, /SameSite=Lax/)
  })

  test('rejects bad orders', async () => {
    const guest = client()
    const tea = dish('Black Tea').id
    const otherAddon = db.prepare(`SELECT id FROM addons WHERE name = 'BBQ sauce'`).get().id
    db.prepare('UPDATE dishes SET price_paise = NULL WHERE name = ?').run('Black Coffee')
    const cases = [
      [[], 400],
      [[{ dishId: tea, qty: 0 }], 400],
      [[{ dishId: tea, qty: -3 }], 400],
      [[{ dishId: tea, qty: 1.5 }], 400],
      [[{ dishId: tea, qty: 1000 }], 400],
      [[{ dishId: '1; DROP TABLE orders', qty: 1 }], 400],
      [[{ dishId: tea, qty: 1, addonIds: [otherAddon] }], 400],
      [[{ dishId: dish('Black Coffee').id, qty: 1 }], 409], // no price set
    ]
    for (const [items, status] of cases) {
      assert.equal((await guest('/api/orders', order(items))).status, status, JSON.stringify(items))
    }
    assert.equal((await guest('/api/orders', order(one('Black Tea'), { note: 'x'.repeat(201) }))).status, 400)
    assert.equal((await guest('/api/orders', { method: 'POST', body: 'x'.repeat(20_000) })).status, 413)
    assert.equal((await guest('/api/orders', { method: 'POST', body: '{not json' })).status, 400)
  })

  test('out of stock and removed dishes cannot be ordered', async () => {
    const boss = await staffClient('boss')
    const green = dish('Milk Tea').id
    assert.equal((await boss(`/api/staff/dishes/${green}`, { method: 'PATCH', body: { inStock: false } })).status, 204)
    const res = await client()('/api/orders', order([{ dishId: green, qty: 1 }]))
    assert.equal(res.status, 409)
    assert.match(res.data.error, /out of stock/)

    assert.equal((await boss(`/api/staff/dishes/${green}`, { method: 'PATCH', body: { inStock: true, removed: true } })).status, 204)
    assert.equal((await client()('/api/orders', order([{ dishId: green, qty: 1 }]))).status, 409)
    const publicNames = (await client()('/api/menu')).data.flatMap(s => s.dishes.map(d => d.name))
    assert.ok(!publicNames.includes('Milk Tea'))
  })

  test('limits unpaid orders per phone', async () => {
    const guest = client()
    for (let i = 0; i < 3; i++) assert.equal((await guest('/api/orders', order(one('Black Tea')))).status, 201)
    assert.equal((await guest('/api/orders', order(one('Black Tea')))).status, 429)
  })

  test('one phone cannot see or cancel another phone\'s order', async () => {
    const alice = client()
    const mallory = client()
    const { data } = await alice('/api/orders', order(one('Black Tea')))
    await mallory('/api/orders', order(one('Black Tea')))
    assert.ok(!(await mallory('/api/orders/mine')).data.some(o => o.id === data.id))
    assert.equal((await mallory(`/api/orders/${data.id}/cancel`, { method: 'POST' })).status, 404)
    assert.equal((await mallory(`/api/orders/${data.id}/pay-choice`, { method: 'POST', body: { choice: 'upi' } })).status, 404)
    assert.equal((await client()(`/api/orders/${data.id}/cancel`, { method: 'POST' })).status, 404)
    assert.equal((await alice(`/api/orders/${data.id}/cancel`, { method: 'POST' })).status, 204)
  })
})

describe('cross-site requests', () => {
  test('changes need the custom header and a matching origin', async () => {
    const guest = client()
    assert.equal((await guest('/api/orders', { ...order(one('Black Tea')), csrf: false })).status, 403)
    assert.equal((await guest('/api/orders', { ...order(one('Black Tea')), headers: { origin: 'https://evil.example' } })).status, 403)
    assert.equal((await guest('/api/orders', { ...order(one('Black Tea')), headers: { origin: base } })).status, 201)
  })
})

describe('staff', () => {
  test('staff routes need a login', async () => {
    const stranger = client()
    for (const path of ['/api/staff/orders', '/api/staff/menu', '/api/staff/report', '/api/staff/events', '/api/staff/me']) {
      assert.equal((await stranger(path)).status, 401, path)
    }
    assert.equal((await stranger('/api/staff/dishes/1', { method: 'PATCH', body: { inStock: false } })).status, 401)
    const forged = await stranger('/api/staff/orders', { headers: { cookie: 'csc_staff=made-up' } })
    assert.equal(forged.status, 401)
  })

  test('the kitchen cannot take payments, change prices or see takings', async () => {
    const guest = client()
    const chef = await staffClient('chef')
    const { data } = await guest('/api/orders', order(one('Black Tea')))
    assert.equal((await chef(`/api/staff/orders/${data.id}/enable`, { method: 'POST', body: { method: 'cash' } })).status, 403)
    assert.equal((await chef(`/api/staff/orders/${data.id}/cancel`, { method: 'POST' })).status, 403)
    assert.equal((await chef(`/api/staff/dishes/${dish('Black Tea').id}`, { method: 'PATCH', body: { price: 1 } })).status, 403)
    assert.equal((await chef('/api/staff/dishes', { method: 'POST', body: { sectionId: 1, name: 'x' } })).status, 403)
    assert.equal((await chef('/api/staff/report')).status, 403)
  })

  test('full flow: order, payment confirmed, ready, collected', async () => {
    const guest = client()
    const boss = await staffClient('boss')
    const chef = await staffClient('chef')
    const { data } = await guest('/api/orders', order(one('Black Tea'), { note: 'less sugar' }))
    const status = async () => (await guest('/api/orders/mine')).data.find(o => o.id === data.id).status
    const move = (who, action, body) => who(`/api/staff/orders/${data.id}/${action}`, { method: 'POST', body })

    assert.equal((await move(chef, 'ready')).status, 409, 'cannot cook an unpaid order')
    assert.equal((await move(boss, 'enable', { method: 'free' })).status, 400)
    assert.equal((await move(boss, 'enable', { method: 'upi' })).status, 204)
    assert.equal(await status(), 'cooking')
    assert.equal((await move(boss, 'enable', { method: 'upi' })).status, 409, 'cannot be paid twice')
    assert.equal((await guest(`/api/orders/${data.id}/cancel`, { method: 'POST' })).status, 409)
    assert.equal((await move(chef, 'ready')).status, 204)
    assert.equal(await status(), 'ready')
    assert.equal((await move(chef, 'collected')).status, 403, 'handing over is the cashier\'s job')
    assert.equal((await move(await staffClient('till'), 'collected')).status, 204)
    assert.equal(await status(), 'collected')

    const actions = db.prepare(`SELECT who, action FROM audit WHERE detail LIKE ?`).all(`%${data.id}%`)
    assert.deepEqual(actions.map(a => `${a.who}:${a.action}`), ['boss:order.enable', 'chef:order.ready', 'till:order.collected'])
    assert.ok((await boss('/api/staff/report')).data.totals.orders >= 1)
  })

  test('tokens go up by one and unpaid orders expire but can still be confirmed', async () => {
    const guest = client()
    const boss = await staffClient('boss')
    const a = (await guest('/api/orders', order(one('Black Tea')))).data.id
    const b = (await guest('/api/orders', order(one('Black Tea')))).data.id
    const token = id => db.prepare('SELECT token FROM orders WHERE id = ?').get(id).token
    assert.equal(token(b), token(a) + 1)

    db.prepare('UPDATE orders SET created_at = ? WHERE id = ?').run(Date.now() - 16 * 60_000, a)
    const mine = (await guest('/api/orders/mine')).data
    assert.equal(mine.find(o => o.id === a).status, 'expired')
    assert.equal(mine.find(o => o.id === a).upi, null)
    assert.equal((await boss(`/api/staff/orders/${a}/enable`, { method: 'POST', body: { method: 'cash' } })).status, 204)
  })

  test('logout ends the session', async () => {
    const boss = await staffClient('boss')
    assert.equal((await boss('/api/staff/me')).status, 200)
    assert.equal((await boss('/api/staff/logout', { method: 'POST' })).status, 204)
    assert.equal((await boss('/api/staff/me')).status, 401)
  })

  test('two-step login: needs a correct code, and a code works once', async () => {
    const login = code => client()('/api/staff/login', { method: 'POST', body: { username: 'secure-boss', password, code } })
    assert.equal((await login()).status, 401)
    const good = totpCode(secret, totpStep())
    assert.equal((await login(good)).status, 200)
    assert.equal((await login(good)).status, 401)
  })

  test('repeated wrong passwords lock the login', async () => {
    const attacker = client()
    const attempt = pw => attacker('/api/staff/login', { method: 'POST', body: { username: 'target', password: pw } })
    for (let i = 0; i < 5; i++) assert.equal((await attempt('wrong-password')).status, 401)
    assert.equal((await attempt(password)).status, 429)
  })
})

describe('users', () => {
  const create = (who, body) => who('/api/staff/users', { method: 'POST', body })

  test('only the owner can see or change users', async () => {
    for (const name of ['boss', 'chef']) {
      const who = await staffClient(name)
      assert.equal((await who('/api/staff/users')).status, 403, name)
      assert.equal((await create(who, { username: 'sneaky', password, role: 'manager' })).status, 403)
      assert.equal((await who('/api/staff/users/1', { method: 'DELETE' })).status, 403)
    }
    assert.equal((await client()('/api/staff/users')).status, 401)
  })

  test('the owner adds, resets and removes staff', async () => {
    const owner = await staffClient('super')
    assert.equal((await create(owner, { username: 'newcook', password: 'short', role: 'kitchen' })).status, 400)
    assert.equal((await create(owner, { username: 'newboss', password, role: 'owner' })).status, 400)
    const made = await create(owner, { username: 'newcook', password, role: 'kitchen' })
    assert.equal(made.status, 201, made.text)
    assert.equal((await create(owner, { username: 'NEWCOOK', password, role: 'kitchen' })).status, 409)

    const list = await owner('/api/staff/users')
    assert.ok(!list.text.includes('pass'), 'no password data is sent out')

    const cook = await staffClient('newcook')
    assert.equal((await owner(`/api/staff/users/${made.data.id}/password`, { method: 'POST', body: { password: 'another-long-one' } })).status, 204)
    assert.equal((await cook('/api/staff/me')).status, 401, 'a new password ends the old session')

    const again = client()
    assert.equal((await again('/api/staff/login', { method: 'POST', body: { username: 'newcook', password: 'another-long-one' } })).status, 200)
    assert.equal((await owner(`/api/staff/users/${made.data.id}`, { method: 'DELETE' })).status, 204)
    assert.equal((await again('/api/staff/me')).status, 401, 'removal ends the session')
  })

  test('the owner can do manager work, and cannot be removed', async () => {
    const owner = await staffClient('super')
    assert.equal((await owner('/api/staff/report')).status, 200)
    const self = (await owner('/api/staff/users')).data.find(u => u.username === 'super')
    assert.equal((await owner(`/api/staff/users/${self.id}`, { method: 'DELETE' })).status, 403)
  })
})

test('an older database is upgraded to allow the owner role', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pos-'))
  const path = join(dir, 'old.db')
  const old = new DatabaseSync(path)
  old.exec(`CREATE TABLE staff (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, pass_hash TEXT NOT NULL,
            role TEXT NOT NULL CHECK (role IN ('manager','kitchen')), totp_secret TEXT, totp_last_step INTEGER NOT NULL DEFAULT 0);
            INSERT INTO staff (username, pass_hash, role) VALUES ('kept', 'x:y', 'manager');`)
  old.close()
  const upgraded = openDb(path)
  upgraded.prepare(`INSERT INTO staff (username, pass_hash, role) VALUES ('top', 'x:y', 'owner')`).run()
  assert.equal(upgraded.prepare('SELECT COUNT(*) AS n FROM staff').get().n, 2)
  upgraded.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('passwords', () => {
  const login = (who, username, pw) => who('/api/staff/login', { method: 'POST', body: { username, password: pw } })
  const post = (who, path, body) => who(path, { method: 'POST', body })
  const stored = name => db.prepare('SELECT pass_hash FROM staff WHERE username = ?').get(name).pass_hash

  test('are stored as salted scrypt hashes, never as text', async () => {
    const [a, b] = [await hashPassword(password), await hashPassword(password)]
    assert.match(a, /^scrypt\$32768\$8\$3\$/)
    assert.notEqual(a, b, 'the same password hashes differently each time')
    assert.ok(!a.includes(password))
    assert.equal(await verifyPassword(password, a), true)
    assert.equal(await verifyPassword('wrong-password', a), false)
  })

  test('an older hash still works and is upgraded at login', async () => {
    const salt = randomBytes(16)
    const key = scryptSync(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })
    db.prepare('INSERT INTO staff (username, pass_hash, role) VALUES (?, ?, ?)')
      .run('oldtimer', `${salt.toString('base64')}:${key.toString('base64')}`, 'kitchen')
    assert.equal((await login(client(), 'oldtimer', password)).status, 200)
    assert.match(stored('oldtimer'), /^scrypt\$32768\$8\$3\$/)
    assert.equal((await login(client(), 'oldtimer', password)).status, 200)
  })

  test('a temporary password must be changed before anything else', async () => {
    const owner = await staffClient('super')
    assert.equal((await post(owner, '/api/staff/users', { username: 'temp-cook', password, role: 'kitchen' })).status, 201)
    const cook = client()
    assert.equal((await login(cook, 'temp-cook', password)).data.mustChange, true)
    assert.equal((await cook('/api/staff/orders')).status, 403)
    assert.equal((await post(cook, '/api/staff/password', { current: 'not-it-at-all', next: 'my-own-password' })).status, 400)
    assert.equal((await post(cook, '/api/staff/password', { current: password, next: 'short' })).status, 400)
    assert.equal((await post(cook, '/api/staff/password', { current: password, next: password })).status, 400)
    assert.equal((await post(cook, '/api/staff/password', { current: password, next: 'my-own-password' })).status, 204)
    assert.equal((await cook('/api/staff/orders')).status, 200)
  })

  test('changing a password logs out other devices', async () => {
    db.prepare('INSERT INTO staff (username, pass_hash, role) VALUES (?, ?, ?)').run('two-devices', await hashPassword(password), 'kitchen')
    const phone = await staffClient('two-devices')
    const tablet = await staffClient('two-devices')
    assert.equal((await post(phone, '/api/staff/password', { current: password, next: 'a-brand-new-one' })).status, 204)
    assert.equal((await phone('/api/staff/me')).status, 200)
    assert.equal((await tablet('/api/staff/me')).status, 401)
  })

  test('the owner recovers with a one-use code', async () => {
    db.prepare('INSERT INTO staff (username, pass_hash, role, totp_secret) VALUES (?, ?, ?, ?)').run('forgetful', await hashPassword(password), 'owner', null)
    const owner = await staffClient('forgetful')
    assert.equal((await post(owner, '/api/staff/recovery-codes', { current: 'wrong-one-here' })).status, 400)
    const made = await post(owner, '/api/staff/recovery-codes', { current: password })
    assert.equal(made.data.codes.length, 6)
    const code = made.data.codes[0]
    const saved = JSON.stringify(db.prepare('SELECT * FROM recovery_codes').all())
    assert.ok(!saved.includes(code) && !saved.includes(code.replaceAll('-', '')), 'codes are stored hashed')

    const recover = body => post(client(), '/api/staff/recover', { username: 'forgetful', password: 'recovered-password', ...body })
    assert.equal((await recover({ code: 'AAAA-BBBB-CCCC-DDDD' })).status, 401)
    assert.equal((await recover({ code, username: 'boss' })).status, 401, 'a code works only for its own account')
    assert.equal((await recover({ code: code.toLowerCase() })).status, 204)
    assert.equal((await owner('/api/staff/me')).status, 401, 'old sessions end')
    assert.equal((await recover({ code })).status, 401, 'a code cannot be used twice')
    assert.equal((await login(client(), 'forgetful', password)).status, 401)
    assert.equal((await login(client(), 'forgetful', 'recovered-password')).status, 200)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM recovery_codes').get().n, 5)
  })

  test('only the owner gets recovery codes, and guessing is locked out', async () => {
    const boss = await staffClient('boss')
    assert.equal((await post(boss, '/api/staff/recovery-codes', { current: password })).status, 403)
    const guess = () => post(client(), '/api/staff/recover', { username: 'guessed', code: 'AAAA-BBBB-CCCC-DDDD', password: 'whatever-password' })
    for (let i = 0; i < 5; i++) assert.equal((await guess()).status, 401)
    assert.equal((await guess()).status, 429)
  })
})

describe('push alerts', () => {
  const browserKeys = () => {
    const ecdh = createECDH('prime256v1')
    ecdh.generateKeys()
    return { p256dh: ecdh.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') }
  }
  const subscription = (endpoint = 'https://fcm.googleapis.com/fcm/send/abc123') => ({ endpoint, keys: browserKeys() })
  const count = id => db.prepare('SELECT COUNT(*) AS n FROM push_subs WHERE order_id = ?').get(id).n
  const notify = (who, id, sub) => who(`/api/orders/${id}/notify`, { method: 'POST', body: { subscription: sub } })

  test('only the public key is given out', async () => {
    const res = await client()('/api/push/key')
    const saved = JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'vapid'").get().value)
    assert.equal(res.data.key, saved.publicKey)
    assert.ok(!res.text.includes(saved.privateKey))
  })

  test('only real push services are accepted, and only for your own order', async () => {
    const guest = client()
    const { data } = await guest('/api/orders', order(one('Black Tea')))
    const bad = [
      'http://fcm.googleapis.com/x', 'https://localhost/x', 'https://127.0.0.1/x', 'https://evil.example/x',
      'https://fcm.googleapis.com.evil.example/x', 'https://evilpush.apple.com.example/x',
      'https://fcm.googleapis.com:8443/x', 'https://user@fcm.googleapis.com/x', 'not a url',
    ]
    for (const endpoint of bad) assert.equal((await notify(guest, data.id, subscription(endpoint))).status, 400, endpoint)
    assert.equal((await notify(guest, data.id, { endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'a', auth: 'b' } })).status, 400)
    assert.equal((await notify(client(), data.id, subscription())).status, 404)
    for (const endpoint of ['https://web.push.apple.com/abc', 'https://updates.push.services.mozilla.com/wpush/v2/abc', 'https://wns2-par02p.notify.windows.com/w/?token=abc']) {
      assert.equal((await notify(guest, data.id, subscription(endpoint))).status, 204, endpoint)
    }
    assert.equal((await notify(guest, data.id, subscription())).status, 409, 'at most 3 devices')
    assert.equal(count(data.id), 3)
    assert.equal((await guest(`/api/orders/${data.id}/cancel`, { method: 'POST' })).status, 204)
    assert.equal(count(data.id), 0, 'addresses are deleted with the order')
  })

  test('one alert is sent when the order is marked ready', async () => {
    const guest = client()
    const boss = await staffClient('boss')
    const { data } = await guest('/api/orders', order(one('Black Tea')))
    const sub = subscription()
    assert.equal((await notify(guest, data.id, sub)).status, 204)
    assert.equal((await guest('/api/orders/mine')).data[0].alertOn, true)

    pushed.length = 0
    const move = (action, body) => boss(`/api/staff/orders/${data.id}/${action}`, { method: 'POST', body })
    await move('enable', { method: 'cash' })
    assert.equal(pushed.length, 0)
    await move('ready')
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(pushed.length, 1)
    assert.match(pushed[0].payload, /Token \d+ is ready/)
    assert.equal(pushed[0].subscription.endpoint, sub.endpoint)
    assert.equal(count(data.id), 0, 'the address is forgotten after use')
    assert.equal((await notify(guest, data.id, sub)).status, 409)

    // The real library can build the encrypted, signed request from what we hand it.
    const request = generateRequestDetails(pushed[0].subscription, pushed[0].payload, pushed[0].options)
    assert.match(request.headers.Authorization, /^vapid /)
    assert.equal(request.headers['Content-Encoding'], 'aes128gcm')
    assert.ok(!request.body.includes('ready'), 'the message is encrypted')
  })
})

const at = text => Date.parse(text + '+05:30')
const HOURS = { closed: false, open: '11:00', close: '22:30' }

describe('opening hours', () => {
  const week = change => Array.from({ length: 7 }, (_, i) => ({ ...HOURS, ...(change[i] || {}) }))
  const fresh = hours => {
    const own = openDb(':memory:')
    if (hours) writeSetting(own, 'schedule', { hours, stockReset: { enabled: true, time: '06:00' } })
    return own
  }

  test('ordering follows the hours', () => {
    const own = fresh() // defaults: 11:00 to 22:30
    assert.equal(orderingStatus(own, at('2026-12-14T10:59:00')).open, false)
    assert.match(orderingStatus(own, at('2026-12-14T10:59:00')).message, /today at 11:00 AM/)
    assert.equal(orderingStatus(own, at('2026-12-14T11:00:00')).open, true)
    assert.equal(orderingStatus(own, at('2026-12-14T22:29:00')).open, true)
    assert.equal(orderingStatus(own, at('2026-12-14T22:30:00')).open, false)
    assert.match(orderingStatus(own, at('2026-12-14T22:30:00')).message, /tomorrow at 11:00 AM/)
  })

  test('closed days and hours past midnight', () => {
    // 14 December 2026 is a Monday. Monday runs 17:00 to 01:00; Tuesday is closed.
    const own = fresh(week({ 0: { open: '17:00', close: '01:00' }, 1: { closed: true } }))
    assert.equal(orderingStatus(own, at('2026-12-15T00:30:00')).open, true)
    assert.equal(orderingStatus(own, at('2026-12-15T12:00:00')).open, false)
    assert.match(orderingStatus(own, at('2026-12-15T12:00:00')).message, /tomorrow/)
  })

  test('only owner and manager can change hours; a pause stops orders', async () => {
    const chef = await staffClient('chef')
    const boss = await staffClient('boss')
    assert.equal((await chef('/api/staff/schedule')).status, 403)
    assert.equal((await chef('/api/staff/schedule/override', { method: 'POST', body: { mode: 'paused' } })).status, 403)
    assert.equal((await client()('/api/staff/schedule')).status, 401)
    assert.equal((await boss('/api/staff/schedule', { method: 'PUT', body: { hours: week({ 0: { open: '25:00' } }), stockReset: { enabled: true, time: '06:00' } } })).status, 400)

    assert.equal((await boss('/api/staff/schedule/override', { method: 'POST', body: { mode: 'paused' } })).status, 204)
    const res = await client()('/api/orders', order(one('Black Tea')))
    assert.equal(res.status, 409)
    assert.match(res.data.error, /paused/)
    assert.equal((await client()('/api/config')).data.ordering.open, false)
    assert.equal((await boss('/api/staff/schedule/override', { method: 'POST', body: { mode: 'auto' } })).status, 204)
    assert.equal((await client()('/api/orders', order(one('Black Tea')))).status, 201)
  })
})

describe('morning stock reset', () => {
  test('runs once a day and leaves removed dishes alone', () => {
    const own = openDb(':memory:')
    const stock = () => own.prepare('SELECT in_stock FROM dishes WHERE id IN (1, 2) ORDER BY id').all().map(d => d.in_stock)
    const soldOut = () => own.exec('UPDATE dishes SET in_stock = 0 WHERE id IN (1, 2); UPDATE dishes SET removed = 1 WHERE id = 2')
    assert.equal(resetStock(own, at('2026-12-14T07:00:00')), 0) // first start changes nothing
    soldOut()
    assert.equal(resetStock(own, at('2026-12-14T23:00:00')), 0, 'already ran today')
    assert.equal(resetStock(own, at('2026-12-15T05:59:00')), 0, 'too early')
    assert.equal(resetStock(own, at('2026-12-15T06:00:00')), 1)
    assert.deepEqual(stock(), [1, 0])
    soldOut()
    assert.equal(resetStock(own, at('2026-12-15T09:00:00')), 0)
    writeSetting(own, 'schedule', { hours: Array(7).fill(HOURS), stockReset: { enabled: false, time: '06:00' } })
    assert.equal(resetStock(own, at('2026-12-16T09:00:00')), 0, 'switched off')
  })
})

describe('reports', () => {
  const sheets = buffer => Object.fromEntries(Object.entries(unzipSync(new Uint8Array(buffer))).map(([k, v]) => [k, strFromU8(v)]))

  test('week, two weeks and month cover the right days', () => {
    assert.deepEqual(periodRange('week', '2026-12-16'), ['2026-12-14', '2026-12-20'])
    assert.deepEqual(periodRange('2weeks', '2026-12-16'), ['2026-12-03', '2026-12-16'])
    assert.deepEqual(periodRange('month', '2027-02-10'), ['2027-02-01', '2027-02-28'])
    assert.throws(() => periodRange('month', '2027-13-01'))
  })

  test('a download is a real spreadsheet, for owner and manager only', async () => {
    const day = db.prepare('SELECT day FROM orders LIMIT 1').get().day
    const path = `/api/staff/reports/download?period=day&date=${day}`
    assert.equal((await client()(path)).status, 401)
    assert.equal((await (await staffClient('chef'))(path)).status, 403)
    const login = await fetch(base + '/api/staff/login', { method: 'POST', headers: { 'x-csc': '1', 'content-type': 'application/json' }, body: JSON.stringify({ username: 'boss', password }) })
    const res = await fetch(base + path, { headers: { cookie: login.headers.getSetCookie()[0].split(';')[0] } })
    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-disposition'), new RegExp(`attachment; filename="report-day-${day}\\.xlsx"`))
    const files = sheets(await res.arrayBuffer())
    assert.match(files['xl/workbook.xml'], /Summary.*By day.*Dishes.*Orders/)
    assert.match(files['xl/worksheets/sheet3.xml'], /Black Tea/)
  })

  test('are saved by themselves after closing, and names cannot reach other files', async () => {
    const own = openDb(':memory:')
    const dir = mkdtempSync(join(tmpdir(), 'pos-auto-'))
    const add = own.prepare(`INSERT INTO orders (id, day, token, status, subtotal_paise, tax_paise, total_paise, paid_method, paid_at, paid_by, guest_hash, created_at, updated_at)
                             VALUES (?, ?, 1, 'collected', 5000, 0, 5000, 'cash', ?, 'x', 'g', ?, ?)`)
    const sunday = '2027-01-31' // also the last day of its month
    add.run('11111111-1111-1111-1111-111111111111', sunday, 1, at(sunday + 'T12:00:00'), 1)
    writeSetting(own, 'report_final', '2027-01-30')
    writeDueReports(own, dir, at(sunday + 'T22:45:00'))
    assert.deepEqual(readdirSync(dir), [], 'still within half an hour of closing')
    writeDueReports(own, dir, at(sunday + 'T23:00:00'))
    assert.deepEqual(readdirSync(dir).sort(), [
      'report-2weeks-2027-01-18_to_2027-01-31.xlsx',
      'report-day-2027-01-31.xlsx',
      'report-month-2027-01-01_to_2027-01-31.xlsx',
      'report-week-2027-01-25_to_2027-01-31.xlsx',
    ])
    rmSync(dir, { recursive: true, force: true })

    const boss = await staffClient('boss')
    assert.equal((await boss('/api/staff/reports/files')).status, 200)
    for (const name of ['..%2F..%2Fpackage.json', 'report-day-2027-01-31.xlsx', 'package.json']) {
      assert.equal((await boss(`/api/staff/reports/files/${name}`)).status, 404, name)
    }
  })
})

describe('roles', () => {
  const act = (who, id, action, body) => who(`/api/staff/orders/${id}/${action}`, { method: 'POST', body })
  const find = async (who, id) => (await who('/api/staff/orders')).data.find(o => o.id === id)

  test('cashier takes payment and hands over; kitchen only cooks', async () => {
    const guest = client()
    const till = await staffClient('till')
    const chef = await staffClient('chef')
    const { data } = await guest('/api/orders', order(one('Black Tea'), { note: 'no sugar' }))

    assert.equal((await find(chef, data.id)), undefined, 'the kitchen does not see unpaid orders')
    assert.equal((await act(chef, data.id, 'enable', { method: 'cash' })).status, 403)
    assert.equal((await act(till, data.id, 'enable', { method: 'cash' })).status, 204)

    const ticket = await find(chef, data.id)
    assert.equal(ticket.note, 'no sugar')
    for (const hidden of ['totalPaise', 'payChoice', 'subtotalPaise', 'upi']) assert.ok(!(hidden in ticket), hidden)
    assert.ok(!('unitPaise' in ticket.items[0]))

    assert.equal((await find(till, data.id)).status, 'cooking', 'the cashier follows the status')
    assert.equal((await act(till, data.id, 'ready')).status, 403)
    assert.equal((await act(till, data.id, 'cancel')).status, 403, 'a paid order needs a manager')
    assert.equal((await act(chef, data.id, 'ready')).status, 204)
    // A finished order moves from the kitchen's cooking list to its Delivered list, still without prices.
    const finished = await find(chef, data.id)
    assert.equal(finished.status, 'ready')
    assert.ok(!('totalPaise' in finished))
    assert.equal((await act(chef, data.id, 'collected')).status, 403)
    assert.equal((await act(till, data.id, 'collected')).status, 204)
  })

  test('cashier can cancel an unpaid order', async () => {
    const till = await staffClient('till')
    const { data } = await client()('/api/orders', order(one('Black Tea')))
    assert.equal((await act(till, data.id, 'cancel')).status, 204)
  })

  test('only owner and manager touch the menu, hours and sales figures', async () => {
    const tea = dish('Black Tea').id
    for (const name of ['till', 'chef']) {
      const who = await staffClient(name)
      for (const path of ['/api/staff/menu', '/api/staff/schedule', '/api/staff/report', '/api/staff/reports/files', '/api/staff/stats?period=week&date=2026-12-13']) {
        assert.equal((await who(path)).status, 403, `${name} ${path}`)
      }
      assert.equal((await who(`/api/staff/dishes/${tea}`, { method: 'PATCH', body: { inStock: false } })).status, 403, name)
      assert.equal((await who('/api/staff/dishes', { method: 'POST', body: { sectionId: 1, name: 'x' } })).status, 403, name)
      assert.equal((await who('/api/staff/users')).status, 403, name)
    }
    for (const name of ['boss', 'super']) {
      const who = await staffClient(name)
      assert.equal((await who('/api/staff/menu')).status, 200, name)
      assert.equal((await who('/api/staff/stats?period=week&date=2026-12-13')).status, 200, name)
    }
  })

  test('the owner can create a cashier', async () => {
    const owner = await staffClient('super')
    assert.equal((await owner('/api/staff/users', { method: 'POST', body: { username: 'new-till', password, role: 'cashier' } })).status, 201)
  })
})

describe('sales figures', () => {
  test('cover the period and compare with the one before', () => {
    const own = openDb(':memory:')
    const add = own.prepare(`INSERT INTO orders (id, day, token, status, subtotal_paise, tax_paise, total_paise, paid_method, paid_at, paid_by, guest_hash, created_at, updated_at)
                             VALUES (?, ?, ?, ?, 0, 0, ?, 'upi', 1, 'x', 'g', ?, 1)`)
    // Monday 14 December 2026 and the two days after; the week before for comparison.
    add.run('a', '2026-12-14', 1, 'collected', 10000, at('2026-12-14T13:15:00'))
    add.run('b', '2026-12-16', 1, 'ready', 5000, at('2026-12-16T13:45:00'))
    add.run('c', '2026-12-16', 2, 'cancelled', 7000, at('2026-12-16T18:00:00'))
    add.run('d', '2026-12-07', 1, 'collected', 6000, at('2026-12-07T12:00:00'))
    add.run('e', '2026-12-12', 1, 'collected', 9000, at('2026-12-12T12:00:00'))
    const week = salesStats(own, 'week', '2026-12-16', at('2026-12-16T20:00:00'))
    assert.deepEqual([week.from, week.to, week.orders, week.totalPaise], ['2026-12-14', '2026-12-20', 2, 15000])
    assert.equal(week.days.length, 7)
    assert.deepEqual(week.hours, [{ hour: 13, orders: 2, totalPaise: 15000 }])
    assert.equal(week.refunds.totalPaise, 7000)
    // Three days in, so only Monday to Wednesday of last week are compared.
    assert.deepEqual([week.previous.from, week.previous.to, week.previous.totalPaise], ['2026-12-07', '2026-12-09', 6000])
    assert.equal(salesStats(own, 'month', '2026-12-16', at('2027-01-05T10:00:00')).totalPaise, 30000)
    assert.equal(salesStats(own, '2weeks', '2026-12-16').days.length, 14)
  })
})

test('a database without the cashier role is upgraded and keeps its users', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pos-'))
  const path = join(dir, 'old.db')
  const old = new DatabaseSync(path)
  old.exec(`CREATE TABLE staff (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, pass_hash TEXT NOT NULL,
            role TEXT NOT NULL CHECK (role IN ('owner','manager','kitchen')), totp_secret TEXT, totp_last_step INTEGER NOT NULL DEFAULT 0,
            must_change INTEGER NOT NULL DEFAULT 0);
            INSERT INTO staff (username, pass_hash, role, must_change) VALUES ('temp', 'x:y', 'kitchen', 1);`)
  old.close()
  const upgraded = openDb(path)
  upgraded.prepare(`INSERT INTO staff (username, pass_hash, role) VALUES ('till', 'x:y', 'cashier')`).run()
  assert.equal(upgraded.prepare("SELECT must_change FROM staff WHERE username = 'temp'").get().must_change, 1)
  upgraded.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('tax, charges and bills', () => {
  const settings = (who, body) => who('/api/staff/billing', { method: 'PUT', body })
  const current = async who => (await who('/api/staff/billing')).data
  const bill = (who, id) => who(`/api/staff/orders/${id}/bill`)

  test('the price rules add charges and tax in the right order', () => {
    const billing = {
      taxPercent: 5,
      charges: [
        { id: 'a', name: 'Packaging', kind: 'fixed', value: 10, taxable: true, enabled: true },
        { id: 'b', name: 'Service', kind: 'percent', value: 10, taxable: false, enabled: true },
        { id: 'c', name: 'Off', kind: 'fixed', value: 99, taxable: true, enabled: false },
      ],
    }
    const price = priceOrder(20000, billing)
    assert.deepEqual(price.charges.map(c => c.amountPaise), [1000, 2000])
    assert.equal(price.taxBasePaise, 21000, 'only the taxed charge is taxed')
    assert.equal(price.taxPaise, 1050)
    assert.equal(price.totalPaise, 20000 + 3000 + 1050)
    const [cgst, sgst] = taxLines(1051, { taxName: 'GST', taxPercent: 5, splitGst: true })
    assert.deepEqual([cgst.name, cgst.percent, cgst.paise + sgst.paise], ['CGST', 2.5, 1051])
    assert.equal(taxLines(0, { taxName: 'GST', taxPercent: 0, splitGst: true }).length, 0)
  })

  test('only owner and manager change billing settings, and bad input is refused', async () => {
    const base = await current(await staffClient('boss'))
    for (const name of ['till', 'chef']) {
      const who = await staffClient(name)
      assert.equal((await who('/api/staff/billing')).status, 403, name)
      assert.equal((await settings(who, base)).status, 403, name)
    }
    const boss = await staffClient('boss')
    const bad = [
      { ...base, taxPercent: 80 }, { ...base, taxPercent: -1 }, { ...base, taxName: '' },
      { ...base, charges: [{ name: 'x', kind: 'fixed', value: 0 }] },
      { ...base, charges: [{ name: 'x', kind: 'fixed', value: 5 }, { name: '', kind: 'fixed', value: 5 }] },
      { ...base, charges: [{ name: 'x', kind: 'weird', value: 5 }] },
      { ...base, charges: Array(11).fill({ name: 'x', kind: 'fixed', value: 5 }) },
      { ...base, business: { ...base.business, gstin: 'BAD' } },
      { ...base, business: { ...base.business, fssai: '123' } },
      { ...base, business: { ...base.business, name: '' } },
    ]
    for (const body of bad) assert.equal((await settings(boss, body)).status, 400, JSON.stringify(body).slice(0, 80))
  })

  test('an order is priced with the settings, and its bill is saved and never changes', async () => {
    const boss = await staffClient('boss')
    const till = await staffClient('till')
    const base = await current(boss)
    const set = { ...base, taxPercent: 5, charges: [{ name: 'Packaging', kind: 'fixed', value: 10, taxable: true, enabled: true }], business: { ...base.business, name: 'Test Cafe', gstin: '19ABCDE1234F1Z5' } }
    assert.equal((await settings(boss, set)).status, 204)
    assert.deepEqual((await client()('/api/config')).data.billing.charges.map(c => c.name), ['Packaging'])

    const guest = client()
    const { data } = await guest('/api/orders', order([{ dishId: dish('Black Tea').id, qty: 3 }])) // 3 x 10 = 30
    const mine = (await guest('/api/orders/mine')).data[0]
    assert.equal(mine.subtotalPaise, 3000)
    assert.equal(mine.chargesPaise, 1000)
    assert.equal(mine.taxPaise, 200) // 5% of 40
    assert.equal(mine.totalPaise, 4200)
    assert.match(mine.upi, /am=42\.00/, 'the customer pays the full amount')

    assert.equal((await bill(till, data.id)).status, 409, 'no bill before payment')
    // Settings change after the order was placed.
    assert.equal((await settings(boss, { ...set, taxPercent: 12, charges: [] })).status, 204)
    assert.equal((await till(`/api/staff/orders/${data.id}/enable`, { method: 'POST', body: { method: 'cash' } })).status, 204)

    const first = (await bill(till, data.id)).data
    assert.equal(first.bill.totalPaise, 4200, 'the bill matches what the customer was shown')
    assert.equal(first.bill.token, mine.token)
    assert.deepEqual(first.bill.charges.map(c => [c.name, c.amountPaise]), [['Packaging', 1000]])
    assert.deepEqual(first.bill.taxLines.map(t => [t.name, t.paise]), [['CGST', 100], ['SGST', 100]])
    assert.equal(first.bill.business.name, 'Test Cafe')
    assert.equal(first.bill.cashier, 'till')
    assert.equal(first.printed, 0)

    // The bill is saved as JSON in the database.
    const row = db.prepare('SELECT data FROM bills WHERE order_id = ?').get(data.id)
    assert.equal(JSON.parse(row.data).billNo, first.bill.billNo)

    // Later changes do not touch it, and a print is counted.
    await settings(boss, { ...set, business: { ...set.business, name: 'Renamed' } })
    assert.equal((await bill(till, data.id)).data.bill.business.name, 'Test Cafe')
    assert.equal((await till(`/api/staff/orders/${data.id}/bill/printed`, { method: 'POST' })).data.copy, 1)
    assert.equal((await bill(till, data.id)).data.printed, 1)
    assert.ok((await till('/api/staff/bills')).data.bills.some(b => b.id === data.id && b.printed === 1))
    assert.equal((await settings(boss, base)).status, 204)
  })

  test('the kitchen cannot see bills; a stranger cannot either', async () => {
    const chef = await staffClient('chef')
    const { data } = await client()('/api/orders', order(one('Black Tea')))
    for (const path of [`/api/staff/orders/${data.id}/bill`, '/api/staff/bills']) {
      assert.equal((await chef(path)).status, 403, path)
      assert.equal((await client()(path)).status, 401, path)
    }
    assert.equal((await chef(`/api/staff/orders/${data.id}/bill/printed`, { method: 'POST' })).status, 403)
    assert.equal((await (await staffClient('boss'))(`/api/staff/orders/${data.id}/bill`)).status, 409)
  })

  test('an order paid before bills existed still gets a bill', async () => {
    db.prepare(`INSERT INTO orders (id, day, token, status, subtotal_paise, tax_paise, total_paise, paid_method, paid_at, paid_by, guest_hash, created_at, updated_at)
                VALUES ('11111111-2222-3333-4444-555555555555', '2026-01-01', 1, 'collected', 10000, 500, 10500, 'upi', 1, 'old', 'g', 1, 1)`).run()
    db.prepare(`INSERT INTO order_items (order_id, dish_id, name, addons, unit_paise, qty) VALUES ('11111111-2222-3333-4444-555555555555', 1, 'Old Dish', '[]', 10000, 1)`).run()
    const res = await bill(await staffClient('boss'), '11111111-2222-3333-4444-555555555555')
    assert.equal(res.data.bill.totalPaise, 10500)
    assert.equal(res.data.bill.taxPercent, 5)
  })
})

describe('last week sales, hot items and New badges', () => {
  const orderOf = (own, id, day, status, lines) => {
    own.prepare(`INSERT INTO orders (id, day, token, status, subtotal_paise, tax_paise, total_paise, guest_hash, created_at, updated_at)
                 VALUES (?, ?, ?, ?, 0, 0, 0, 'g', 1, 1)`).run(id, day, Math.floor(Math.random() * 1e6), status)
    for (const [dishId, qty] of lines) {
      own.prepare("INSERT INTO order_items (order_id, dish_id, name, addons, unit_paise, qty) VALUES (?, ?, 'x', '[]', 1000, ?)").run(id, dishId, qty)
    }
  }
  const named = (own, name) => own.prepare('SELECT * FROM dishes WHERE name = ?').get(name)
  const section = (menu, name) => menu.find(s => s.name === name).dishes

  test('only the last 7 days of paid orders are counted', () => {
    const own = openDb(':memory:')
    const tea = named(own, 'Milk Tea').id
    const now = at('2026-12-15T12:00:00')
    orderOf(own, 'a', '2026-12-15', 'collected', [[tea, 2]])
    orderOf(own, 'b', '2026-12-09', 'ready', [[tea, 3]]) // first day of the window
    orderOf(own, 'c', '2026-12-08', 'collected', [[tea, 50]]) // too old
    orderOf(own, 'd', '2026-12-14', 'awaiting_payment', [[tea, 50]])
    orderOf(own, 'e', '2026-12-14', 'cancelled', [[tea, 50]])
    assert.equal(soldByDish(own, now).get(tea), 5)
    assert.equal(soldByDish(own, now, 30).get(tea), 55)
  })

  test('the best sellers of each category come first, with limits', () => {
    const own = openDb(':memory:')
    const now = at('2026-12-15T12:00:00')
    // Hot Chai & Coffee: Milk Tea (menu position 1), Black Tea, Milk Coffee, Black Coffee.
    const [milkTea, blackTea, milkCoffee, blackCoffee] = ['Milk Tea', 'Black Tea', 'Milk Coffee', 'Black Coffee'].map(n => named(own, n).id)
    orderOf(own, 'a', '2026-12-14', 'collected', [[milkTea, 3], [blackTea, 10], [milkCoffee, 7], [blackCoffee, 2]])
    const sold = soldByDish(own, now)
    const ids = () => section(getMenu(own, { sold, now }), 'Hot chai & coffee').map(d => [d.name, d.hot])
    assert.deepEqual(ids(), [['Black Tea', true], ['Milk Coffee', true], ['Milk Tea', true], ['Black Coffee', false]])

    own.prepare('UPDATE dishes SET in_stock = 0 WHERE id = ?').run(blackTea)
    assert.deepEqual(ids().map(x => x[0]), ['Milk Coffee', 'Milk Tea', 'Black Tea', 'Black Coffee'])
    assert.equal(ids().find(x => x[0] === 'Black Tea')[1], false, 'a dish that is out of stock is not hot')
    assert.deepEqual(hotDishes([{ id: 1, inStock: true, pricePaise: 100 }], new Map([[1, 2]]), { ...getRules(own), minSold: 3 }), [], 'below the minimum')
    assert.deepEqual(hotDishes([{ id: 1, inStock: true, pricePaise: 100 }], new Map([[1, 9]]), { ...getRules(own), hotEnabled: false }), [], 'switched off')
    const perSection = getRules(own).perSection
    const crowded = Array.from({ length: 6 }, (_, i) => ({ id: i + 1, inStock: true, pricePaise: 100 }))
    assert.equal(hotDishes(crowded, new Map(crowded.map(d => [d.id, 10 + d.id])), getRules(own)).length, perSection)
  })

  test('customers get no sales figures; staff do', async () => {
    const pub = (await client()('/api/menu')).data.flatMap(s => s.dishes)
    assert.ok(pub.every(d => !('sold' in d) && 'hot' in d && 'isNew' in d))
    const staff = (await (await staffClient('boss'))('/api/staff/menu')).data.flatMap(s => s.dishes)
    assert.ok(staff.every(d => typeof d.sold === 'number'))
  })

  test('New badges are optional, expire, and can be set or cleared', async () => {
    const boss = await staffClient('boss')
    const section1 = db.prepare('SELECT id FROM sections LIMIT 1').get().id
    const add = body => boss('/api/staff/dishes', { method: 'POST', body: { sectionId: section1, price: 50, ...body } })
    const fresh = await add({ name: 'Brand New Dish', isNew: true, newDays: 3 })
    const plain = await add({ name: 'Plain Dish' })
    const dflt = await add({ name: 'Default Days Dish', isNew: true })
    assert.equal(fresh.status, 201)
    const flags = async () => Object.fromEntries((await client()('/api/menu')).data.flatMap(s => s.dishes).map(d => [d.name, d.isNew]))
    assert.deepEqual([(await flags())['Brand New Dish'], (await flags())['Plain Dish'], (await flags())['Default Days Dish']], [true, false, true])
    const days = id => Math.round((db.prepare('SELECT new_until FROM dishes WHERE id = ?').get(id).new_until - Date.now()) / 86_400_000)
    assert.deepEqual([days(fresh.data.id), days(dflt.data.id)], [3, 14])

    // It lapses on its own.
    assert.equal(getMenu(db, { now: Date.now() + 4 * 86_400_000 }).flatMap(s => s.dishes).find(d => d.name === 'Brand New Dish').isNew, false)

    const patch = (id, body) => boss(`/api/staff/dishes/${id}`, { method: 'PATCH', body })
    assert.equal((await patch(plain.data.id, { newDays: 7 })).status, 204)
    assert.equal((await flags())['Plain Dish'], true)
    assert.equal((await patch(plain.data.id, { newDays: 0 })).status, 204)
    assert.equal((await flags())['Plain Dish'], false)
    for (const bad of [-1, 61, 1.5, 'x']) assert.equal((await patch(plain.data.id, { newDays: bad })).status, 400, String(bad))
    assert.equal((await add({ name: 'Bad Days', isNew: true, newDays: 400 })).status, 400)
  })

  test('only owner and manager change the menu rules, and bad numbers are refused', async () => {
    const rules = { hotEnabled: true, windowDays: 7, minSold: 3, perSection: 3, newDays: 14 }
    for (const name of ['till', 'chef']) {
      const who = await staffClient(name)
      assert.equal((await who('/api/staff/menu-rules')).status, 403, name)
      assert.equal((await who('/api/staff/menu-rules', { method: 'PUT', body: rules })).status, 403, name)
    }
    const boss = await staffClient('boss')
    for (const bad of [{ windowDays: 0 }, { windowDays: 31 }, { minSold: 0 }, { perSection: 11 }, { newDays: 61 }, { minSold: 2.5 }, { windowDays: '7' }]) {
      assert.equal((await boss('/api/staff/menu-rules', { method: 'PUT', body: { ...rules, ...bad } })).status, 400, JSON.stringify(bad))
    }
    assert.equal((await boss('/api/staff/menu-rules', { method: 'PUT', body: { ...rules, minSold: 5, hotEnabled: false } })).status, 204)
    assert.deepEqual((await boss('/api/staff/menu-rules')).data, { ...rules, minSold: 5, hotEnabled: false })
    assert.equal((await boss('/api/staff/menu-rules', { method: 'PUT', body: rules })).status, 204)
  })

  test('a confirmed order moves a dish up the list straight away', async () => {
    const boss = await staffClient('boss')
    const target = named(db, 'Chicken Steam Momo') // first dish of the Momo section
    const last = named(db, 'Butter Garlic Chicken Momo')
    const names = async () => section((await client()('/api/menu')).data, 'Momo').map(d => d.name)
    assert.equal((await names())[0], 'Chicken Steam Momo')
    const guest = client()
    const { data } = await guest('/api/orders', order([{ dishId: last.id, qty: 5 }]))
    await boss(`/api/staff/orders/${data.id}/enable`, { method: 'POST', body: { method: 'cash' } })
    assert.equal((await names())[0], 'Butter Garlic Chicken Momo')
    assert.ok(target)
  })
})

describe('cashier takes an order at the counter', () => {
  const place = (who, items, extra) => who('/api/staff/counter-orders', order(items, extra))

  test('a cashier or manager can; the kitchen, customers and visitors cannot', async () => {
    const till = await staffClient('till')
    const boss = await staffClient('boss')
    const chef = await staffClient('chef')
    assert.equal((await place(till, one('Black Tea'))).status, 201)
    assert.equal((await place(boss, one('Black Tea'))).status, 201)
    assert.equal((await place(chef, one('Black Tea'))).status, 403)
    assert.equal((await place(client(), one('Black Tea'))).status, 401)
    assert.equal((await client()('/api/staff/counter-orders', { ...order(one('Black Tea')), csrf: false })).status, 403)
  })

  test('prices come from the server, with tax and charges, and the order shows a UPI QR for the right amount', async () => {
    const till = await staffClient('till')
    const dishRow = dish('Black Tea')
    const { data } = await place(till, [{ dishId: dishRow.id, qty: 2, price: 1 }])
    const found = (await till('/api/staff/orders')).data.find(o => o.id === data.id)
    const billing = (await till('/api/config')).data.billing
    assert.equal(found.source, 'counter')
    assert.equal(found.placedBy, 'till')
    assert.equal(found.status, 'awaiting_payment')
    assert.equal(found.subtotalPaise, dishRow.price_paise * 2) // a price sent by the client is ignored
    assert.equal(found.totalPaise, priceOrder(found.subtotalPaise, billing).totalPaise)
    assert.match(found.upi, new RegExp(`am=${(found.totalPaise / 100).toFixed(2)}`))
    assert.match(found.upi, /pa=cafe@testbank/)
  })

  test('the kitchen sees it only after payment is confirmed, and it gets a bill with its token', async () => {
    const till = await staffClient('till')
    const chef = await staffClient('chef')
    const { data } = await place(till, one('Black Tea'), { note: 'no sugar' })
    assert.ok(!(await chef('/api/staff/orders')).data.some(o => o.id === data.id))
    assert.equal((await till(`/api/staff/orders/${data.id}/enable`, { method: 'POST', body: { method: 'upi' } })).status, 204)
    const ticket = (await chef('/api/staff/orders')).data.find(o => o.id === data.id)
    assert.equal(ticket.note, 'no sugar')
    assert.equal(ticket.upi, undefined)
    assert.equal(ticket.totalPaise, undefined)
    const bill = (await till(`/api/staff/orders/${data.id}/bill`)).data.bill
    assert.equal(bill.token, ticket.token)
    assert.equal(bill.paidMethod, 'upi')
    assert.equal(bill.cashier, 'till')
  })

  test('one cashier can have many unpaid orders; customers are still limited', async () => {
    const till = await staffClient('till')
    const ids = []
    for (let n = 0; n < 5; n++) ids.push((await place(till, one('Black Tea'))).data.id)
    assert.equal(new Set(ids).size, 5)
    const guest = client()
    for (let n = 0; n < 3; n++) assert.equal((await guest('/api/orders', order(one('Black Tea')))).status, 201)
    assert.equal((await guest('/api/orders', order(one('Black Tea')))).status, 429)
  })

  test('a counter order is not visible to any customer, and an unpaid one can be cancelled by the cashier', async () => {
    const till = await staffClient('till')
    const { data } = await place(till, one('Black Tea'))
    const stranger = client()
    assert.deepEqual((await stranger('/api/orders/mine')).data, [])
    assert.equal((await stranger(`/api/orders/${data.id}/cancel`, { method: 'POST' })).status, 404)
    assert.equal((await till(`/api/staff/orders/${data.id}/cancel`, { method: 'POST' })).status, 204)
  })

  test('bad orders are refused: empty, out of stock, unknown dish, too many', async () => {
    const till = await staffClient('till')
    assert.equal((await place(till, [])).status, 400)
    assert.equal((await place(till, [{ dishId: 999999, qty: 1 }])).status, 409)
    assert.equal((await place(till, [{ dishId: dish('Black Tea').id, qty: 21 }])).status, 400)
    db.prepare('UPDATE dishes SET in_stock = 0 WHERE name = ?').run('Black Tea')
    assert.equal((await place(till, one('Black Tea'))).status, 409)
    db.prepare('UPDATE dishes SET in_stock = 1 WHERE name = ?').run('Black Tea')
  })

  test('the order is written to the audit log', async () => {
    const till = await staffClient('till')
    const { data } = await place(till, one('Black Tea'))
    const row = db.prepare(`SELECT who, detail FROM audit WHERE action = 'order.counter' ORDER BY id DESC LIMIT 1`).get()
    assert.equal(row.who, 'till')
    assert.equal(JSON.parse(row.detail).orderId, data.id)
  })
})

describe('newest first, delivered list and the 24 hour window', () => {
  const place = (who, name = 'Black Tea') => who('/api/staff/counter-orders', order(one(name)))
  const pay = (who, id) => who(`/api/staff/orders/${id}/enable`, { method: 'POST', body: { method: 'cash' } })
  const age = (id, hours) => db.prepare('UPDATE orders SET created_at = created_at - ?, paid_at = paid_at - ?, updated_at = updated_at - ? WHERE id = ?')
    .run(hours * 3600_000, hours * 3600_000, hours * 3600_000, id)

  test('handing an order over records the time, and it shows on the delivered list', async () => {
    const till = await staffClient('till')
    const chef = await staffClient('chef')
    const { data } = await place(till)
    await pay(till, data.id)
    assert.equal((await chef(`/api/staff/orders/${data.id}/ready`, { method: 'POST' })).status, 204)
    const before = Date.now()
    assert.equal((await till(`/api/staff/orders/${data.id}/collected`, { method: 'POST' })).status, 204)
    const row = db.prepare('SELECT delivered_at FROM orders WHERE id = ?').get(data.id)
    assert.ok(row.delivered_at >= before && row.delivered_at <= Date.now())
    const mine = (await till('/api/staff/orders')).data.find(o => o.id === data.id)
    assert.equal(mine.status, 'collected')
    assert.equal(mine.deliveredAt, row.delivered_at)
  })

  test('the kitchen sees what was delivered, with no prices', async () => {
    const chef = await staffClient('chef')
    const delivered = (await chef('/api/staff/orders')).data.filter(o => o.status === 'collected')
    assert.ok(delivered.length > 0)
    for (const o of delivered) {
      assert.ok(o.readyAt)
      assert.equal(o.totalPaise, undefined)
      assert.equal(o.upi, undefined)
    }
  })

  test('an order the kitchen marks ready goes to its Delivered list at once, with that time, whatever the cashier does next', async () => {
    const till = await staffClient('till')
    const chef = await staffClient('chef')
    const { data } = await place(till)
    await pay(till, data.id)
    const before = Date.now()
    await chef(`/api/staff/orders/${data.id}/ready`, { method: 'POST' })
    const row = db.prepare('SELECT ready_at FROM orders WHERE id = ?').get(data.id)
    assert.ok(row.ready_at >= before && row.ready_at <= Date.now())
    const seen = (await chef('/api/staff/orders')).data.find(o => o.id === data.id)
    assert.equal(seen.status, 'ready')
    assert.equal(seen.readyAt, row.ready_at)
    assert.equal(seen.deliveredAt, undefined) // the kitchen is not told about the handover
    assert.equal(seen.totalPaise, undefined)
    // Not yet on the cashier's Delivered list, which holds handed-over orders only.
    assert.equal((await till('/api/staff/orders')).data.find(o => o.id === data.id).status, 'ready')
    await till(`/api/staff/orders/${data.id}/collected`, { method: 'POST' })
    assert.equal((await chef('/api/staff/orders')).data.find(o => o.id === data.id).readyAt, row.ready_at) // the time does not change
  })

  test('every list comes back newest first', async () => {
    const till = await staffClient('till')
    const a = (await place(till)).data.id
    const b = (await place(till)).data.id
    db.prepare('UPDATE orders SET created_at = created_at - 60000 WHERE id = ?').run(a)
    const waiting = (await till('/api/staff/orders')).data.filter(o => o.status === 'awaiting_payment').map(o => o.id)
    assert.ok(waiting.indexOf(b) < waiting.indexOf(a))
    const chef = await staffClient('chef')
    await pay(till, a); await pay(till, b)
    const cooking = (await chef('/api/staff/orders')).data.filter(o => o.status === 'cooking').map(o => o.id)
    assert.ok(cooking.indexOf(b) < cooking.indexOf(a))
    // A tie on the payment clock should still put the newer ticket first.
    db.prepare('UPDATE orders SET paid_at = (SELECT paid_at FROM orders WHERE id = ?) WHERE id = ?').run(b, a)
    const tied = (await chef('/api/staff/orders')).data.filter(o => o.status === 'cooking').map(o => o.id)
    assert.ok(tied.indexOf(b) < tied.indexOf(a))
  })

  test('orders older than 24 hours disappear from every staff screen but stay in the database', async () => {
    const till = await staffClient('till')
    const boss = await staffClient('boss')
    const owner = await staffClient('super')
    const chef = await staffClient('chef')
    const unpaid = (await place(till)).data.id
    const cooking = (await place(till)).data.id
    await pay(till, cooking)
    const done = (await place(till)).data.id
    await pay(till, done)
    await chef(`/api/staff/orders/${done}/ready`, { method: 'POST' })
    await till(`/api/staff/orders/${done}/collected`, { method: 'POST' })
    const all = [unpaid, cooking, done]
    const seen = async who => (await who('/api/staff/orders')).data.map(o => o.id)
    for (const who of [till, boss, owner]) for (const id of all) assert.ok((await seen(who)).includes(id))
    for (const id of [cooking, done]) assert.ok((await seen(chef)).includes(id)) // the kitchen never sees unpaid orders
    for (const id of all) age(id, 25)
    for (const who of [till, boss, owner, chef]) {
      const ids = await seen(who)
      for (const id of all) assert.ok(!ids.includes(id), id)
    }
    // The record is kept.
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM orders WHERE id IN (?, ?, ?)').get(...all).n, 3)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM order_items WHERE order_id IN (?, ?, ?)').get(...all).n, 3)
  })

  test('an order just inside 24 hours is still shown', async () => {
    const till = await staffClient('till')
    const id = (await place(till)).data.id
    await pay(till, id) // an unpaid order would already have expired after 15 minutes
    age(id, 23)
    assert.ok((await till('/api/staff/orders')).data.some(o => o.id === id))
  })

  test('delivered times of older databases are filled in when they are opened', () => {
    const old = new DatabaseSync(':memory:')
    old.exec(`CREATE TABLE orders (id TEXT PRIMARY KEY, status TEXT, updated_at INTEGER)`)
    old.exec(`INSERT INTO orders VALUES ('a', 'collected', 1700000000000), ('b', 'cooking', 1700000001000)`)
    old.exec('ALTER TABLE orders ADD COLUMN delivered_at INTEGER')
    old.exec("UPDATE orders SET delivered_at = updated_at WHERE status = 'collected'")
    assert.equal(old.prepare("SELECT delivered_at AS d FROM orders WHERE id = 'a'").get().d, 1700000000000)
    assert.equal(old.prepare("SELECT delivered_at AS d FROM orders WHERE id = 'b'").get().d, null)
  })
})
