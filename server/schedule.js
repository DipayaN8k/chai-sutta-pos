// Opening hours (ordering switches itself off outside them) and the morning stock reset.
import { audit, tx } from './db.js'
import { fail } from './errors.js'
import { addDays, cafeTime, weekday } from './time.js'

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/

// The hours shown on the cafe's website.
const DEFAULTS = {
  hours: WEEKDAYS.map(() => ({ closed: false, open: '11:00', close: '22:30' })),
  stockReset: { enabled: true, time: '06:00' },
}

export function readSetting(db, key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key)
  return row ? JSON.parse(row.value) : null
}

export function writeSetting(db, key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value))
}

export const toMinutes = clock => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))
const nice = clock => {
  const [h, m] = clock.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

export const getSchedule = db => readSetting(db, 'schedule') || DEFAULTS

/** The manual switch lasts until midnight, then the hours take over again. */
const overrideFor = (db, day) => {
  const saved = readSetting(db, 'override')
  return saved?.day === day ? saved.mode : 'auto'
}

/** A closing time at or before the opening time runs past midnight. Equal times mean all day. */
function withinHours(hours, day, minutes) {
  const today = hours[weekday(day)]
  if (!today.closed) {
    const open = toMinutes(today.open)
    const close = toMinutes(today.close)
    if (open === close || (open < close ? minutes >= open && minutes < close : minutes >= open)) return true
  }
  const before = hours[weekday(addDays(day, -1))]
  return !before.closed && toMinutes(before.open) > toMinutes(before.close) && minutes < toMinutes(before.close)
}

function nextOpening(hours, day, minutes) {
  for (let ahead = 0; ahead <= 7; ahead++) {
    const date = addDays(day, ahead)
    const h = hours[weekday(date)]
    if (h.closed || (ahead === 0 && minutes >= toMinutes(h.open))) continue
    const when = ahead === 0 ? 'today' : ahead === 1 ? 'tomorrow' : `on ${WEEKDAYS[weekday(date)]}`
    return `We open ${when} at ${nice(h.open)}.`
  }
  return ''
}

export function orderingStatus(db, now = Date.now()) {
  const { day, minutes } = cafeTime(now)
  const { hours } = getSchedule(db)
  const override = overrideFor(db, day)
  if (override === 'paused') return { open: false, message: 'Online ordering is paused. Please order at the counter.' }
  if (override === 'open' || withinHours(hours, day, minutes)) return { open: true, message: '' }
  return { open: false, message: `Ordering is closed. ${nextOpening(hours, day, minutes)}`.trim() }
}

export function scheduleView(db, now = Date.now()) {
  const { day } = cafeTime(now)
  return { ...getSchedule(db), override: overrideFor(db, day), status: orderingStatus(db, now) }
}

export function saveSchedule(db, staff, body) {
  const { hours, stockReset } = body || {}
  if (!Array.isArray(hours) || hours.length !== 7) fail(400, 'Give hours for all seven days')
  const clean = {
    hours: hours.map(h => {
      if (typeof h?.closed !== 'boolean' || !CLOCK.test(h.open) || !CLOCK.test(h.close)) fail(400, 'Enter times as HH:MM')
      return { closed: h.closed, open: h.open, close: h.close }
    }),
    stockReset: { enabled: stockReset?.enabled === true, time: stockReset?.time },
  }
  if (!CLOCK.test(clean.stockReset.time)) fail(400, 'Enter the reset time as HH:MM')
  tx(db, () => {
    writeSetting(db, 'schedule', clean)
    audit(db, staff.username, 'schedule.save', clean)
  })
}

export function setOverride(db, staff, mode, now = Date.now()) {
  if (!['auto', 'paused', 'open'].includes(mode)) fail(400, 'Unknown choice')
  tx(db, () => {
    writeSetting(db, 'override', { mode, day: cafeTime(now).day })
    audit(db, staff.username, 'ordering.override', { mode })
  })
}

/**
 * Once a day, at the set time, dishes marked out of stock become available again.
 * Removed dishes stay removed. Returns how many dishes changed.
 */
export function resetStock(db, now = Date.now()) {
  const { stockReset } = getSchedule(db)
  const { day, minutes } = cafeTime(now)
  if (!stockReset.enabled || minutes < toMinutes(stockReset.time)) return 0
  const last = readSetting(db, 'last_stock_reset')
  if (last === day) return 0
  return tx(db, () => {
    writeSetting(db, 'last_stock_reset', day)
    if (!last) return 0 // first start: leave the menu as it is
    const changed = db.prepare('UPDATE dishes SET in_stock = 1 WHERE in_stock = 0 AND removed = 0').run().changes
    if (changed) audit(db, 'automation', 'stock.reset', { dishes: changed })
    return changed
  })
}
