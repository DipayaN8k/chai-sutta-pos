// What sold over the last week, and which dishes are "hot" because of it.
// Customers see the hot dishes at the top of their category, marked HOT.
import { audit, tx } from './db.js'
import { fail } from './errors.js'
import { readSetting, writeSetting } from './schedule.js'
import { addDays, cafeTime } from './time.js'

export const DEFAULT_RULES = {
  hotEnabled: true,
  windowDays: 7, // how far back to count
  minSold: 3, // a dish needs at least this many sales in the window to be hot
  perSection: 3, // at most this many hot dishes in each category
  newDays: 14, // how long a New badge lasts when none is chosen
}

export const getRules = db => ({ ...DEFAULT_RULES, ...readSetting(db, 'menu_rules') })

const whole = (value, min, max, what) => {
  if (!Number.isInteger(value) || value < min || value > max) fail(400, `${what} must be a whole number from ${min} to ${max}`)
  return value
}

export function saveRules(db, staff, body) {
  const rules = {
    hotEnabled: body?.hotEnabled === true,
    windowDays: whole(body?.windowDays, 1, 30, 'Days to count'),
    minSold: whole(body?.minSold, 1, 1000, 'Minimum sold'),
    perSection: whole(body?.perSection, 1, 10, 'Hot dishes per category'),
    newDays: whole(body?.newDays, 1, 60, 'Days to show New'),
  }
  tx(db, () => {
    writeSetting(db, 'menu_rules', rules)
    audit(db, staff.username, 'menu.rules', rules)
  })
}

/** Units sold per dish over the last `days` days, counting paid orders only. */
export function soldByDish(db, now = Date.now(), days = DEFAULT_RULES.windowDays) {
  const today = cafeTime(now).day
  const rows = db.prepare(`SELECT i.dish_id AS id, SUM(i.qty) AS qty
                           FROM order_items i JOIN orders o ON o.id = i.order_id
                           WHERE o.day BETWEEN ? AND ? AND o.status IN ('cooking','ready','collected')
                           GROUP BY i.dish_id`).all(addDays(today, -(days - 1)), today)
  return new Map(rows.map(r => [r.id, r.qty]))
}

/** The ids of a category's hot dishes, best seller first. `dishes` are in menu order. */
export function hotDishes(dishes, sold, rules) {
  if (!rules.hotEnabled || !sold) return []
  return dishes
    .map((dish, order) => ({ dish, order, count: sold.get(dish.id) || 0 }))
    .filter(x => x.dish.inStock && x.dish.pricePaise !== null && x.count >= rules.minSold)
    .sort((a, b) => b.count - a.count || a.order - b.order)
    .slice(0, rules.perSection)
    .map(x => x.dish.id)
}

/** Customers' menus are fetched often, so the counts are kept for a minute. */
export function createTrending(db) {
  let cached = null
  return {
    sold(now = Date.now()) {
      if (!cached || now - cached.at > 60_000) cached = { at: now, map: soldByDish(db, now, getRules(db).windowDays) }
      return cached.map
    },
    invalidate() { cached = null },
  }
}
