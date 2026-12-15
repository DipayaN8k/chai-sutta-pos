import { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { priceOrder } from '../../shared/pricing.js'
import { api, beep, rupees, unlockSound, useLive } from './lib.js'
import { Brand, Confirm, Sheet, VegMark, useNow } from './ui.jsx'
import Alerts from './Alerts.jsx'

const ACTIVE = ['awaiting_payment', 'cooking', 'ready']
const CART_KEY = 'csc-cart'

// The handwritten line, caption and photos for each page. The photos are from the
// cafe's website and only illustrate the kind of food. The first one is the large one.
const PAGE_ART = {
  'Chai & Coffee': ['hot and fresh', 'chai, in kulhads', ['drink-kulhads', 'drink-kesar-chai']],
  'Cold Drinks': ['iced, fizzy and thick', 'thick shakes', ['drink-kitkat-shake', 'drink-mojito']],
  'Sandwiches, Wraps & Burgers': ['grilled and stuffed', 'straight off the grill', ['food-sandwich', 'food-sandwich-popcorn']],
  'Pizza & Garlic Bread': ['six inches of cheese', 'fresh from the oven', ['food-pizza-sausage', 'food-pizza-paneer']],
  'Momo & Fried': ['steamed, fried, crispy', 'from the steamer', ['food-steam-momo', 'food-fried-momo', 'food-chicken-strips']],
  'Saucy Starters': ['wok-hot and saucy', 'chilli chicken', ['food-chilli-chicken-dry', 'food-chilli-chicken']],
  'Bao & Pasta': ['soft bao, saucy pasta', 'bao-khao!', ['food-bao', 'food-pasta-alfredo', 'food-bao-2']],
  'Maggi, Wai Wai & Dessert': ['make your own, then something sweet', 'save room', ['food-brownie', 'food-sizzling-brownie']],
}

function PagePhotos({ caption, photos }) {
  const [main, ...rest] = photos
  return (
    <div className="photos">
      <figure>
        <img src={`/img/${main}.jpg`} alt={caption} loading="lazy" decoding="async" />
        <figcaption className="hand">{caption}</figcaption>
      </figure>
      <div className="thumbs">
        {rest.map(name => <img key={name} src={`/img/${name}.jpg`} alt="" loading="lazy" decoding="async" />)}
      </div>
    </div>
  )
}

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
        setView('orders')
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
      await api('/orders', { method: 'POST', body: { note, items: cart.map(({ dishId, addonIds, qty }) => ({ dishId, addonIds, qty })) } })
      setCart([])
      setView('orders')
      await refresh()
      window.scrollTo(0, 0)
    } catch (err) {
      setError(err.message)
      refresh()
    }
  }

  const activeCount = orders.filter(o => ACTIVE.includes(o.status)).length
  const show = next => { setView(next); window.scrollTo(0, 0) }

  return (
    <div className="customer" onClick={unlockSound}>
      <header className="topbar">
        <Brand />
        <nav className="seg" aria-label="Sections">
          <button className={view === 'menu' ? 'on' : ''} onClick={() => show('menu')}>Menu</button>
          <button className={view === 'orders' ? 'on' : ''} onClick={() => show('orders')}>
            My orders{activeCount > 0 && <span className="count">{activeCount}</span>}
          </button>
        </nav>
      </header>
      {error && <p className="alert" role="alert">{error}</p>}
      {view === 'menu'
        ? <>
            {!config.ordering.open && <p className="closed-banner" role="status">{config.ordering.message}</p>}
            <Menu menu={menu} cart={cart} onAdd={add} onChange={change} canOrder={config.ordering.open} taxed={config.billing.taxPercent > 0 || config.billing.charges.length > 0} />
            {config.ordering.open && lines.length > 0 &&
              <Cart lines={lines} billing={config.billing} onChange={change} onPlace={placeOrder} />}
          </>
        : <main className="orders">
            {orders.length === 0 && (
              <div className="empty">
                <p className="hand">nothing brewing yet</p>
                <button className="btn sun" onClick={() => show('menu')}>See the menu</button>
              </div>
            )}
            {orders.map(o => <OrderCard key={o.id} order={o} config={config} refresh={refresh} onError={setError} />)}
          </main>}
    </div>
  )
}

function Menu({ menu, cart, onAdd, onChange, canOrder, taxed }) {
  const [search, setSearch] = useState('')
  const [vegOnly, setVegOnly] = useState(false)
  const [picking, setPicking] = useState(null)
  const [current, setCurrent] = useState(0)
  const chips = useRef(null)
  const query = search.trim().toLowerCase()

  const pages = []
  for (const s of menu) {
    const dishes = s.dishes.filter(d => (!vegOnly || d.veg) && (!query || d.name.toLowerCase().includes(query)))
    if (!dishes.length) continue
    if (pages.at(-1)?.name !== s.page) pages.push({ name: s.page, sections: [] })
    pages.at(-1).sections.push({ ...s, dishes })
  }

  // Highlight the page being read in the chip row.
  useEffect(() => {
    const onScroll = () => {
      const anchors = [...document.querySelectorAll('.menu-page')]
      const index = anchors.findLastIndex(el => el.getBoundingClientRect().top < 190)
      setCurrent(Math.max(index, 0))
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  useEffect(() => {
    const row = chips.current
    const chip = row?.children[current]
    if (chip) row.scrollTo({ left: chip.offsetLeft - 16, behavior: 'smooth' })
  }, [current])

  const jump = index => document.querySelectorAll('.menu-page')[index]?.scrollIntoView({ behavior: 'smooth' })

  const inCart = dishId => cart.filter(l => l.dishId === dishId).reduce((sum, l) => sum + l.qty, 0)

  return (
    <main className="menu">
      <div className="tools">
        <div className="search-row">
          <input type="search" placeholder="Search momo, coffee, vada pav…" aria-label="Search dishes" value={search}
            onChange={e => setSearch(e.target.value)} />
          <button className={`veg-toggle ${vegOnly ? 'on' : ''}`} aria-pressed={vegOnly} onClick={() => setVegOnly(!vegOnly)}>
            <VegMark veg /> Veg
          </button>
        </div>
        <div className="chips" ref={chips}>
          {pages.map((p, i) => (
            <button key={p.name} className={i === current ? 'on' : ''} onClick={() => jump(i)}>{p.name}</button>
          ))}
        </div>
      </div>

      {pages.length === 0 && <div className="empty"><p className="hand">no dish by that name</p></div>}
      {pages.map(page => (
        <div key={page.name} className="menu-page paper">
          <p className="hand">{PAGE_ART[page.name]?.[0]}</p>
          <h2>{page.name}</h2>
          {/* Hidden while filtering, so results come first and Veg only shows no meat. */}
          {!query && !vegOnly && PAGE_ART[page.name] && <PagePhotos caption={PAGE_ART[page.name][1]} photos={PAGE_ART[page.name][2]} />}
          {page.sections.map(s => (
            <section key={s.id}>
              <h3 className="label">{s.name}</h3>
              {s.note && <p className="section-note">{s.note}</p>}
              <ul>
                {s.dishes.map(d => {
                  const qty = inCart(d.id)
                  const plain = s.addons.length === 0
                  const orderable = canOrder && d.inStock && d.pricePaise !== null
                  return (
                    <li key={d.id} className={`dish ${d.inStock ? '' : 'out'}`}>
                      <VegMark veg={d.veg} />
                      <div className="dish-info">
                        <span className="dish-name">{d.name}</span>
                        {(d.hot || d.isNew || d.flag) && (
                          <span className="flags">
                            {d.hot && <span className="flag hot">🔥 Hot</span>}
                            {d.isNew && <span className="flag new">New</span>}
                            {d.flag && <span className={`flag ${d.flag.toLowerCase().replaceAll(' ', '-')}`}>{d.flag}</span>}
                          </span>
                        )}
                        {d.description && <span className="dish-desc">{d.description}</span>}
                        <span className="dish-price">{d.pricePaise === null ? 'Ask at counter' : rupees(d.pricePaise)}</span>
                      </div>
                      {!d.inStock && <span className="soldout">Out of stock</span>}
                      {orderable && plain && qty > 0 && (
                        <div className="stepper">
                          <button aria-label={`One less ${d.name}`} onClick={() => onChange(`${d.id}:`, -1)}>−</button>
                          <span aria-live="polite">{qty}</span>
                          <button aria-label={`One more ${d.name}`} onClick={() => onChange(`${d.id}:`, 1)}>+</button>
                        </div>
                      )}
                      {orderable && !(plain && qty > 0) && (
                        <button className="add" aria-label={`Add ${d.name}`}
                          onClick={() => plain ? onAdd(d.id) : setPicking({ dish: d, addons: s.addons })}>
                          Add{!plain && qty > 0 && <span className="count">{qty}</span>}
                        </button>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      ))}
      {taxed && <p className="fine">Prices are before taxes.</p>}
      {picking && <AddonPicker {...picking} onClose={() => setPicking(null)} onAdd={ids => { onAdd(picking.dish.id, ids); setPicking(null) }} />}
    </main>
  )
}

function AddonPicker({ dish, addons, onAdd, onClose }) {
  const [chosen, setChosen] = useState([])
  const extra = addons.filter(a => chosen.includes(a.id)).reduce((sum, a) => sum + a.pricePaise, 0)
  return (
    <Sheet label={`Add-ons for ${dish.name}`} onClose={onClose}>
      <p className="hand">make it yours</p>
      <h3>{dish.name}</h3>
      {addons.map(a => (
        <label key={a.id} className={`choice ${chosen.includes(a.id) ? 'on' : ''}`}>
          <input type="checkbox" checked={chosen.includes(a.id)}
            onChange={e => setChosen(c => e.target.checked ? [...c, a.id] : c.filter(id => id !== a.id))} />
          {a.name} <span>{a.pricePaise > 0 ? `+${rupees(a.pricePaise)}` : 'Free'}</span>
        </label>
      ))}
      <div className="sheet-actions">
        <button className="btn" onClick={onClose}>Close</button>
        <button className="btn sun" onClick={() => onAdd(chosen)}>Add · {rupees(dish.pricePaise + extra)}</button>
      </div>
    </Sheet>
  )
}

function Cart({ lines, billing, onChange, onPlace }) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)
  const subtotal = lines.reduce((sum, l) => sum + l.unit * l.qty, 0)
  const price = priceOrder(subtotal, billing) // the same rules the server uses
  const count = lines.reduce((sum, l) => sum + l.qty, 0)
  const blocked = lines.some(l => !l.ok)

  return (
    <>
      <button className="cart-bar" onClick={() => setOpen(true)}>
        <span><b>{count}</b> item{count === 1 ? '' : 's'} · {rupees(price.totalPaise)}</span>
        <span>View order →</span>
      </button>
      {open && (
        <Sheet label="Your order" onClose={() => setOpen(false)}>
          <p className="hand">almost there</p>
          <h3>Your order</h3>
          {lines.map(l => (
            <div key={l.key} className="line">
              <div>
                <span className="dish-name">{l.dish?.name || 'Removed dish'}</span>
                {l.addons.length > 0 && <small>{l.addons.map(a => a.name).join(', ')}</small>}
                {!l.ok && <small className="bad">No longer available. Please remove it.</small>}
              </div>
              <div className="stepper">
                <button aria-label="One less" onClick={() => onChange(l.key, -1)}>−</button>
                <span>{l.qty}</span>
                <button aria-label="One more" onClick={() => onChange(l.key, 1)}>+</button>
              </div>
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
          <div className="sheet-actions">
            <button className="btn" onClick={() => setOpen(false)}>Add more</button>
            <button className="btn sun" disabled={blocked || sending}
              onClick={async () => { setSending(true); await onPlace(note); setSending(false) }}>
              {sending ? 'Placing…' : 'Place order'}
            </button>
          </div>
        </Sheet>
      )}
    </>
  )
}

const HEADLINE = {
  awaiting_payment: ['Pay to start cooking', 'one step left'],
  cooking: ['Your food is being made', 'payment confirmed'],
  ready: ['Ready! Collect it at the counter', 'come and get it'],
  collected: ['Collected. Enjoy!', 'see you again'],
  cancelled: ['This order was cancelled', ''],
  expired: ['This order expired', 'already paid? show it at the counter'],
}
const STEPS = ['Pay', 'Cooking', 'Ready']
const STEP_OF = { awaiting_payment: 0, cooking: 1, ready: 2, collected: 3 }

function OrderCard({ order, config, refresh, onError }) {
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

      {awaiting && <Payment order={order} />}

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

const isAndroid = /android/i.test(navigator.userAgent)
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent)

function Payment({ order }) {
  const [qr, setQr] = useState('')
  const [chosen, setChosen] = useState(order.payChoice)
  const link = order.upi && `upi://pay?${order.upi}`

  useEffect(() => {
    if (link) QRCode.toDataURL(link, { width: 440, margin: 1, color: { dark: '#0f1a12' } }).then(setQr)
  }, [link])

  function choose(choice) {
    setChosen(choice)
    api(`/orders/${order.id}/pay-choice`, { method: 'POST', body: { choice }, keepalive: true }).catch(() => {})
  }

  const googlePay = isAndroid
    ? `intent://pay?${order.upi}#Intent;scheme=upi;package=com.google.android.apps.nbu.paisa.user;end`
    : `gpay://upi/pay?${order.upi}`
  const onPhone = isAndroid || isIos

  return (
    <div className="payment">
      {link && <>
        {qr && (
          <figure className="qr">
            <img src={qr} alt="UPI payment QR code" width="220" height="220" />
            <figcaption>{rupees(order.totalPaise)}{!onPhone && ' · scan with any UPI app'}</figcaption>
          </figure>
        )}
        {onPhone && <>
          <a className="btn sun" href={googlePay} onClick={() => choose('upi')}>Open Google Pay</a>
          <a className="btn" href={link} onClick={() => choose('upi')}>Other UPI app</a>
        </>}
      </>}
      <button className={`btn ${link ? '' : 'sun'}`} aria-pressed={chosen === 'counter'} onClick={() => choose('counter')}>
        Pay at counter
      </button>
      <p className="verify" role="status">
        {chosen === 'counter'
          ? 'Go to the counter, show your token and pay there.'
          : 'After paying, show your payment and token to the person managing orders.'}
      </p>
    </div>
  )
}
