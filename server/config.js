export function loadConfig(env = process.env) {
  const upiId = (env.UPI_ID || '').trim()
  if (upiId && !/^[\w.\-]{2,}@[a-zA-Z][a-zA-Z0-9]+$/.test(upiId)) {
    throw new Error(`UPI_ID "${upiId}" does not look like a UPI ID (name@bank)`)
  }
  const taxPercent = Number(env.TAX_PERCENT || 0)
  if (!(taxPercent >= 0 && taxPercent <= 50)) throw new Error('TAX_PERCENT must be between 0 and 50')

  const publicOrigin = (env.PUBLIC_ORIGIN || '').replace(/\/$/, '')

  return {
    // Push services ask for a way to contact whoever sends alerts: a web or mailto address.
    pushContact: env.PUSH_CONTACT || (publicOrigin.startsWith('https://') ? publicOrigin : 'https://chaisuttachronicles.com'),
    production: env.NODE_ENV === 'production',
    port: Number(env.PORT || 3000),
    host: env.HOST || '127.0.0.1',
    publicOrigin,
    trustProxy: Number(env.TRUST_PROXY || 0),
    dbPath: env.DB_PATH || 'data/pos.db',
    reportsDir: env.REPORTS_DIR || 'data/reports',
    upiId,
    upiName: env.UPI_NAME || 'Chai Sutta Chronicles',
    upiMcc: /^\d{4}$/.test(env.UPI_MCC || '') ? env.UPI_MCC : '',
    taxPercent,
    expiryMinutes: Number(env.EXPIRY_MINUTES || 15),
    // Requests allowed per IP address. Customers on the cafe Wi-Fi share one address.
    limits: { ordersPer10Min: 60, loginsPer15Min: 20, apiPerMinute: 1200, streamsPerIp: 100 },
  }
}
