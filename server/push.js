// "Your order is ready" alerts that arrive even when the order page is closed (Web Push).
// The browser gives us a private address at its maker's push service. We keep it only
// until the order is finished.
import { generateVAPIDKeys, sendNotification } from 'web-push'
import { tx } from './db.js'
import { fail } from './errors.js'

const MAX_PER_ORDER = 3 // e.g. a phone and a laptop

// The server sends a request to the address the browser gives us, so only the real push
// services are accepted. Anything else could be used to make this server call other machines.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/, // Chrome, Android, most Chromium browsers
  /(^|\.)push\.services\.mozilla\.com$/, // Firefox
  /(^|\.)push\.apple\.com$/, // Safari, iPhone
  /(^|\.)notify\.windows\.com$/, // Edge on Windows
]

export function checkSubscription(subscription) {
  const { endpoint, keys } = subscription || {}
  const url = typeof endpoint === 'string' && endpoint.length <= 1000 && URL.canParse(endpoint) && new URL(endpoint)
  if (!url || url.protocol !== 'https:' || url.port || url.username || !PUSH_HOSTS.some(h => h.test(url.hostname))) {
    fail(400, 'This browser\'s push service is not supported')
  }
  if (!/^[\w-]{87}=?$/.test(keys?.p256dh || '') || !/^[\w-]{22}(==)?$/.test(keys?.auth || '')) {
    fail(400, 'Invalid alert settings')
  }
  return { endpoint, p256dh: keys.p256dh, auth: keys.auth }
}

/** The server's signing keys. Made on first start and kept in the database. */
function loadKeys(db) {
  const read = () => db.prepare(`SELECT value FROM settings WHERE key = 'vapid'`).get()
  if (!read()) {
    db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES ('vapid', ?)`).run(JSON.stringify(generateVAPIDKeys()))
  }
  return JSON.parse(read().value)
}

export function createPush(db, config, send = sendNotification) {
  const keys = loadKeys(db)
  const options = {
    vapidDetails: { subject: config.pushContact, publicKey: keys.publicKey, privateKey: keys.privateKey },
    TTL: 15 * 60, // an old "ready" message is no use
    urgency: 'high',
    timeout: 10_000,
  }
  const remove = db.prepare('DELETE FROM push_subs WHERE order_id = ? AND endpoint = ?')
  const forget = orderId => db.prepare('DELETE FROM push_subs WHERE order_id = ?').run(orderId)

  return {
    publicKey: keys.publicKey,
    forget,

    subscribe(orderId, subscription) {
      const sub = checkSubscription(subscription)
      tx(db, () => {
        remove.run(orderId, sub.endpoint)
        const count = db.prepare('SELECT COUNT(*) AS n FROM push_subs WHERE order_id = ?').get(orderId).n
        if (count >= MAX_PER_ORDER) fail(409, 'Alerts are already on for this order on other devices')
        db.prepare('INSERT INTO push_subs (order_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(orderId, sub.endpoint, sub.p256dh, sub.auth, Date.now())
      })
    },

    /** Sends one alert to each device, then forgets the addresses. Failures are only logged. */
    async notifyReady(orderId) {
      const subs = db.prepare('SELECT * FROM push_subs WHERE order_id = ?').all(orderId)
      if (!subs.length) return
      const { token } = db.prepare('SELECT token FROM orders WHERE id = ?').get(orderId)
      forget(orderId)
      const payload = JSON.stringify({
        title: `Token ${token} is ready`,
        body: 'Please collect your order at the counter.',
        tag: `order-${orderId}`,
      })
      await Promise.all(subs.map(async s => {
        try {
          await send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, options)
        } catch (err) {
          // Only the status is logged: the address itself is private.
          console.warn(`Push alert for token ${token} failed: ${err.statusCode || err.message}`)
        }
      }))
    },

    /** Clears addresses of orders that never became ready. */
    sweep() {
      db.prepare('DELETE FROM push_subs WHERE created_at < ?').run(Date.now() - 24 * 60 * 60 * 1000)
    },
  }
}
