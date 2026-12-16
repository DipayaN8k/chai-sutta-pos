import { useEffect, useState } from 'react'
import { Bell } from 'lucide-react'
import { api } from './lib.js'

const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent)

const toBytes = base64url => Uint8Array.from(atob(base64url.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i])

async function subscribe(orderId) {
  await navigator.serviceWorker.register('/sw.js')
  const registration = await navigator.serviceWorker.ready
  const key = toBytes((await api('/push/key')).key)
  let subscription = await registration.pushManager.getSubscription()
  // A subscription made for other server keys would never be delivered.
  if (subscription && !sameBytes(new Uint8Array(subscription.options.applicationServerKey), key)) {
    await subscription.unsubscribe()
    subscription = null
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  await api(`/orders/${orderId}/notify`, { method: 'POST', body: { subscription: subscription.toJSON() } })
}

/** Some browsers never answer when they cannot reach a push service, so give up after a while. */
const within = (promise, ms) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error('timed out')), ms)),
])

/** "Notify me when ready", shown while an order is waiting. */
export default function Alerts({ order }) {
  const [on, setOn] = useState(order.alertOn)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')

  async function turnOn() {
    setBusy(true)
    setProblem('')
    try {
      // Asked first, straight from the tap, as iPhones require.
      if (await Notification.requestPermission() === 'granted') {
        await within(subscribe(order.id), 20_000)
        setOn(true)
      }
    } catch {
      setProblem('Alerts could not be turned on here. Keep this page open.')
    }
    setBusy(false)
  }

  // Someone who already said yes is not asked again for their next order.
  useEffect(() => {
    if (supported && Notification.permission === 'granted' && !order.alertOn) {
      subscribe(order.id).then(() => setOn(true), () => {})
    }
  }, [order.id])

  if (!supported) {
    return (
      <p className="alert-note">
        {isIos
          ? 'For alerts on iPhone with the page closed: tap Share, then Add to Home Screen, and order from there.'
          : 'Keep this page open to get the alert.'}
      </p>
    )
  }
  if (Notification.permission === 'denied') {
    return <p className="alert-note">Alerts are blocked for this site in your browser settings. Keep this page open.</p>
  }
  if (on && Notification.permission === 'granted') {
    return <p className="alert-note on" role="status">We'll alert you when it's ready, even if you close this page.</p>
  }
  return (
    <>
      <button className="btn alert-button" disabled={busy} onClick={turnOn}><Bell size={18} /> Notify me when ready</button>
      {problem && <p className="alert-note" role="alert">{problem}</p>}
    </>
  )
}
