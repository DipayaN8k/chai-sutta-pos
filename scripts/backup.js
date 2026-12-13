// Writes a consistent copy of the database to backups/. Safe while the server runs.
import { mkdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { loadConfig } from '../server/config.js'

mkdirSync('backups', { recursive: true })
const stamp = new Date().toISOString().replaceAll(':', '-').slice(0, 19)
const target = `backups/pos-${stamp}.db`
const db = new DatabaseSync(loadConfig().dbPath)
db.prepare('VACUUM INTO ?').run(target)
db.close()
console.log(`Backup written to ${target}`)
