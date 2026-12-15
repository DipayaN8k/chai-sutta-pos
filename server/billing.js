// Billing settings: the tax rate, extra charges such as packaging, and the details printed
// on the receipt. Managers and the owner change them; every order keeps the figures it was
// placed with.
import { randomUUID } from 'node:crypto'
import { audit, tx } from './db.js'
import { fail } from './errors.js'
import { readSetting, writeSetting } from './schedule.js'

export const DEFAULT_BILLING = {
  taxName: 'GST',
  taxPercent: 5,
  splitGst: true, // print the tax as CGST and SGST halves
  charges: [],
  business: { name: 'Chai Sutta Chronicles', address: '', phone: '', gstin: '', fssai: '', footer: 'Thank you! Visit again.' },
}

export function getBilling(db) {
  const saved = readSetting(db, 'billing') || {}
  return {
    ...DEFAULT_BILLING,
    ...saved,
    business: { ...DEFAULT_BILLING.business, ...saved.business },
    charges: saved.charges || [],
  }
}

/** What customers need to see before ordering. */
export function publicBilling(billing) {
  return {
    taxName: billing.taxName,
    taxPercent: billing.taxPercent,
    charges: billing.charges.filter(c => c.enabled).map(({ id, name, kind, value, taxable }) => ({ id, name, kind, value, taxable, enabled: true })),
  }
}

const money = (value, max, what) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > max) fail(400, `${what} must be above 0 and at most ${max}`)
  return Math.round(value * 100) / 100
}

function text(value, max, what, { required = false } = {}) {
  const clean = typeof value === 'string' ? value.trim() : ''
  if (required && !clean) fail(400, `Enter ${what}`)
  if (clean.length > max) fail(400, `${what} can be at most ${max} characters`)
  return clean
}

export function saveBilling(db, staff, body) {
  const { taxName, taxPercent, splitGst, charges, business } = body || {}
  if (typeof taxPercent !== 'number' || !(taxPercent >= 0 && taxPercent <= 50)) fail(400, 'Tax must be between 0 and 50 percent')
  if (!Array.isArray(charges) || charges.length > 10) fail(400, 'At most 10 extra charges')
  const gstin = text(business?.gstin, 15, 'The GSTIN').toUpperCase()
  const fssai = text(business?.fssai, 14, 'The FSSAI number')
  if (gstin && !/^[0-9A-Z]{15}$/.test(gstin)) fail(400, 'A GSTIN has 15 letters and numbers')
  if (fssai && !/^\d{14}$/.test(fssai)) fail(400, 'An FSSAI number has 14 digits')

  const clean = {
    taxName: text(taxName, 12, 'The tax name', { required: true }),
    taxPercent: Math.round(taxPercent * 100) / 100,
    splitGst: splitGst === true,
    charges: charges.map(c => {
      if (!['fixed', 'percent'].includes(c?.kind)) fail(400, 'Choose fixed or percent for each charge')
      return {
        id: /^[\w-]{4,20}$/.test(c.id || '') ? c.id : randomUUID().slice(0, 8),
        name: text(c.name, 40, 'The charge name', { required: true }),
        kind: c.kind,
        value: c.kind === 'percent' ? money(c.value, 100, 'A percent charge') : money(c.value, 10000, 'A charge'),
        taxable: c.taxable === true,
        enabled: c.enabled !== false,
      }
    }),
    business: {
      name: text(business?.name, 60, 'The business name', { required: true }),
      address: text(business?.address, 160, 'The address'),
      phone: text(business?.phone, 30, 'The phone number'),
      gstin,
      fssai,
      footer: text(business?.footer, 100, 'The footer'),
    },
  }
  tx(db, () => {
    writeSetting(db, 'billing', clean)
    audit(db, staff.username, 'billing.save', { taxPercent: clean.taxPercent, charges: clean.charges.length })
  })
}
