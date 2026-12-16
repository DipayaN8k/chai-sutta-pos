// The cashier's "New order" screen: the customer says what they want at the counter, the
// cashier taps it in, the screen shows the token and a payment QR, and once the cashier
// confirms the money it goes to the kitchen like any other order.
import { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { priceOrder } from '../../shared/pricing.js'
import { api, rupees, useLive } from './lib.js'
import { ShoppingBag, X } from 'lucide-react'
import Catalogue from './Catalogue.jsx'
import { Confirm, Quantity, Sheet } from './ui.jsx'

const OPEN = ['awaiting_payment', 'expired']

/** The UPI QR for an unpaid order, with the amount already filled in. */
export function PayQr({ order, size = 260 }) {
  const [qr, setQr] = useState('')
  useEffect(() => {
    setQr('')
    if (order.upi) QRCode.toDataURL(`upi://pay?${order.upi}`, { width: size * 2, margin: 1, color: { dark: '#0f1a12' } }).then(setQr)
  }, [order.upi, size])
  if (!order.upi) return <p className="pay-chip">UPI is not set up here. Take cash or card.</p>
  return (
    <figure className="qr">
      {qr && <img src={qr} alt={`UPI payment QR code for ${rupees(order.totalPaise)}`} width={size} height={size} />}
      <figcaption>{rupees(order.totalPaise)} · scan with any UPI app</figcaption>
    </figure>
  )
}

/** A sheet that shows the QR for an order already in the Payments list. */
export function QrSheet({ order, onClose }) {
  return (
    <Sheet label="Payment QR" onClose={onClose}>
      <p className="hand">Show this to the customer</p>
      <h3>Token {order.token}</h3>
      <div className="center"><PayQr order={order} /></div>
      <div className="sheet-actions"><button className="btn" onClick={onClose}>Close</button></div>
    </Sheet>
  )
}

export default function Counter({ orders, refresh, actions, onCancel, onError, draft }) {
  const [menu, setMenu] = useState(null)
  const [billing, setBilling] = useState({ taxName: 'GST', taxPercent: 0, charges: [] })
  const { cart, setCart, note, setNote } = draft
  const [sending, setSending] = useState(false)
  const [currentId, setCurrentId] = useState(null) // the order waiting for this customer's payment
  const [sent, setSent] = useState('')
  const [review, setReview] = useState(false)
  const [confirm, setConfirm] = useState(null)
  const lastCart = useRef({ cart: [], note: '' })

  useLive('/api/events', () => api('/menu').then(setMenu, onError))
  useEffect(() => { api('/config').then(c => setBilling(c.billing), onError) }, [])

  const current = orders.find(o => o.id === currentId)
  // Once the order is paid (or cancelled somewhere else) the screen is ready for the next customer.
  useEffect(() => {
    if (currentId && current && !OPEN.includes(current.status)) {
      setSent(current.status === 'cancelled' ? '' : `Token ${current.token} is in the kitchen.`)
      setCurrentId(null)
    }
  }, [current?.status, currentId])

  if (!menu) return <div className="empty"><p className="hand">Loading menu…</p></div>

  const dishes = new Map(menu.flatMap(s => s.dishes.map(d => [d.id, { ...d, section: s }])))
  const lines = cart.map(line => {
    const dish = dishes.get(line.dishId)
    const addons = dish ? line.addonIds.map(id => dish.section.addons.find(a => a.id === id)) : []
    const ok = !!dish && dish.inStock && dish.pricePaise !== null && addons.every(Boolean)
    const unit = ok ? dish.pricePaise + addons.reduce((sum, a) => sum + a.pricePaise, 0) : 0
    return { ...line, dish, addons: addons.filter(Boolean), ok, unit }
  })
  const subtotal = lines.reduce((sum, l) => sum + l.unit * l.qty, 0)
  const price = priceOrder(subtotal, billing) // the same rules the server uses
  const count = lines.reduce((sum, l) => sum + l.qty, 0)

  function add(dishId, addonIds = []) {
    const key = `${dishId}:${[...addonIds].sort().join(',')}`
    setSent('')
    setCart(c => c.some(l => l.key === key)
      ? c.map(l => l.key === key ? { ...l, qty: Math.min(l.qty + 1, 20) } : l)
      : [...c, { key, dishId, addonIds, qty: 1 }])
  }
  const change = (key, delta) => setCart(c => c
    .map(l => l.key === key ? { ...l, qty: Math.min(l.qty + delta, 20) } : l)
    .filter(l => l.qty > 0))

  async function place() {
    setReview(false)
    setSending(true)
    try {
      const { id } = await api('/staff/counter-orders', {
        method: 'POST', body: { note, items: cart.map(({ dishId, addonIds, qty }) => ({ dishId, addonIds, qty })) },
      })
      lastCart.current = { cart, note }
      setCart([])
      setNote('')
      await refresh()
      setCurrentId(id)
      window.scrollTo(0, 0) // so the token is the first thing on screen
    } catch (err) {
      onError(err)
    }
    setSending(false)
  }

  // Wrong order: cancel the unpaid one and bring its items back to edit.
  async function change_() {
    if (await onCancel(current)) {
      setCart(lastCart.current.cart)
      setNote(lastCart.current.note)
      setCurrentId(null)
    }
  }

  if (current) {
    return (
      <div className={`counter-pay paper${current.upi ? '' : ' no-qr'}`}>
        <p className="hand">Show this to the customer</p>
        <p className="big-token">Token {current.token}</p>
        <div className="counter-pay-grid">
          {current.upi && <PayQr order={current} />}
          <div>
            <ul className="counter-lines">
              {current.items.map((i, n) => (
                <li key={n}><b>{i.qty}×</b><span>{i.name}{i.addons.length > 0 && <small>{i.addons.join(', ')}</small>}</span><em>{rupees(i.unitPaise * i.qty)}</em></li>
              ))}
            </ul>
            <dl className="bill">
              <div><dt>Subtotal</dt><dd>{rupees(current.subtotalPaise)}</dd></div>
              {current.charges.map(ch => <div key={ch.name}><dt>{ch.name}</dt><dd>{rupees(ch.amountPaise)}</dd></div>)}
              {current.taxPaise > 0 && <div><dt>Tax ({+current.taxPercent.toFixed(2)}%)</dt><dd>{rupees(current.taxPaise)}</dd></div>}
              <div className="grand"><dt>To pay</dt><dd>{rupees(current.totalPaise)}</dd></div>
            </dl>
            {current.status === 'expired' && <p className="alert">This order timed out. You can still confirm it if the customer has paid.</p>}
            <p className="hint dark">For UPI, verify the payment on the café’s app or soundbox first.</p>
            <div className="ticket-actions">{actions(current, { qr: false })}</div>
            <div className="split">
              <button className="btn" onClick={change_}>Change order</button>
              <button className="btn" onClick={() => { setSent(`Token ${current.token} is waiting in Payments.`); setCurrentId(null) }}>Next customer</button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  const summary = (
    <div className="summary">
      <div className="sheet-title">
        <h3><ShoppingBag size={20} />Current order</h3>
        {count > 0 && <span className="count">{count}</span>}
        {review && <button className="icon-btn" aria-label="Close order" onClick={() => setReview(false)}><X /></button>}
      </div>
      {!count && <div className="empty">
        <ShoppingBag size={38} />
        <strong>No items yet</strong>
        <p>Tap Add next to a menu item to start an order.</p>
      </div>}
      {lines.map(l => (
        <div key={l.key} className="line">
          <div>
            <span className="dish-name">{l.dish?.name || 'Removed dish'}</span>
            {l.addons.length > 0 && <small>{l.addons.map(a => a.name).join(', ')}</small>}
            {!l.ok && <small className="bad">No longer available. Remove it.</small>}
          </div>
          <Quantity name={l.dish?.name || 'item'} qty={l.qty} onChange={delta => change(l.key, delta)} />
          <span className="money">{rupees(l.unit * l.qty)}</span>
        </div>
      ))}
      {lines.length > 0 && <>
        <textarea maxLength={200} placeholder="Note for the kitchen (less sugar, extra spicy…)" aria-label="Note for the kitchen"
          value={note} onChange={e => setNote(e.target.value)} />
        <dl className="bill">
          <div><dt>Subtotal</dt><dd>{rupees(subtotal)}</dd></div>
          {price.charges.map(ch => <div key={ch.id || ch.name}><dt>{ch.name}</dt><dd>{rupees(ch.amountPaise)}</dd></div>)}
          {price.taxPaise > 0 && <div><dt>{billing.taxName} ({+billing.taxPercent.toFixed(2)}%)</dt><dd>{rupees(price.taxPaise)}</dd></div>}
          <div className="grand"><dt>Total</dt><dd>{rupees(price.totalPaise)}</dd></div>
        </dl>
        <button className="btn sun wide" disabled={sending || lines.some(l => !l.ok)} onClick={place}>
          {sending ? 'Creating token…' : 'Continue to payment'}
        </button>
        <button className="link" disabled={sending} onClick={() => setConfirm({
          title: 'Clear this order?', yes: 'Clear order', danger: true,
          onYes: () => { setCart([]); setNote(''); setReview(false) },
        })}>Clear order</button>
      </>}
    </div>
  )
  return (
    <div className="counter">
      <div className="counter-menu">
        {sent && <p className="notice" role="status">{sent}</p>}
        <Catalogue menu={menu} cart={cart} onAdd={add} onChange={change} counter />
      </div>
      <aside className="counter-cart paper" aria-label="Current order">{summary}</aside>
      {count > 0 && <button className="cart-bar counter-bar" onClick={() => setReview(true)}>
        <span>{count} item{count === 1 ? '' : 's'} · {rupees(price.totalPaise)}</span>
        <span>View order →</span>
      </button>}
      {review && <Sheet label="Current order" onClose={() => setReview(false)}>{summary}</Sheet>}
      <Confirm ask={confirm} onClose={() => setConfirm(null)} />
    </div>
  )
}
