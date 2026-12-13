import { audit, tx } from './db.js'
import { fail } from './errors.js'
import { MANAGERS } from './roles.js'

const MAX_PRICE_RUPEES = 100_000

export function getMenu(db, { includeRemoved = false } = {}) {
  const sections = db.prepare('SELECT id, page, name, note FROM sections ORDER BY sort, id').all()
  const dishes = db.prepare(`SELECT id, section_id, name, description, flag, price_paise, veg, in_stock, removed
                             FROM dishes ${includeRemoved ? '' : 'WHERE removed = 0'} ORDER BY sort, id`).all()
  const addons = db.prepare('SELECT id, section_id, name, price_paise FROM addons ORDER BY id').all()
  return sections.map(s => ({
    id: s.id,
    page: s.page,
    name: s.name,
    note: s.note,
    addons: addons.filter(a => a.section_id === s.id).map(a => ({ id: a.id, name: a.name, pricePaise: a.price_paise })),
    dishes: dishes.filter(d => d.section_id === s.id).map(d => ({
      id: d.id,
      name: d.name,
      description: d.description,
      flag: d.flag,
      pricePaise: d.price_paise,
      veg: !!d.veg,
      inStock: !!d.in_stock,
      ...(includeRemoved ? { removed: !!d.removed } : {}),
    })),
  })).filter(s => s.dishes.length > 0)
}

function toPaise(rupees) {
  if (rupees === null) return null
  if (typeof rupees !== 'number' || !(rupees > 0) || rupees > MAX_PRICE_RUPEES) fail(400, 'Enter a price above zero')
  return Math.round(rupees * 100)
}

/** Stock, price and removal are for the owner and managers. */
export function updateDish(db, staff, dishId, changes) {
  if (!MANAGERS.includes(staff.role)) fail(403, 'Your login cannot change the menu')
  const allowed = ['inStock', 'removed', 'price']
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
    const id = db.prepare('INSERT INTO dishes (section_id, name, price_paise, veg, sort) VALUES (?, ?, ?, ?, ?)')
      .run(section.id, name, price, body.veg ? 1 : 0, sort).lastInsertRowid
    audit(db, staff.username, 'dish.add', { dishId: Number(id), name })
    return Number(id)
  })
}
