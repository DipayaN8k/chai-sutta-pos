import { createApp } from './app.js'
import { loadConfig } from './config.js'
import { openDb } from './db.js'

const config = loadConfig()
const db = openDb(config.dbPath)
const { app } = createApp({ db, config })

app.listen(config.port, config.host, error => {
  if (error) throw error
  console.log(`POS running on http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`)
  if (!config.upiId) console.log('UPI_ID is not set: customers will only be offered "Pay at counter".')
  if (!config.taxPercent) console.log('TAX_PERCENT is 0: no tax is added to bills.')
})
