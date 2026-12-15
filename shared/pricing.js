// How a bill is worked out. The server uses this for the real total; the customer's
// cart uses it for the preview, so both always agree. Amounts are in paise (1/100 rupee).

/**
 * billing: { taxPercent, charges: [{ id, name, kind: 'fixed' | 'percent', value, taxable, enabled }] }
 * A fixed charge's value is in rupees; a percent charge is a share of the food total.
 * Tax is worked out on the food total plus any charge marked taxable.
 */
export function priceOrder(subtotalPaise, billing) {
  const charges = (billing.charges || [])
    .filter(c => c.enabled !== false)
    .map(c => ({
      id: c.id,
      name: c.name,
      amountPaise: c.kind === 'percent' ? Math.round(subtotalPaise * c.value / 100) : Math.round(c.value * 100),
      taxable: !!c.taxable,
    }))
    .filter(c => c.amountPaise > 0)
  const chargesPaise = charges.reduce((sum, c) => sum + c.amountPaise, 0)
  const taxBasePaise = subtotalPaise + charges.filter(c => c.taxable).reduce((sum, c) => sum + c.amountPaise, 0)
  const taxPaise = Math.round(taxBasePaise * (billing.taxPercent || 0) / 100)
  return { subtotalPaise, charges, chargesPaise, taxBasePaise, taxPaise, totalPaise: subtotalPaise + chargesPaise + taxPaise }
}

/** The tax as printed: one line, or CGST and SGST halves. The halves always add up to the tax. */
export function taxLines(taxPaise, { taxName, taxPercent, splitGst }) {
  if (!taxPaise) return []
  if (!splitGst) return [{ name: taxName, percent: taxPercent, paise: taxPaise }]
  const half = Math.floor(taxPaise / 2)
  return [
    { name: 'CGST', percent: taxPercent / 2, paise: half },
    { name: 'SGST', percent: taxPercent / 2, paise: taxPaise - half },
  ]
}
