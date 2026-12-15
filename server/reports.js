// Spreadsheet reports for a day, a week, the last two weeks and a month.
// They are read from the order tables, so no second database is needed.
import { mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fail } from './errors.js'
import { getSchedule, readSetting, toMinutes, writeSetting } from './schedule.js'
import { addDays, cafeTime, daysBetween, isDay, weekday } from './time.js'
import { buildXlsx, money } from './xlsx.js'

const PAID = `status IN ('cooking','ready','collected')`
const METHOD = { upi: 'UPI', cash: 'Cash', card: 'Card' }
const AFTER_CLOSE_MINUTES = 30
export const FILE_NAME = /^report-(day|week|2weeks|month)-\d{4}-\d{2}-\d{2}(_to_\d{4}-\d{2}-\d{2})?\.xlsx$/

/** The first and last day of the period that contains `date` (or, for 2 weeks, ends on it). */
export function periodRange(period, date) {
  if (!isDay(date)) fail(400, 'Choose a date')
  if (period === 'day') return [date, date]
  if (period === 'week') {
    const monday = addDays(date, -weekday(date))
    return [monday, addDays(monday, 6)]
  }
  if (period === '2weeks') return [addDays(date, -13), date]
  if (period === 'month') {
    const [year, month] = date.split('-').map(Number)
    return [`${date.slice(0, 7)}-01`, new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)]
  }
  return fail(400, 'Unknown report')
}

export const fileName = (period, from, to) => `report-${period}-${from}${from === to ? '' : `_to_${to}`}.xlsx`

/** Everything counted about a range of days. The spreadsheet and the dashboard both use this. */
function figures(db, from, to) {
  const inRange = 'day BETWEEN ? AND ?'
  return {
    totals: db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total_paise),0) AS total, COALESCE(SUM(tax_paise),0) AS tax,
                                COALESCE(SUM(charges_paise),0) AS charges
                        FROM orders WHERE ${inRange} AND ${PAID}`).get(from, to),
    methods: db.prepare(`SELECT paid_method AS m, COUNT(*) AS n, SUM(total_paise) AS total
                         FROM orders WHERE ${inRange} AND ${PAID} GROUP BY paid_method`).all(from, to),
    lost: db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total_paise),0) AS total FROM orders
                      WHERE ${inRange} AND status = 'cancelled' AND paid_at IS NOT NULL`).get(from, to),
    unpaid: db.prepare(`SELECT status, COUNT(*) AS n FROM orders
                        WHERE ${inRange} AND status IN ('cancelled','expired') AND paid_at IS NULL GROUP BY status`).all(from, to),
    days: db.prepare(`SELECT day, COUNT(*) AS n, SUM(total_paise) AS total FROM orders
                      WHERE ${inRange} AND ${PAID} GROUP BY day ORDER BY day`).all(from, to),
    dishes: db.prepare(`SELECT i.name, SUM(i.qty) AS qty, SUM(i.qty * i.unit_paise) AS sales
                        FROM order_items i JOIN orders o ON o.id = i.order_id
                        WHERE o.day BETWEEN ? AND ? AND o.${PAID} GROUP BY i.name ORDER BY qty DESC, i.name`).all(from, to),
    // India is 5 hours 30 minutes ahead of UTC and has no summer time.
    hours: db.prepare(`SELECT CAST(strftime('%H', created_at / 1000 + 19800, 'unixepoch') AS INTEGER) AS hour,
                       COUNT(*) AS n, SUM(total_paise) AS total FROM orders
                       WHERE ${inRange} AND ${PAID} GROUP BY hour ORDER BY hour`).all(from, to),
  }
}

/** The same length of time before. A period still running is compared with the same number of days. */
function previousRange(period, from, to, today) {
  const elapsed = today >= from && today <= to ? daysBetween(from, today) : daysBetween(from, to)
  const before = period === 'month' ? addDays(from, -1) : addDays(to, -{ day: 1, week: 7, '2weeks': 14 }[period])
  const [start, end] = periodRange(period, before)
  const sameDays = addDays(start, elapsed)
  return [start, sameDays < end ? sameDays : end]
}

export function salesStats(db, period, date, now = Date.now()) {
  const [from, to] = periodRange(period, date)
  const today = cafeTime(now).day
  const current = figures(db, from, to)
  const [previousFrom, previousTo] = previousRange(period, from, to, today)
  const previous = figures(db, previousFrom, previousTo).totals
  const byDay = new Map(current.days.map(d => [d.day, d]))
  const days = []
  for (let day = from; day <= to; day = addDays(day, 1)) {
    days.push({ day, orders: byDay.get(day)?.n || 0, totalPaise: byDay.get(day)?.total || 0 })
  }
  return {
    period, from, to, today,
    orders: current.totals.n,
    totalPaise: current.totals.total,
    taxPaise: current.totals.tax,
    previous: { from: previousFrom, to: previousTo, orders: previous.n, totalPaise: previous.total },
    days,
    hours: current.hours.map(h => ({ hour: h.hour, orders: h.n, totalPaise: h.total })),
    dishes: current.dishes.slice(0, 10).map(d => ({ name: d.name, qty: d.qty, salesPaise: d.sales })),
    methods: current.methods.map(m => ({ method: m.m, orders: m.n, totalPaise: m.total })),
    refunds: { orders: current.lost.n, totalPaise: current.lost.total },
    unpaid: current.unpaid.map(u => ({ status: u.status, orders: u.n })),
  }
}

export function buildReport(db, from, to) {
  const { totals, methods, lost, unpaid, days, dishes } = figures(db, from, to)
  const inRange = 'day BETWEEN ? AND ?'
  const orders = db.prepare(`SELECT * FROM orders WHERE ${inRange} AND paid_at IS NOT NULL ORDER BY day, token`).all(from, to)
  const items = db.prepare('SELECT name, addons, qty FROM order_items WHERE order_id = ? ORDER BY id')
  const time = ms => {
    const { minutes } = cafeTime(ms)
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
  }

  return buildXlsx([
    {
      name: 'Summary', widths: [34, 16, 16],
      rows: [
        ['Report', 'Orders', 'Amount (Rs)'],
        [`${from} to ${to}`],
        ['Paid orders (takings)', totals.n, money(totals.total)],
        ['Tax included in takings', null, money(totals.tax)],
        ['Extra charges included in takings', null, money(totals.charges)],
        ['Average order', null, money(totals.n ? Math.round(totals.total / totals.n) : 0)],
        ...methods.map(m => [`Paid by ${METHOD[m.m]}`, m.n, money(m.total)]),
        ['Cancelled after payment (check refunds)', lost.n, money(lost.total)],
        ...unpaid.map(u => [`${u.status === 'expired' ? 'Expired' : 'Cancelled'} before payment`, u.n]),
      ],
    },
    { name: 'By day', widths: [14, 12, 16], rows: [['Date', 'Orders', 'Takings (Rs)'], ...days.map(d => [d.day, d.n, money(d.total)])] },
    { name: 'Dishes', widths: [42, 10, 20], rows: [['Dish', 'Sold', 'Sales before tax (Rs)'], ...dishes.map(d => [d.name, d.qty, money(d.sales)])] },
    {
      name: 'Orders', widths: [12, 8, 12, 8, 12, 8, 60, 14, 14, 10, 14, 18],
      rows: [
        ['Date', 'Token', 'Order ID', 'Time', 'Status', 'Paid by', 'Items', 'Subtotal (Rs)', 'Charges (Rs)', 'Tax (Rs)', 'Total (Rs)', 'Confirmed by'],
        ...orders.map(o => [
          o.day, o.token, o.id.slice(0, 8).toUpperCase(), time(o.created_at), o.status, METHOD[o.paid_method],
          items.all(o.id).map(i => {
            const addons = JSON.parse(i.addons)
            return `${i.qty} x ${i.name}${addons.length ? ` (${addons.join(', ')})` : ''}`
          }).join('; '),
          money(o.subtotal_paise), money(o.charges_paise), money(o.tax_paise), money(o.total_paise), o.paid_by,
        ]),
      ],
    },
  ])
}

export function listReports(dir) {
  try {
    const order = name => name.match(/\d{4}-\d{2}-\d{2}(?!.*\d{4}-\d{2}-\d{2})/)[0]
    return readdirSync(dir).filter(n => FILE_NAME.test(n)).sort((a, b) => order(b).localeCompare(order(a)) || a.localeCompare(b))
  } catch {
    return []
  }
}

function save(db, dir, period, date) {
  const [from, to] = periodRange(period, date)
  if (!db.prepare('SELECT 1 FROM orders WHERE day BETWEEN ? AND ? LIMIT 1').get(from, to)) return
  mkdirSync(dir, { recursive: true })
  const path = join(dir, fileName(period, from, to))
  // Written under another name first, so a half-written file is never offered.
  writeFileSync(`${path}.tmp`, buildReport(db, from, to))
  renameSync(`${path}.tmp`, path)
}

/** The day's report, plus the week and two weeks on a Sunday and the month on its last day. */
function saveForDay(db, dir, day) {
  save(db, dir, 'day', day)
  if (weekday(day) === 6) {
    save(db, dir, 'week', day)
    save(db, dir, '2weeks', day)
  }
  if (addDays(day, 1).endsWith('-01')) save(db, dir, 'month', day)
}

/** Has the cafe been closed for half an hour since that day's trading? */
function dayIsOver(db, day, now) {
  const h = getSchedule(db).hours[weekday(day)]
  const clock = cafeTime(now)
  const since = daysBetween(day, clock.day) * 1440 + clock.minutes
  if (h.closed) return since >= 1440
  const close = toMinutes(h.close) + (toMinutes(h.close) <= toMinutes(h.open) ? 1440 : 0)
  return since >= close + AFTER_CLOSE_MINUTES
}

/**
 * Writes reports that are due. Each day is written shortly after closing, and once more
 * the next day to catch late changes. Days missed while the server was off are filled in.
 */
export function writeDueReports(db, dir, now = Date.now()) {
  const today = cafeTime(now).day
  if (dayIsOver(db, today, now) && readSetting(db, 'report_closed') !== today) {
    saveForDay(db, dir, today)
    writeSetting(db, 'report_closed', today)
  }
  const yesterday = addDays(today, -1)
  const done = readSetting(db, 'report_final')
  if (done === yesterday) return
  const earliest = addDays(today, -31)
  for (let day = done && done >= earliest ? addDays(done, 1) : earliest; day <= yesterday; day = addDays(day, 1)) {
    if (db.prepare('SELECT 1 FROM orders WHERE day = ? LIMIT 1').get(day) || weekday(day) === 6 || addDays(day, 1).endsWith('-01')) {
      saveForDay(db, dir, day)
    }
  }
  writeSetting(db, 'report_final', yesterday)
}
