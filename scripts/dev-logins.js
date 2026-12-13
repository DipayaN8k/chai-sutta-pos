// TESTING ONLY. Creates owner, manager, cashier and kitchen logins with random passwords
// and writes them to data/dev-logins.txt. Refuses to run in production.
import { appendFileSync, mkdirSync } from 'node:fs'
import { loadConfig } from '../server/config.js'
import { openDb } from '../server/db.js'
import { hashPassword, randomToken } from '../server/security.js'

const config = loadConfig()
if (config.production) {
  console.error('Refusing to create test logins in production.')
  process.exit(1)
}

const db = openDb(config.dbPath)
const added = []
for (const [username, role] of [['dev-owner', 'owner'], ['dev-manager', 'manager'], ['dev-cashier', 'cashier'], ['dev-kitchen', 'kitchen']]) {
  // Logins that already exist keep their password.
  if (db.prepare('SELECT 1 FROM staff WHERE username = ?').get(username)) continue
  const password = randomToken().slice(0, 16)
  db.prepare('INSERT INTO staff (username, pass_hash, role) VALUES (?, ?, ?)').run(username, await hashPassword(password), role)
  added.push(`${username}  ${password}`)
}
mkdirSync('data', { recursive: true })
if (added.length) appendFileSync('data/dev-logins.txt', `${added.join('\n')}\n`)
console.log(`${added.length} test login(s) added to data/dev-logins.txt. Delete these users before going live.`)
