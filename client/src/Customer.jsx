import { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { paymentOptions } from './payment.js'
import { priceOrder } from '../../shared/pricing.js'
import { api, beep, rupees, unlockSound, useLive } from './lib.js'
import { Brand, Confirm, Quantity, Sheet, useNow } from './ui.jsx'
import { ArrowLeft, MapPin, QrCode, ReceiptText, ShoppingBag, X } from 'lucide-react'
import Catalogue from './Catalogue.jsx'
import Alerts from './Alerts.jsx'

const ACTIVE = ['awaiting_payment', 'cooking', 'ready']
const CART_KEY = 'csc-cart'

function loadCart() {
  try {
    const cart = JSON.parse(localStorage.getItem(CART_KEY))
    return Array.isArray(cart) ? cart : []
  } catch {
    return []
  }
}

export default function Customer() {
  const [menu, setMenu] = useState(null)
  const [config, setConfig] = useState({ expiryMinutes: 15, ordering: { open: true }, billing: { taxName: 'GST', taxPercent: 0, charges: [] } })
  const [orders, setOrders] = useState([])
  const [cart, setCart] = useState(loadCart)
  const [open, setOpen] = useState(false)
  const [paymentId, setPaymentId] = useState(null)
  const [view, setView] = useState('menu')
  const [error, setError] = useState('')
  const seen = useRef(null)

  async function refresh() {
    try {
      const [nextMenu, nextOrders, nextConfig] = await Promise.all([api('/menu'), api('/orders/mine'), api('/config')])
      setConfig(nextConfig)
      setMenu(nextMenu)
      setOrders(nextOrders)
      // Alert when an order of ours turns ready.
      if (seen.current && nextOrders.some(o => o.status === 'ready' && seen.current[o.id] !== 'ready')) {
        beep()
        setOpen(false)
        setView('orders')
        window.scrollTo(0, 0)
      }
      if (!seen.current && nextOrders.some(o => ACTIVE.includes(o.status))) setView('orders')
      seen.current = Object.fromEntries(nextOrders.map(o => [o.id, o.status]))
    } catch (err) {
      setError(err.message)
    }
  }

  // The stream is tied to the guest cookie, which exists only after the first order.
  useLive(orders.length ? '/api/events?orders' : '/api/events', refresh)
  useEffect(() => { localStorage.setItem(CART_KEY, JSON.stringify(cart)) }, [cart])

  const anyReady = orders.some(o => o.status === 'ready')
  useEffect(() => {
    document.title = anyReady ? '🔔 Order ready!' : 'Chai Sutta Chronicles · Order'
  }, [anyReady])

  // Keep the screen on while food is being made, so the alert is seen.
  const waiting = orders.some(o => o.status === 'cooking')
  useEffect(() => {
    if (!waiting || !navigator.wakeLock) return
    let lock
    const take = () => {
      if (document.visibilityState === 'visible') navigator.wakeLock.request('screen').then(l => { lock = l }, () => {})
    }
    take()
    document.addEventListener('visibilitychange', take)
    return () => {
      document.removeEventListener('visibilitychange', take)
      lock?.release()
    }
  }, [waiting])

  if (!menu) return <div className="splash"><Brand /><p>{error || 'Brewing the menu…'}</p></div>

  const dishes = new Map(menu.flatMap(s => s.dishes.map(d => [d.id, { ...d, section: s }])))
  const lines = cart.map(line => {
    const dish = dishes.get(line.dishId)
    const addons = dish ? line.addonIds.map(id => dish.section.addons.find(a => a.id === id)) : []
    const ok = dish && dish.inStock && dish.pricePaise !== null && addons.every(Boolean)
    const unit = ok ? dish.pricePaise + addons.reduce((sum, a) => sum + a.pricePaise, 0) : 0
    return { ...line, dish, addons: addons.filter(Boolean), ok, unit }
  })

  function add(dishId, addonIds = []) {
    const key = `${dishId}:${[...addonIds].sort().join(',')}`
    setError('')
    setCart(c => c.some(l => l.key === key)
      ? c.map(l => l.key === key ? { ...l, qty: Math.min(l.qty + 1, 20) } : l)
      : [...c, { key, dishId, addonIds, qty: 1 }])
  }
  const change = (key, delta) => setCart(c => c
    .map(l => l.key === key ? { ...l, qty: Math.min(l.qty + delta, 20) } : l)
    .filter(l => l.qty > 0))

  async function placeOrder(note) {
    unlockSound()
    setError('')
    try {
      const { id } = await api('/orders', { method: 'POST', body: { note, items: cart.map(({ dishId, addonIds, qty }) => ({ dishId, addonIds, qty })) } })
      setOpen(false)
      setCart([])
      setPaymentId(id)
      setView('orders')
      await refresh()
      window.scrollTo(0, 0)
    } catch (err) {
      setError(err.message)
      refresh()
    }
  }

  const activeCount = orders.filter(o => ACTIVE.includes(o.status)).length
  const count = lines.reduce((n, line) => n + line.qty, 0)
  const show = next => { setView(next); window.scrollTo(0, 0) }
  const ordering = config.ordering.open
  const { taxPercent, taxName, charges } = config.billing
  const extras = [
    taxPercent > 0 && `${+taxPercent.toFixed(2)}% ${taxName}`,
    charges.some(ch => ch.enabled !== false && ch.value > 0) && 'fees',
  ].filter(Boolean).join(' + ')

  return (
    <div className="customer" onClick={unlockSound}>
      <header className="store-header">
        <div className="wrap">
          <Brand />
          <nav aria-label="Order navigation">
            {view === 'menu'
              ? <button className="my-orders" onClick={() => show('orders')}>
                  <ReceiptText size={20} /> <span>My orders</span>{activeCount > 0 && <b className="count">{activeCount}</b>}
                </button>
              : <button className="my-orders" onClick={() => show('menu')}><ArrowLeft size={20} /> Menu</button>}
            <button className="btn cart-button" aria-label={`Cart, ${count} ${count === 1 ? 'item' : 'items'}`} onClick={() => { setView('menu'); setOpen(true) }}>
              <ShoppingBag size={19} /> <span>Cart</span> <b className="count">{count}</b>
            </button>
          </nav>
        </div>
      </header>
      {error && !open && <p className="alert" role="alert">{error}</p>}
      {view === 'menu'
        ? <main className="storefront">
            <section className="hero">
              <div className="wrap">
                <div className="hero-copy">
                  <p className="location"><MapPin size={16} /> Garia, Kolkata</p>
                  <h1>Takeaway <em>Menu
                    <svg viewBox="0 0 200 20" fill="currentColor" aria-hidden="true">
                      <path d="M1 14Q87 -4 196 7Q200 10 195 11Q85 6 6 19Z" />
                      <path d="M26 18Q87 9 154 13Q157 14 152 15Q88 13 30 20Z" />
                    </svg>
                  </em></h1>
                  <p className="pickup">Order here and pick up at the counter.</p>
                </div>
                <img className="hero-scene" src="/img/kolkata-chai.webp" fetchPriority="high"
                  alt="A steaming clay cup of chai and biscuits beside a yellow Kolkata taxi and Howrah Bridge" />
              </div>
            </section>
            <div className="wrap">
              {!ordering && <p className="closed-banner" role="status">{config.ordering.message}</p>}
              <Catalogue menu={menu} cart={cart} onAdd={add} onChange={change} canOrder={ordering}
                extras={extras} />
              <p className="fine">Images are illustrative. Final totals are shown in your cart.</p>
            </div>
            <Cart lines={lines} billing={config.billing} onChange={change} onPlace={placeOrder}
              open={open} setOpen={setOpen} error={error} ordering={config.ordering} />
          </main>
        : <main className="orders">
            <h1>My orders</h1>
            {orders.length === 0 && (
              <div className="empty paper">
                <ReceiptText size={36} />
                <h3>No orders yet</h3>
                <button className="btn sun" onClick={() => show('menu')}>See the menu</button>
              </div>
            )}
            {orders.map(o => <OrderCard key={o.id} order={o} paymentId={paymentId} setPaymentId={setPaymentId} config={config} refresh={refresh} onError={setError} />)}
          </main>}
    </div>
  )
}

function Cart({ lines, billing, onChange, onPlace, open, setOpen, error, ordering }) {
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)
  const subtotal = lines.reduce((sum, l) => sum + l.unit * l.qty, 0)
  const price = priceOrder(subtotal, billing) // the same rules the server uses
  const count = lines.reduce((sum, l) => sum + l.qty, 0)
  const blocked = lines.some(l => !l.ok)

  return (
    <>
      {count > 0 && <button className="cart-bar" onClick={() => setOpen(true)}>
        <span><b>{count}</b> item{count === 1 ? '' : 's'} · {rupees(price.totalPaise)}</span>
        <span>View cart →</span>
      </button>}
      {open && (
        <Sheet label="Your order" onClose={() => setOpen(false)}>
          <div className="sheet-title">
            <h3>Your cart</h3>
            <button className="icon-btn" aria-label="Close cart" onClick={() => setOpen(false)}><X size={22} /></button>
          </div>
          {!count ? <div className="empty"><ShoppingBag size={34} /><h3>Your cart is empty</h3>
            <button className="btn sun" onClick={() => setOpen(false)}>Browse menu</button>
          </div> : <>
            {!ordering.open && <p className="alert">{ordering.message}</p>}
            {lines.map(l => (
              <div key={l.key} className="line">
                <div>
                  <span className="dish-name">{l.dish?.name || 'Removed dish'}</span>
                  {l.addons.length > 0 && <small>{l.addons.map(a => a.name).join(', ')}</small>}
                  {!l.ok && <small className="bad">No longer available. Please remove it.</small>}
                </div>
                <Quantity name={l.dish?.name || 'item'} qty={l.qty} onChange={delta => onChange(l.key, delta)} />
                <span className="money">{rupees(l.unit * l.qty)}</span>
              </div>
            ))}
            <textarea maxLength={200} placeholder="Note for the kitchen (less sugar, extra spicy…)" aria-label="Note for the kitchen"
              value={note} onChange={e => setNote(e.target.value)} />
            <dl className="bill">
              <div><dt>Subtotal</dt><dd>{rupees(subtotal)}</dd></div>
              {price.charges.map(ch => <div key={ch.id || ch.name}><dt>{ch.name}</dt><dd>{rupees(ch.amountPaise)}</dd></div>)}
              {price.taxPaise > 0 && <div><dt>{billing.taxName} ({+billing.taxPercent.toFixed(2)}%)</dt><dd>{rupees(price.taxPaise)}</dd></div>}
              <div className="grand"><dt>Total</dt><dd>{rupees(price.totalPaise)}</dd></div>
            </dl>
            {error && <p className="alert" role="alert">{error}</p>}
            <div className="sheet-actions">
              <button className="btn" onClick={() => setOpen(false)}>Add more</button>
              <button className="btn sun" disabled={blocked || sending || !ordering.open}
                onClick={async () => { setSending(true); await onPlace(note); setSending(false) }}>
                {sending ? 'Placing…' : 'Place order'}
              </button>
            </div>
          </>}
        </Sheet>
      )}
    </>
  )
}

const HEADLINE = {
  awaiting_payment: ['Waiting for payment', ''],
  cooking: ['Your order is in the kitchen', 'Payment received'],
  ready: ['Ready for pickup', 'Show your token at the counter'],
  collected: ['Order collected', ''],
  cancelled: ['This order was cancelled', ''],
  expired: ['This order expired', 'Already paid? Show this token at the counter.'],
}
const STEPS = ['Pay', 'Cooking', 'Ready']
const STEP_OF = { awaiting_payment: 0, cooking: 1, ready: 2, collected: 3 }

function OrderCard({ order, paymentId, setPaymentId, config, refresh, onError }) {
  const [ask, setAsk] = useState(null)
  const now = useNow()
  const awaiting = order.status === 'awaiting_payment'
  const minutesLeft = Math.max(0, Math.ceil((order.createdAt + config.expiryMinutes * 60_000 - now) / 60_000))
  const [headline, line] = HEADLINE[order.status]
  const step = STEP_OF[order.status]

  async function cancel() {
    try {
      await api(`/orders/${order.id}/cancel`, { method: 'POST' })
    } catch (err) {
      onError(err.message)
    }
    refresh()
  }

  return (
    <article className={`slip paper ${order.status}`}>
      <div className="slip-head">
        <p className="slip-label">{awaiting ? 'Temporary token' : 'Token'}</p>
        <p className="token">{order.token}</p>
        {line && <p className="hand">{line}</p>}
        <p className="headline" role="status">{headline}</p>
        {step !== undefined && (
          <ol className="progress">
            {STEPS.map((name, i) => <li key={name} className={i < step ? 'done' : i === step ? 'now' : ''}>{name}</li>)}
          </ol>
        )}
        {(awaiting || order.status === 'cooking') && <Alerts order={order} />}
      </div>

      {awaiting && minutesLeft > 0 && <Payment order={order} demo={config.demoUpi}
        open={paymentId === order.id} setPaymentId={setPaymentId} />}
      {awaiting && !minutesLeft && <p className="verify">Payment window closed. Please check with the cashier.</p>}

      <div className="slip-body">
        <ul>
          {order.items.map((i, n) => (
            <li key={n}>
              <span>{i.qty} × {i.name}{i.addons.length > 0 && <small>{i.addons.join(', ')}</small>}</span>
              <span className="money">{rupees(i.unitPaise * i.qty)}</span>
            </li>
          ))}
        </ul>
        {order.note && <p className="section-note">Note: {order.note}</p>}
        <dl className="bill">
          {order.charges.map(ch => <div key={ch.name}><dt>{ch.name}</dt><dd>{rupees(ch.amountPaise)}</dd></div>)}
          {order.taxPaise > 0 && <div><dt>Tax{order.taxPercent ? ` (${+order.taxPercent.toFixed(2)}%)` : ''}</dt><dd>{rupees(order.taxPaise)}</dd></div>}
          <div className="grand"><dt>Total</dt><dd>{rupees(order.totalPaise)}</dd></div>
        </dl>
        <p className="fine">Order ID {order.shortId}{awaiting && ` · expires in about ${minutesLeft} min`}</p>
        {awaiting && (
          <button className="link" onClick={() => setAsk({
            title: `Cancel token ${order.token}?`, yes: 'Cancel order', danger: true, onYes: cancel,
          })}>Cancel order</button>
        )}
      </div>
      <Confirm ask={ask} onClose={() => setAsk(null)} />
    </article>
  )
}

function Payment({ order, demo, open, setPaymentId }) {
  const [message, setMessage] = useState('')
  const [qr, setQr] = useState(null)
  const [atCounter, setAtCounter] = useState(order.payChoice === 'counter')
  const button = useRef(null)
  const amount = rupees(order.totalPaise)
  const { payload, apps, preview } = paymentOptions(order, demo, navigator.userAgent)
  const [google, paytm, other] = apps

  useEffect(() => {
    if (!open || !payload) return
    let active = true
    QRCode.toDataURL(payload, { width: 440, margin: 4, color: { dark: '#102f24' } })
      .then(src => { if (active) setQr({ payload, src }) })
      .catch(() => { if (active) setQr({ payload, src: null }) })
    return () => { active = false }
  }, [open, payload])

  function choose(choice) {
    api(`/orders/${order.id}/pay-choice`, { method: 'POST', body: { choice }, keepalive: true })
      .catch(() => setMessage('Please tell the cashier how you are paying.'))
  }

  function close() {
    setPaymentId(null)
    setMessage('')
    button.current?.closest('article')?.scrollIntoView({ block: 'start' })
  }

  function appButton(app, label, className) {
    if (app.href) return <a className={className} href={app.href} onClick={() => {
      choose('upi')
      setMessage('If your app didn’t open, scan the QR with another phone.')
    }}>{label}</a>
    return <button className={className} onClick={() => setMessage(preview
      ? `Demo · ${app === other ? 'Your UPI app' : app.name} would open with ${amount} payable to Chai Sutta Chronicles. No money will be sent.`
      : 'Open this order on your phone or scan the QR with your UPI app.')}>{label}</button>
  }

  return (
    <div className="payment">
      {payload && <button ref={button} className="btn sun" aria-haspopup="dialog" onClick={() => setPaymentId(order.id)}>
        <QrCode size={20} /> Show QR & pay {amount}
      </button>}
      <p className="verify">
        {atCounter || !payload ? 'Show this token to the cashier to pay.'
          : 'Already paid? Show this token and your UPI payment receipt at the counter.'}
      </p>
      {open && payload && <Sheet label="Pay for your order" onClose={close}>
        <div className="counter-code">
          <button className="icon-btn" aria-label="Close payment QR" onClick={close}><X /></button>
          <img src="/img/logo.jpg" width="44" height="44" alt="" />
          <h3>Chai Sutta Chronicles</h3>
          <p>Token {order.token} · Total due</p>
          <strong>{amount}</strong>
          {preview && <b>Demo QR · No real payment</b>}
          {qr?.payload !== payload ? <p>Preparing QR…</p> : qr.src
            ? <img className="scan-code" src={qr.src} width="204" height="204" alt={preview ? 'Demo QR code' : 'UPI payment QR code'} />
            : <p role="alert">QR unavailable. Please pay the cashier directly.</p>}
          <p className="fine">{preview ? 'Scan with your camera to preview the order.' : 'Scan with any UPI app or pay on this phone.'}</p>
          {appButton(other, `Pay ${amount} with my UPI app`, 'btn sun wide')}
          <div className="upi-apps">
            {appButton(google, 'GPay', 'btn')}
            {appButton(paytm, 'Paytm', 'btn')}
          </div>
          {message && <p className="upi-feedback" role="status">{message}</p>}
          <p className="verify">After paying, show your UPI receipt and token {order.token} at the counter.</p>
          <div className="counter-actions">
            <button className="link" onClick={() => { choose('counter'); setAtCounter(true); close() }}>Pay cash</button>
            <button className="btn" onClick={() => { setAtCounter(false); close() }}>Show token {order.token}</button>
          </div>
        </div>
      </Sheet>}
    </div>
  )
}
