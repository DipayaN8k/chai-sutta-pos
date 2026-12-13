// Replaces the menu in the database with server/menu-seed.json, after saving a backup.
// Prices and stock changed on the Menu screen are overwritten.
// Usage: npm run menu
import { mkdirSync } from 'node:fs'
import { loadConfig } from '../server/config.js'
import { openDb, replaceMenu } from '../server/db.js'

const db = openDb(loadConfig().dbPath)
mkdirSync('backups', { recursive: true })
const backup = `backups/before-menu-${new Date().toISOString().replaceAll(':', '-').slice(0, 19)}.db`
db.prepare('VACUUM INTO ?').run(backup)
replaceMenu(db)
const { n } = db.prepare('SELECT COUNT(*) AS n FROM dishes').get()
console.log(`Menu loaded: ${n} dishes. Backup of the old data: ${backup}`)
