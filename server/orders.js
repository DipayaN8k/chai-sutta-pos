import { randomUUID } from 'node:crypto'
import { audit, tx } from './db.js'
import { fail } from './errors.js'
import { createBill } from './bills.js'
import { getBilling } from './billing.js'
import { priceOrder } from '../shared/pricing.js'
import { COOKING, MANAGERS, PAYMENT } from './roles.js'

export const LIMITS = { lines: 30, qty: 20, note: 200, unpaidPerGuest: 3 }
// Staff screens show only the last 24 hours. Older orders stay in the database as the record.
export const VISIBLE_MS = 24 * 60 * 60 * 1000
const REVIVE_MS = 3 * 60 * 60 * 1000 // an expired order can still be confirmed for this long
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' })
export const today = (now = Date.now()) => dayFormat.format(now)

export function expireStale(db, config, now = Date.now()) {
  return db.prepare(`UPDATE orders SET status = 'expired', updated_at = ?
                     WHERE status = 'awaiting_payment' AND created_at < ?`)
    .run(now, now - config.expiryMinutes * 60_000).changes
}

/**
 * Creates an order. The client sends only dish ids, add-on ids and quantities;
 * every name and price is read from the database here.
 */
export function placeOrder(db, config, guestHash, body, counter = null) {
  const items = body?.items
  if (!Array.isArray(items) || items.length === 0) fail(400, 'Your order is empty')
  if (items.length > LIMITS.lines) fail(400, `An order can have at most ${LIMITS.lines} lines`)
  const note = typeof body.note === 'string' ? body.note.trim() : ''
  if (note.length > LIMITS.note) fail(400, `The note can be at most ${LIMITS.note} characters`)

  return tx(db, () => {
    const unpaid = db.prepare(`SELECT COUNT(*) AS n FROM orders WHERE guest_hash = ? AND status = 'awaiting_payment'`)
      .get(guestHash).n
    // The per-customer limit is there to stop a phone flooding the queue; a cashier serves many people.
    if (!counter && unpaid >= LIMITS.unpaidPerGuest) fail(429, 'Please pay or cancel your waiting orders first')

    const findDish = db.prepare('SELECT * FROM dishes WHERE id = ? AND removed = 0')
    const findAddon = db.prepare('SELECT * FROM addons WHERE id = ? AND section_id = ?')

    const lines = items.map(item => {
      const qty = item?.qty
      if (!Number.isInteger(qty) || qty < 1 || qty > LIMITS.qty) fail(400, `Quantity must be 1 to ${LIMITS.qty}`)
      if (!Number.isInteger(item.dishId)) fail(400, 'Unknown dish')
      const dish = findDish.get(item.dishId)
      if (!dish) fail(409, 'A dish in your order is no longer on the menu')
      if (!dish.in_stock) fail(409, `${dish.name} is out of stock`)
      if (dish.price_paise === null) fail(409, counter ? `${dish.name} has no price set. Ask a manager.` : `Please ask for ${dish.name} at the counter`)

      const addonIds = item.addonIds ?? []
      if (!Array.isArray(addonIds) || addonIds.length > 10 || new Set(addonIds).size !== addonIds.length) {
        fail(400, 'Invalid add-ons')
      }
      const addons = addonIds.map(id => {
        const addon = Number.isInteger(id) ? findAddon.get(id, dish.section_id) : null
        if (!addon) fail(400, `That add-on is not available for ${dish.name}`)
        return addon
      })

      return {
        dishId: dish.id,
        name: dish.name,
        addons: addons.map(a => a.name),
        unit: dish.price_paise + addons.reduce((sum, a) => sum + a.price_paise, 0),
        qty,
      }
    })

    const subtotal = lines.reduce((sum, l) => sum + l.unit * l.qty, 0)
    const billing = getBilling(db)
    const price = priceOrder(subtotal, billing)
    const now = Date.now()
    const day = today(now)
    const token = db.prepare('SELECT COALESCE(MAX(token), 0) + 1 AS n FROM orders WHERE day = ?').get(day).n
    const id = randomUUID()

    // The tax and charges in force now are saved with the order, so changing them later
    // never alters an order that is already waiting for payment.
    const pricing = JSON.stringify({
      taxName: billing.taxName, taxPercent: billing.taxPercent, splitGst: billing.splitGst,
      charges: price.charges.map(({ name, amountPaise, taxable }) => ({ name, amountPaise, taxable })),
    })
    db.prepare(`INSERT INTO orders (id, day, token, status, subtotal_paise, tax_paise, charges_paise, pricing, total_paise, note,
                                    guest_hash, source, placed_by, created_at, updated_at)
                VALUES (?, ?, ?, 'awaiting_payment', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, day, token, subtotal, price.taxPaise, price.chargesPaise, pricing, price.totalPaise, note, guestHash,
        counter ? 'counter' : 'qr', counter?.username ?? null, now, now)
    if (counter) audit(db, counter.username, 'order.counter', { orderId: id, token, day, totalPaise: price.totalPaise })
    const insert = db.prepare('INSERT INTO order_items (order_id, dish_id, name, addons, unit_paise, qty) VALUES (?, ?, ?, ?, ?, ?)')
    for (const l of lines) insert.run(id, l.dishId, l.name, JSON.stringify(l.addons), l.unit, l.qty)
    return id
  })
}

function withItems(db, rows) {
  const items = db.prepare('SELECT name, addons, unit_paise, qty FROM order_items WHERE order_id = ? ORDER BY id')
  const alerts = db.prepare('SELECT 1 FROM push_subs WHERE order_id = ? LIMIT 1')
  return rows.map(o => ({
    id: o.id,
    shortId: o.id.slice(0, 8).toUpperCase(),
    token: o.token,
    status: o.status,
    subtotalPaise: o.subtotal_paise,
    taxPaise: o.tax_paise,
    chargesPaise: o.charges_paise,
    charges: o.pricing ? JSON.parse(o.pricing).charges.map(c => ({ name: c.name, amountPaise: c.amountPaise })) : [],
    taxPercent: o.pricing ? JSON.parse(o.pricing).taxPercent : 0,
    totalPaise: o.total_paise,
    note: o.note,
    payChoice: o.pay_choice,
    source: o.source,
    placedBy: o.placed_by,
    alertOn: !!alerts.get(o.id),
    createdAt: o.created_at,
    updatedAt: o.updated_at,
    readyAt: o.ready_at,
    deliveredAt: o.delivered_at,
    items: items.all(o.id).map(i => ({ name: i.name, addons: JSON.parse(i.addons), unitPaise: i.unit_paise, qty: i.qty })),
  }))
}

export function guestOrders(db, guestHash) {
  return withItems(db, db.prepare(`SELECT * FROM orders WHERE guest_hash = ? AND day = ?
                                   ORDER BY created_at DESC LIMIT 10`).all(guestHash, today()))
}

export function upiParams(config, order) {
  if (!config.upiId) return null
  const params = new URLSearchParams({
    pa: config.upiId,
    pn: config.upiName,
    am: (order.totalPaise / 100).toFixed(2),
    cu: 'INR',
    tn: `Token ${order.token}`,
  })
  if (config.upiMcc) {
    params.set('mc', config.upiMcc)
    params.set('tr', order.shortId)
  }
  // UPI apps expect %20 for spaces and a literal @ in the UPI ID.
  return params.toString().replaceAll('+', '%20').replaceAll('%40', '@')
}

/** Finds the order only if it belongs to this guest. Anything else looks like "not found". */
export function ownOrder(db, guestHash, id) {
  const order = UUID.test(id) && db.prepare('SELECT * FROM orders WHERE id = ? AND guest_hash = ?').get(id, guestHash)
  return order || fail(404, 'Order not found')
}

export function setPayChoice(db, guestHash, id, choice) {
  if (!['upi', 'counter'].includes(choice)) fail(400, 'Unknown payment choice')
  const order = ownOrder(db, guestHash, id)
  if (order.status !== 'awaiting_payment') fail(409, 'This order is not waiting for payment')
  db.prepare('UPDATE orders SET pay_choice = ?, updated_at = ? WHERE id = ?').run(choice, Date.now(), id)
}

export function cancelByGuest(db, guestHash, id) {
  const order = ownOrder(db, guestHash, id)
  if (order.status !== 'awaiting_payment') fail(409, 'A confirmed order cannot be cancelled here. Please ask the staff.')
  db.prepare(`UPDATE orders SET status = 'cancelled', updated_at = ? WHERE id = ?`).run(Date.now(), id)
}

const MOVES = {
  enable: { roles: PAYMENT, from: ['awaiting_payment', 'expired'], to: 'cooking' },
  cancel: { roles: PAYMENT, from: ['awaiting_payment', 'cooking', 'ready'], to: 'cancelled' },
  ready: { roles: COOKING, from: ['cooking'], to: 'ready' },
  collected: { roles: PAYMENT, from: ['ready'], to: 'collected' },
}

/** Staff status changes. Returns the guest hash so only that customer's screen is told. */
export function moveOrder(db, staff, id, action, body = {}) {
  const move = MOVES[action]
  if (!move) fail(404, 'Unknown action')
  if (!move.roles.includes(staff.role)) fail(403, 'Your login cannot do this')

  return tx(db, () => {
    const order = UUID.test(id) && db.prepare('SELECT * FROM orders WHERE id = ?').get(id)
    if (!order) fail(404, 'Order not found')
    if (!move.from.includes(order.status)) fail(409, `This order is already ${order.status.replace('_', ' ')}`)
    // Cancelling after payment means a refund, so that needs a manager.
    if (action === 'cancel' && order.status !== 'awaiting_payment' && !MANAGERS.includes(staff.role)) {
      fail(403, 'Ask a manager to cancel a paid order')
    }

    const now = Date.now()
    if (action === 'enable') {
      if (!['upi', 'cash', 'card'].includes(body.method)) fail(400, 'Choose how the customer paid')
      if (order.status === 'expired' && now - order.created_at > REVIVE_MS) fail(409, 'This order is too old. Ask the customer to order again.')
      db.prepare('UPDATE orders SET status = ?, paid_method = ?, paid_at = ?, paid_by = ?, updated_at = ? WHERE id = ?')
        .run(move.to, body.method, now, staff.username, now, id)
      // The bill is made here, from the figures the customer was shown, and kept as JSON.
      createBill(db, { ...order, paid_method: body.method, paid_by: staff.username }, now)
    } else {
      db.prepare(`UPDATE orders SET status = ?, updated_at = ?,
                    ready_at = CASE WHEN ? = 'ready' THEN ? ELSE ready_at END,
                    delivered_at = CASE WHEN ? = 'collected' THEN ? ELSE delivered_at END
                  WHERE id = ?`).run(move.to, now, move.to, now, move.to, now, id)
    }
    audit(db, staff.username, `order.${action}`, {
      orderId: id, token: order.token, day: order.day, from: order.status,
      totalPaise: order.total_paise, ...(action === 'enable' ? { method: body.method } : {}),
    })
    return order.guest_hash
  })
}

export function staffOrders(db, config, role, now = Date.now()) {
  const since = now - VISIBLE_MS
  // The kitchen gets what to cook and what it has finished, and nothing about money or payment.
  if (role === 'kitchen') {
    const rows = db.prepare(`SELECT * FROM orders WHERE status IN ('cooking','ready','collected') AND created_at > ?
                             ORDER BY COALESCE(ready_at, delivered_at, paid_at) DESC, created_at DESC, rowid DESC`).all(since)
    return withItems(db, rows).map(o => ({
      id: o.id, shortId: o.shortId, token: o.token, status: o.status, note: o.note,
      createdAt: o.createdAt, updatedAt: o.updatedAt,
      // What the kitchen cares about is when it finished cooking, not when the cashier handed it over.
      readyAt: o.readyAt ?? o.deliveredAt,
      items: o.items.map(i => ({ name: i.name, addons: i.addons, qty: i.qty })),
    }))
  }
  const active = db.prepare(`SELECT * FROM orders WHERE status IN ('awaiting_payment','cooking','ready') AND created_at > ?
                             ORDER BY COALESCE(paid_at, created_at) DESC, created_at DESC, rowid DESC`).all(since)
  const expired = db.prepare(`SELECT * FROM orders WHERE status = 'expired' AND created_at > ?
                              ORDER BY created_at DESC, rowid DESC LIMIT 20`).all(now - REVIVE_MS)
  const delivered = db.prepare(`SELECT * FROM orders WHERE status = 'collected' AND created_at > ?
                                ORDER BY delivered_at DESC, created_at DESC, rowid DESC`).all(since)
  // The payment QR for each unpaid order, so a cashier can show it to a customer at the counter.
  return withItems(db, [...active, ...expired, ...delivered]).map(o => ({
    ...o, upi: o.status === 'awaiting_payment' || o.status === 'expired' ? upiParams(config, o) : null,
  }))
}

export function dayReport(db, day = today()) {
  const paid = `status IN ('cooking','ready','collected')`
  return {
    day,
    totals: db.prepare(`SELECT COUNT(*) AS orders, COALESCE(SUM(total_paise), 0) AS totalPaise
                        FROM orders WHERE day = ? AND ${paid}`).get(day),
    byMethod: db.prepare(`SELECT paid_method AS method, COUNT(*) AS orders, SUM(total_paise) AS totalPaise
                          FROM orders WHERE day = ? AND ${paid} GROUP BY paid_method`).all(day),
    topDishes: db.prepare(`SELECT i.name, SUM(i.qty) AS qty FROM order_items i JOIN orders o ON o.id = i.order_id
                           WHERE o.day = ? AND o.${paid} GROUP BY i.name ORDER BY qty DESC, i.name LIMIT 10`).all(day),
    notPaid: db.prepare(`SELECT status, COUNT(*) AS orders FROM orders
                         WHERE day = ? AND status IN ('cancelled','expired') GROUP BY status`).all(day),
  }
}
