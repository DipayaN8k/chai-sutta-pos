// A bill is made when the cashier confirms payment, and kept as JSON in the database.
// Later changes to prices, tax or the business details never alter a bill already made.
import { audit } from './db.js'
import { fail } from './errors.js'
import { getBilling } from './billing.js'
import { cafeTime } from './time.js'
import { taxLines } from '../shared/pricing.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Call inside the transaction that confirms payment. Does nothing if the order has a bill. */
export function createBill(db, order, now = Date.now()) {
  if (db.prepare('SELECT 1 FROM bills WHERE order_id = ?').get(order.id)) return
  const saved = order.pricing ? JSON.parse(order.pricing) : null
  const billing = getBilling(db)
  // Orders placed before billing settings existed carry only their totals.
  const tax = saved || {
    taxName: billing.taxName,
    taxPercent: order.subtotal_paise ? Math.round(order.tax_paise / order.subtotal_paise * 10000) / 100 : 0,
    splitGst: billing.splitGst,
    charges: [],
  }
  const items = db.prepare('SELECT name, addons, unit_paise, qty FROM order_items WHERE order_id = ? ORDER BY id').all(order.id)
  const number = db.prepare('SELECT COALESCE(MAX(number), 0) + 1 AS n FROM bills').get().n
  const { day, minutes } = cafeTime(now)
  const bill = {
    version: 1,
    number,
    billNo: String(number).padStart(6, '0'),
    issuedAt: now,
    date: day,
    time: `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`,
    business: billing.business,
    token: order.token,
    orderRef: order.id.slice(0, 8).toUpperCase(),
    items: items.map(i => ({ name: i.name, addons: JSON.parse(i.addons), qty: i.qty, unitPaise: i.unit_paise, amountPaise: i.unit_paise * i.qty })),
    subtotalPaise: order.subtotal_paise,
    charges: tax.charges.map(({ name, amountPaise, taxable }) => ({ name, amountPaise, taxable })),
    taxName: tax.taxName,
    taxPercent: tax.taxPercent,
    taxLines: taxLines(order.tax_paise, tax),
    taxPaise: order.tax_paise,
    totalPaise: order.total_paise,
    paidMethod: order.paid_method,
    cashier: order.paid_by,
  }
  db.prepare('INSERT INTO bills (order_id, number, data, created_at) VALUES (?, ?, ?, ?)').run(order.id, number, JSON.stringify(bill), now)
}

/** The bill for a paid order. An order paid before bills existed gets its bill now. */
export function getBill(db, orderId) {
  const order = UUID.test(orderId) && db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId)
  if (!order) fail(404, 'Order not found')
  if (!order.paid_at) fail(409, 'This order has not been paid yet')
  createBill(db, order)
  const row = db.prepare('SELECT data, printed FROM bills WHERE order_id = ?').get(orderId)
  return { bill: JSON.parse(row.data), printed: row.printed, status: order.status }
}

export function markPrinted(db, staff, orderId) {
  const { printed } = getBill(db, orderId)
  db.prepare('UPDATE bills SET printed = printed + 1 WHERE order_id = ?').run(orderId)
  audit(db, staff.username, 'bill.print', { orderId, copy: printed + 1 })
  return printed + 1
}

export function listBills(db, day) {
  return db.prepare(`SELECT b.number, b.printed, o.id, o.token, o.status, o.total_paise AS totalPaise, o.paid_method AS method, o.paid_at AS paidAt
                     FROM bills b JOIN orders o ON o.id = b.order_id WHERE o.day = ? ORDER BY b.number DESC`).all(day)
    .map(b => ({ ...b, billNo: String(b.number).padStart(6, '0') }))
}
