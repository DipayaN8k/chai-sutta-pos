// The cashier's "New order" screen: the customer says what they want at the counter, the
// cashier taps it in, the screen shows the token and a payment QR, and once the cashier
// confirms the money it goes to the kitchen like any other order.
import { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { priceOrder } from '../../shared/pricing.js'
import { api, rupees, useLive } from './lib.js'
import { AddonPicker, Sheet, VegMark } from './ui.jsx'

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
      <p className="hand">show this to the customer</p>
      <h3>Token {order.token}</h3>
      <div className="center"><PayQr order={order} /></div>
      <div className="sheet-actions"><button className="btn" onClick={onClose}>Close</button></div>
    </Sheet>
  )
}

export default function Counter({ orders, refresh, actions, onCancel, onError }) {
  const [menu, setMenu] = useState(null)
  const [billing, setBilling] = useState({ taxName: 'GST', taxPercent: 0, charges: [] })
  const [cart, setCart] = useState([])
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)
  const [currentId, setCurrentId] = useState(null) // the order waiting for this customer's payment
  const [sent, setSent] = useState('')
  const [search, setSearch] = useState('')
  const [vegOnly, setVegOnly] = useState(false)
  const [page, setPage] = useState('')
  const [picking, setPicking] = useState(null)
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

  if (!menu) return <div className="empty"><p className="hand">getting the menu…</p></div>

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
      <div className="counter-pay paper">
        <p className="hand">show this to the customer</p>
        <p className="big-token">Token {current.token}</p>
        <div className="counter-pay-grid">
          <PayQr order={current} />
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
            <p className="hint dark">Confirm only after the money shows on the soundbox or the café's UPI app.</p>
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

  const query = search.trim().toLowerCase()
  const pageNames = [...new Set(menu.map(s => s.page))]
  const sections = menu
    .filter(s => !page || s.page === page)
    .map(s => ({ ...s, dishes: s.dishes.filter(d => (!vegOnly || d.veg) && (!query || d.name.toLowerCase().includes(query))) }))
    .filter(s => s.dishes.length)
  const inCart = dishId => cart.filter(l => l.dishId === dishId).reduce((sum, l) => sum + l.qty, 0)

  return (
    <div className="counter">
      <div className="counter-menu">
        {sent && <p className="notice" role="status">{sent}</p>}
        <div className="search-row">
          <input type="search" placeholder="Search the menu…" aria-label="Search dishes" value={search} onChange={e => setSearch(e.target.value)} />
          <button className={`veg-toggle ${vegOnly ? 'on' : ''}`} aria-pressed={vegOnly} onClick={() => setVegOnly(!vegOnly)}>
            <VegMark veg /> Veg
          </button>
        </div>
        <div className="chips">
          <button className={page === '' ? 'on' : ''} onClick={() => setPage('')}>All</button>
          {pageNames.map(p => <button key={p} className={page === p ? 'on' : ''} onClick={() => setPage(p)}>{p}</button>)}
        </div>
        {sections.length === 0 && <div className="empty"><p className="hand">no dish by that name</p></div>}
        {sections.map(s => (
          <section key={s.id} className="paper counter-section">
            <h3 className="label">{s.name}</h3>
            <ul>
              {s.dishes.map(d => {
                const orderable = d.inStock && d.pricePaise !== null
                return (
                  <li key={d.id} className={`dish ${d.inStock ? '' : 'out'}`}>
                    <VegMark veg={d.veg} />
                    <div className="dish-info">
                      <span className="dish-name">{d.name}{d.hot && ' 🔥'}</span>
                      <span className="dish-price">{d.pricePaise === null ? 'No price set' : rupees(d.pricePaise)}</span>
                    </div>
                    {!d.inStock && <span className="soldout">Out of stock</span>}
                    {orderable && (
                      <button className="add" aria-label={`Add ${d.name}`}
                        onClick={() => s.addons.length ? setPicking({ dish: d, addons: s.addons }) : add(d.id)}>
                        Add{inCart(d.id) > 0 && <span className="count">{inCart(d.id)}</span>}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
      </div>

      <aside id="counter-cart" className="counter-cart paper" aria-label="This customer's order">
        <p className="hand">this customer</p>
        {lines.length === 0 && <p className="section-note">Tap Add on what the customer asks for.</p>}
        {lines.map(l => (
          <div key={l.key} className="line">
            <div>
              <span className="dish-name">{l.dish?.name || 'Removed dish'}</span>
              {l.addons.length > 0 && <small>{l.addons.map(a => a.name).join(', ')}</small>}
              {!l.ok && <small className="bad">No longer available. Remove it.</small>}
            </div>
            <div className="stepper">
              <button aria-label="One less" onClick={() => change(l.key, -1)}>−</button>
              <span>{l.qty}</span>
              <button aria-label="One more" onClick={() => change(l.key, 1)}>+</button>
            </div>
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
            {sending ? 'Making the token…' : `Get token and payment QR · ${count} item${count === 1 ? '' : 's'}`}
          </button>
          <button className="link" onClick={() => setCart([])}>Clear</button>
        </>}
      </aside>
      {/* On a phone the order sits below the menu, so this bar takes the cashier to it. */}
      {lines.length > 0 && (
        <button className="cart-bar counter-bar" onClick={() => document.getElementById('counter-cart')?.scrollIntoView({ behavior: 'smooth' })}>
          <span><b>{count}</b> item{count === 1 ? '' : 's'} · {rupees(price.totalPaise)}</span>
          <span>View order ↓</span>
        </button>
      )}
      {picking && <AddonPicker {...picking} onClose={() => setPicking(null)} onAdd={ids => { add(picking.dish.id, ids); setPicking(null) }} />}
    </div>
  )
}
