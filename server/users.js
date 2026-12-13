// Staff accounts and passwords.
// - The owner (superuser) adds and removes staff and gives them temporary passwords.
// - Everyone changes their own password, and must do so after being given a temporary one.
// - The owner recovers a forgotten password with a one-use recovery code, or from the
//   server with scripts/create-staff.js.
import { audit, tx } from './db.js'
import { fail } from './errors.js'
import { STAFF_ROLES } from './roles.js'
import { hashPassword, hashRecoveryCode, newRecoveryCode, verifyPassword } from './security.js'

export const RECOVERY_CODES = 6

export const MIN_PASSWORD = 10
export const USERNAME = /^[\w.\-]{3,30}$/

function checkPassword(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD || password.length > 200) {
    fail(400, `The password must be at least ${MIN_PASSWORD} characters`)
  }
}

export function listUsers(db) {
  return db.prepare(`SELECT id, username, role FROM staff
                     ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 WHEN 'cashier' THEN 2 ELSE 3 END, username`).all()
}

export async function createUser(db, owner, body) {
  const { username, password, role } = body || {}
  if (typeof username !== 'string' || !USERNAME.test(username)) {
    fail(400, 'Usernames are 3 to 30 letters, numbers, dots, dashes or underscores')
  }
  if (!STAFF_ROLES.includes(role)) fail(400, 'Choose manager, cashier or kitchen')
  checkPassword(password)
  const hash = await hashPassword(password)
  return tx(db, () => {
    if (db.prepare('SELECT 1 FROM staff WHERE username = ?').get(username)) fail(409, 'That username is taken')
    const id = db.prepare('INSERT INTO staff (username, pass_hash, role, must_change) VALUES (?, ?, ?, 1)')
      .run(username, hash, role).lastInsertRowid
    audit(db, owner.username, 'staff.add', { username, role })
    return Number(id)
  })
}

function managedUser(db, id) {
  const user = db.prepare('SELECT id, username, role FROM staff WHERE id = ?').get(id)
  if (!user) fail(404, 'No such user')
  if (user.role === 'owner') fail(403, 'The owner account can only be changed from the server')
  return user
}

const sessionsOf = (db, id) => db.prepare('SELECT token_hash FROM sessions WHERE staff_id = ?').all(id).map(s => s.token_hash)

/** Returns the ended sessions so their live screens can be closed. */
export async function resetPassword(db, owner, id, password) {
  checkPassword(password)
  managedUser(db, id)
  const hash = await hashPassword(password)
  return tx(db, () => {
    const user = managedUser(db, id)
    const ended = sessionsOf(db, id)
    db.prepare('UPDATE staff SET pass_hash = ?, must_change = 1 WHERE id = ?').run(hash, id)
    db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(id)
    audit(db, owner.username, 'staff.password', { username: user.username })
    return ended
  })
}

export function removeUser(db, owner, id) {
  return tx(db, () => {
    const user = managedUser(db, id)
    const ended = sessionsOf(db, id)
    db.prepare('DELETE FROM staff WHERE id = ?').run(id) // sessions go with it
    audit(db, owner.username, 'staff.remove', { username: user.username, role: user.role })
    return ended
  })
}

export async function passwordMatches(db, staffId, password) {
  const row = db.prepare('SELECT pass_hash FROM staff WHERE id = ?').get(staffId)
  return !!row && typeof password === 'string' && password.length <= 200 && verifyPassword(password, row.pass_hash)
}

/** The caller has already checked the current password. Other devices are logged out. */
export async function changePassword(db, staff, current, next) {
  checkPassword(next)
  if (next === current) fail(400, 'Choose a password different from the current one')
  const hash = await hashPassword(next)
  return tx(db, () => {
    const others = sessionsOf(db, staff.id).filter(h => h !== staff.sessionHash)
    db.prepare('UPDATE staff SET pass_hash = ?, must_change = 0 WHERE id = ?').run(hash, staff.id)
    db.prepare('DELETE FROM sessions WHERE staff_id = ? AND token_hash <> ?').run(staff.id, staff.sessionHash)
    audit(db, staff.username, 'password.change', {})
    return others
  })
}

export const recoveryCodesLeft = (db, staffId) =>
  db.prepare('SELECT COUNT(*) AS n FROM recovery_codes WHERE staff_id = ?').get(staffId).n

/** Replaces any earlier codes. Only their hashes are kept, so they are shown this once. */
export function createRecoveryCodes(db, staff) {
  const codes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode)
  tx(db, () => {
    db.prepare('DELETE FROM recovery_codes WHERE staff_id = ?').run(staff.id)
    const insert = db.prepare('INSERT INTO recovery_codes (code_hash, staff_id) VALUES (?, ?)')
    for (const code of codes) insert.run(hashRecoveryCode(code), staff.id)
    audit(db, staff.username, 'recovery.codes', { count: codes.length })
  })
  return codes
}

/** Returns null when the username and code do not match, so the caller can count the failure. */
export async function recoverPassword(db, username, code, password) {
  checkPassword(password)
  const find = () => db.prepare(`SELECT s.id, s.username FROM recovery_codes c JOIN staff s ON s.id = c.staff_id
                                 WHERE s.username = ? AND s.role = 'owner' AND c.code_hash = ?`)
    .get(username, hashRecoveryCode(code))
  if (!find()) return null
  const hash = await hashPassword(password)
  return tx(db, () => {
    const user = find() // checked again: a code works once
    if (!user) return null
    const ended = sessionsOf(db, user.id)
    // A recovery code also replaces a lost authenticator phone.
    db.prepare('UPDATE staff SET pass_hash = ?, must_change = 0, totp_secret = NULL, totp_last_step = 0 WHERE id = ?').run(hash, user.id)
    db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(user.id)
    db.prepare('DELETE FROM recovery_codes WHERE code_hash = ?').run(hashRecoveryCode(code))
    audit(db, user.username, 'password.recovered', {})
    return ended
  })
}
