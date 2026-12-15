import { audit, tx } from './db.js'
import { fail } from './errors.js'
import { MANAGERS } from './roles.js'
import { getRules, hotDishes } from './trending.js'

const DAY_MS = 86_400_000

const MAX_PRICE_RUPEES = 100_000

/**
 * The menu. `sold` holds last week's sales per dish. On the customer menu the hot dishes of
 * each category come first. On the staff menu the order is unchanged and each dish carries its
 * sales count.
 */
export function getMenu(db, { includeRemoved = false, sold = null, now = Date.now() } = {}) {
  const rules = getRules(db)
  const sections = db.prepare('SELECT id, page, name, note FROM sections ORDER BY sort, id').all()
  const dishes = db.prepare(`SELECT id, section_id, name, description, flag, price_paise, veg, in_stock, removed, new_until
                             FROM dishes ${includeRemoved ? '' : 'WHERE removed = 0'} ORDER BY sort, id`).all()
  const addons = db.prepare('SELECT id, section_id, name, price_paise FROM addons ORDER BY id').all()
  return sections.map(s => {
    const list = dishes.filter(d => d.section_id === s.id).map(d => ({
      id: d.id,
      name: d.name,
      description: d.description,
      flag: d.flag,
      pricePaise: d.price_paise,
      veg: !!d.veg,
      inStock: !!d.in_stock,
      isNew: d.new_until > now,
      ...(includeRemoved ? { removed: !!d.removed, newUntil: d.new_until > now ? d.new_until : null, sold: sold?.get(d.id) || 0 } : {}),
    }))
    const hot = hotDishes(list, sold, rules)
    const marked = list.map(d => ({ ...d, hot: hot.includes(d.id) }))
    return {
      id: s.id,
      page: s.page,
      name: s.name,
      note: s.note,
      addons: addons.filter(x => x.section_id === s.id).map(x => ({ id: x.id, name: x.name, pricePaise: x.price_paise })),
      dishes: includeRemoved ? marked : [...hot.map(id => marked.find(d => d.id === id)), ...marked.filter(d => !d.hot)],
    }
  }).filter(s => s.dishes.length > 0)
}

/** null takes the badge off; a number of days (1 to 60) puts it on from now. */
function newUntil(days, now = Date.now()) {
  if (days === 0 || days === null) return null
  if (!Number.isInteger(days) || days < 1 || days > 60) fail(400, 'Show New for 1 to 60 days')
  return now + days * DAY_MS
}

function toPaise(rupees) {
  if (rupees === null) return null
  if (typeof rupees !== 'number' || !(rupees > 0) || rupees > MAX_PRICE_RUPEES) fail(400, 'Enter a price above zero')
  return Math.round(rupees * 100)
}

/** Stock, price and removal are for the owner and managers. */
export function updateDish(db, staff, dishId, changes) {
  if (!MANAGERS.includes(staff.role)) fail(403, 'Your login cannot change the menu')
  const allowed = ['inStock', 'removed', 'price', 'newDays']
  const keys = Object.keys(changes || {})
  if (keys.length === 0) fail(400, 'Nothing to change')
  if (keys.some(k => !allowed.includes(k))) fail(400, 'Unknown change')

  return tx(db, () => {
    const dish = db.prepare('SELECT id, name FROM dishes WHERE id = ?').get(dishId)
    if (!dish) fail(404, 'No such dish')
    for (const key of keys) {
      const value = changes[key]
      if (key === 'price') {
        db.prepare('UPDATE dishes SET price_paise = ? WHERE id = ?').run(toPaise(value), dishId)
      } else if (key === 'newDays') {
        // A number of days shows the New badge from now; 0 takes it off.
        db.prepare('UPDATE dishes SET new_until = ? WHERE id = ?').run(newUntil(value), dishId)
      } else {
        if (typeof value !== 'boolean') fail(400, `${key} must be true or false`)
        const column = key === 'inStock' ? 'in_stock' : 'removed'
        db.prepare(`UPDATE dishes SET ${column} = ? WHERE id = ?`).run(value ? 1 : 0, dishId)
      }
    }
    audit(db, staff.username, 'dish.update', { dishId, name: dish.name, ...changes })
  })
}

export function addDish(db, staff, body) {
  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  if (!name || name.length > 80) fail(400, 'Enter a dish name of up to 80 characters')
  const price = toPaise(body.price ?? null)
  return tx(db, () => {
    const section = db.prepare('SELECT id FROM sections WHERE id = ?').get(Number(body.sectionId))
    if (!section) fail(400, 'Choose a section')
    const sort = db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM dishes WHERE section_id = ?').get(section.id).n
    // The New badge is optional. Without a number of days it lasts the default from the menu rules.
    const days = body.isNew ? (body.newDays ?? getRules(db).newDays) : null
    const id = db.prepare('INSERT INTO dishes (section_id, name, price_paise, veg, sort, new_until) VALUES (?, ?, ?, ?, ?, ?)')
      .run(section.id, name, price, body.veg ? 1 : 0, sort, newUntil(days)).lastInsertRowid
    audit(db, staff.username, 'dish.add', { dishId: Number(id), name, newDays: days })
    return Number(id)
  })
}
