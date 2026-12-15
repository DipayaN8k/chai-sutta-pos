import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sections (
  id INTEGER PRIMARY KEY,
  page TEXT NOT NULL,
  name TEXT NOT NULL,
  note TEXT,
  sort INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS dishes (
  id INTEGER PRIMARY KEY,
  section_id INTEGER NOT NULL REFERENCES sections(id),
  name TEXT NOT NULL,
  description TEXT,
  flag TEXT,
  price_paise INTEGER CHECK (price_paise IS NULL OR price_paise > 0),
  veg INTEGER NOT NULL,
  in_stock INTEGER NOT NULL DEFAULT 1,
  removed INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL,
  new_until INTEGER
);
CREATE TABLE IF NOT EXISTS addons (
  id INTEGER PRIMARY KEY,
  section_id INTEGER NOT NULL REFERENCES sections(id),
  name TEXT NOT NULL,
  price_paise INTEGER NOT NULL CHECK (price_paise >= 0)
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  token INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('awaiting_payment','cooking','ready','collected','cancelled','expired')),
  subtotal_paise INTEGER NOT NULL,
  tax_paise INTEGER NOT NULL,
  charges_paise INTEGER NOT NULL DEFAULT 0,
  pricing TEXT,
  total_paise INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  pay_choice TEXT,
  source TEXT NOT NULL DEFAULT 'qr',
  placed_by TEXT,
  paid_method TEXT,
  paid_at INTEGER,
  paid_by TEXT,
  ready_at INTEGER,
  delivered_at INTEGER,
  guest_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (day, token)
);
CREATE INDEX IF NOT EXISTS orders_guest ON orders(guest_hash);
CREATE INDEX IF NOT EXISTS orders_status ON orders(status);
CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  dish_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  addons TEXT NOT NULL,
  unit_paise INTEGER NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0)
);
CREATE INDEX IF NOT EXISTS order_items_order ON order_items(order_id);
CREATE TABLE IF NOT EXISTS staff (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','manager','cashier','kitchen')),
  totp_secret TEXT,
  totp_last_step INTEGER NOT NULL DEFAULT 0,
  must_change INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS recovery_codes (
  code_hash TEXT PRIMARY KEY,
  staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS push_subs (
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (order_id, endpoint)
);
CREATE TABLE IF NOT EXISTS bills (
  order_id TEXT PRIMARY KEY REFERENCES orders(id),
  number INTEGER NOT NULL UNIQUE,
  data TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  printed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  who TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL
);
`

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;')
  db.exec(SCHEMA)
  if (!db.prepare('PRAGMA table_info(staff)').all().some(c => c.name === 'must_change')) {
    db.exec('ALTER TABLE staff ADD COLUMN must_change INTEGER NOT NULL DEFAULT 0')
  }
  if (!db.prepare('PRAGMA table_info(dishes)').all().some(c => c.name === 'new_until')) {
    db.exec('ALTER TABLE dishes ADD COLUMN new_until INTEGER')
  }
  const orderColumns = db.prepare('PRAGMA table_info(orders)').all().map(c => c.name)
  if (!orderColumns.includes('charges_paise')) db.exec('ALTER TABLE orders ADD COLUMN charges_paise INTEGER NOT NULL DEFAULT 0')
  if (!orderColumns.includes('pricing')) db.exec('ALTER TABLE orders ADD COLUMN pricing TEXT')
  // 'qr' = the customer ordered on their phone; 'counter' = a cashier entered it for them.
  if (!orderColumns.includes('source')) db.exec("ALTER TABLE orders ADD COLUMN source TEXT NOT NULL DEFAULT 'qr'")
  if (!orderColumns.includes('placed_by')) db.exec('ALTER TABLE orders ADD COLUMN placed_by TEXT')
  // When the kitchen finished the order. Older orders get their last change time, the nearest we know.
  if (!orderColumns.includes('ready_at')) {
    db.exec('ALTER TABLE orders ADD COLUMN ready_at INTEGER')
    db.exec("UPDATE orders SET ready_at = updated_at WHERE status IN ('ready', 'collected')")
  }
  // When the order was handed over. Older orders get the time they were last changed.
  if (!orderColumns.includes('delivered_at')) {
    db.exec('ALTER TABLE orders ADD COLUMN delivered_at INTEGER')
    db.exec("UPDATE orders SET delivered_at = updated_at WHERE status = 'collected'")
  }
  allowNewRoles(db)
  if (db.prepare('SELECT COUNT(*) AS n FROM dishes').get().n === 0) seedMenu(db)
  return db
}

/**
 * Databases made before a role existed refuse it. SQLite cannot change a CHECK rule,
 * so the staff table is rebuilt. Everyone has to log in again.
 */
function allowNewRoles(db) {
  const { sql } = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'staff'`).get()
  if (sql.includes("'cashier'")) return
  const table = SCHEMA.match(/CREATE TABLE IF NOT EXISTS staff \([\s\S]*?\n\);/)[0]
  db.exec('PRAGMA foreign_keys = OFF')
  tx(db, () => {
    db.exec(table.replace('IF NOT EXISTS staff', 'staff_new'))
    const columns = 'id, username, pass_hash, role, totp_secret, totp_last_step, must_change'
    db.exec(`INSERT INTO staff_new (${columns}) SELECT ${columns} FROM staff`)
    db.exec('DROP TABLE staff; ALTER TABLE staff_new RENAME TO staff; DELETE FROM sessions;')
  })
  db.exec('PRAGMA foreign_keys = ON')
}

/** Runs fn inside one transaction. fn must be synchronous. */
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const out = fn()
    db.exec('COMMIT')
    return out
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function audit(db, who, action, detail) {
  db.prepare('INSERT INTO audit (at, who, action, detail) VALUES (?, ?, ?, ?)')
    .run(Date.now(), who, action, JSON.stringify(detail))
}

function seedMenu(db) {
  tx(db, () => insertMenu(db, readMenuFile())())
}

const readMenuFile = () => JSON.parse(readFileSync(new URL('./menu-seed.json', import.meta.url), 'utf8'))

function insertMenu(db, menu) {
  // New ids start above the old ones, so a dish in someone's cart is never swapped for another.
  const next = table => db.prepare(`SELECT COALESCE(MAX(id), 0) AS n FROM ${table}`).get().n
  let sectionId = next('sections')
  let dishId = next('dishes')
  let addonId = next('addons')
  return () => {
    const section = db.prepare('INSERT INTO sections (id, page, name, note, sort) VALUES (?, ?, ?, ?, ?)')
    const dish = db.prepare(`INSERT INTO dishes (id, section_id, name, description, flag, price_paise, veg, sort)
                             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    const addon = db.prepare('INSERT INTO addons (id, section_id, name, price_paise) VALUES (?, ?, ?, ?)')
    menu.sections.forEach((s, i) => {
      section.run(++sectionId, s.page, s.name, s.note ?? null, i)
      s.dishes.forEach((d, j) => dish.run(++dishId, sectionId, d.name, d.description ?? null, d.flag ?? null,
        d.price === null ? null : d.price * 100, d.veg ? 1 : 0, j))
      for (const a of s.addons) addon.run(++addonId, sectionId, a.name, a.price * 100)
    })
  }
}

/** Swaps the whole menu for the one in menu-seed.json. Past orders keep their own names and prices. */
export function replaceMenu(db) {
  const menu = readMenuFile()
  tx(db, () => {
    const insert = insertMenu(db, menu) // reads the old ids before they go
    db.exec('DELETE FROM addons; DELETE FROM dishes; DELETE FROM sections;')
    insert()
    audit(db, 'setup-script', 'menu.replace', { dishes: menu.sections.reduce((n, s) => n + s.dishes.length, 0) })
  })
}
