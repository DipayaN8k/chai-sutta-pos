import test from 'node:test'
import assert from 'node:assert/strict'
import { paymentOptions } from '../client/src/payment.js'
import { upiParams } from '../server/orders.js'

const order = { token: 1, totalPaise: 20790 }
const upi = upiParams({ upiId: 'cafe@testbank', upiName: 'Chai Sutta Chronicles' }, order)

test('demo QR is plain text and cannot request a payment', () => {
  const { payload, apps } = paymentOptions(order, true, 'Android')
  assert.match(payload, /DEMO ONLY - Chai Sutta Chronicles\nToken 1\nINR 207.90/)
  assert.ok(apps.every(app => !app.href))
  assert.equal(paymentOptions(order, false, 'Android').payload, null)
})

test('all mobile app links preserve the same merchant, token and exact total as the QR', () => {
  for (const agent of ['Android', 'iPhone']) {
    const { payload, apps, preview } = paymentOptions({ ...order, upi }, true, agent)
    assert.equal(preview, false)
    assert.equal(payload, 'upi://pay?' + upi)
    assert.equal(apps[2].href, payload)
    assert.ok(apps[0].href.includes(agent === 'Android' ? 'com.google.android.apps.nbu.paisa.user' : 'gpay://upi/pay'))
    assert.ok(apps[1].href.includes(agent === 'Android' ? 'net.one97.paytm' : 'paytmmp://pay'))
    for (const app of apps) assert.equal(new URL(app.href).search.slice(1), upi)
  }
  assert.ok(paymentOptions({ ...order, upi }, false, 'Macintosh').apps.every(app => !app.href))
})
