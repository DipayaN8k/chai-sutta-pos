import { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { api, beep, rupees, unlockSound, useLive } from './lib.js'
import { Banknote, BadgeIndianRupee, ChartColumn, ChefHat, CircleCheck, CirclePlus, Clock, CreditCard, Ellipsis, Eye, EyeOff,
  HandPlatter, LogOut, QrCode, ReceiptText, ShieldCheck, Smartphone, UserRound, UsersRound, Utensils, X } from 'lucide-react'
import { Spark } from './MenuArt.jsx'
import { Brand, Confirm, Sheet, VegMark, useNow } from './ui.jsx'
import { BillingSettings, Bills, ReceiptSheet } from './Billing.jsx'
import SalesDashboard from './SalesDashboard.jsx'
import Counter, { QrSheet } from './Counter.jsx'

export default function Staff() {
  const [me, setMe] = useState(undefined)
  useEffect(() => { api('/staff/me').then(setMe, () => setMe(null)) }, [])

  if (me === undefined) return <div className="splash"><Brand /><p>Loading…</p></div>
  if (me === null) return <Login onLogin={setMe} />
  if (me.mustChange) return <FirstPassword me={me} onDone={() => setMe({ ...me, mustChange: false })} onLogout={() => setMe(null)} />
  return <Dashboard me={me} onLogout={() => setMe(null)} />
}

function Login({ onLogin }) {
  const [error, setError] = useState('')
  const [needCode, setNeedCode] = useState(false)
  const [visible, setVisible] = useState(false)
  const [forgot, setForgot] = useState(false)
  const [notice, setNotice] = useState('')
  async function submit(event) {
    event.preventDefault()
    unlockSound()
    setError('')
    const form = Object.fromEntries(new FormData(event.target))
    try {
      onLogin(await api('/staff/login', { method: 'POST', body: form }))
    } catch (err) {
      if (err.needCode) setNeedCode(true)
      setError(err.message)
    }
  }
  if (forgot) {
    return <Recover onBack={message => { setForgot(false); setNeedCode(false); setError(''); setNotice(message || '') }} />
  }
  return (
    <div className="login-page">
      <div className="sign-in paper">
        <div className="cafe-photo">
          <img src="/img/space-counter.jpg" alt="The counter at Chai Sutta Chronicles" />
          <span>Garia, Kolkata <Spark /></span>
        </div>
        <form className="login" onSubmit={submit}>
          <Brand />
          <h1>Staff login</h1>
          <label>Username <input name="username" autoComplete="username" autoCapitalize="none" required /></label>
          <div className="password">
            <label>Password <input name="password" type={visible ? 'text' : 'password'} autoComplete="current-password" required /></label>
            <button type="button" className="icon-btn" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(!visible)}>
              {visible ? <EyeOff size={20} /> : <Eye size={20} />}
            </button>
          </div>
          {needCode && <label>6-digit code <input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus required /></label>}
          {notice && <p className="notice" role="status">{notice}</p>}
          {error && <p className="alert" role="alert">{error}</p>}
          <button className="btn sun">Log in</button>
          <button type="button" className="link" onClick={() => setForgot(true)}>Forgot your password?</button>
        </form>
      </div>
    </div>
  )
}

/** Two boxes for a new password, so a typing mistake is caught before saving. */
function NewPassword() {
  return <>
    <label>New password (at least 10 characters) <input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={200} required /></label>
    <label>Type it again <input name="repeat" type="password" autoComplete="new-password" minLength={10} maxLength={200} required /></label>
  </>
}

function Recover({ onBack }) {
  const [error, setError] = useState('')
  async function submit(event) {
    event.preventDefault()
    setError('')
    const { repeat, ...body } = Object.fromEntries(new FormData(event.target))
    if (body.password !== repeat) return setError('The two passwords do not match')
    try {
      await api('/staff/recover', { method: 'POST', body })
      onBack('Password changed. Log in with the new one.')
    } catch (err) {
      setError(err.message)
    }
  }
  return (
    <div className="login-page">
      <form className="login paper" onSubmit={submit}>
        <h1>Reset password</h1>
        <p className="section-note">Managers and kitchen staff: ask the owner for a new password. The owner can use a recovery code here.</p>
        <label>Username <input name="username" autoComplete="username" required /></label>
        <label>Recovery code <input name="code" autoComplete="off" spellCheck="false" placeholder="XXXX-XXXX-XXXX-XXXX" maxLength={40} required /></label>
        <NewPassword />
        {error && <p className="alert" role="alert">{error}</p>}
        <button className="btn sun">Set new password</button>
        <button type="button" className="link" onClick={() => onBack()}>Back to login</button>
      </form>
    </div>
  )
}

function ChangePassword({ currentLabel = 'Current password', onDone, children }) {
  const [error, setError] = useState('')
  async function submit(event) {
    event.preventDefault()
    setError('')
    const form = event.target
    const data = Object.fromEntries(new FormData(form))
    if (data.password !== data.repeat) return setError('The two passwords do not match')
    try {
      await api('/staff/password', { method: 'POST', body: { current: data.current, next: data.password } })
      form.reset()
      onDone()
    } catch (err) {
      setError(err.message)
    }
  }
  return (
    <form className="login paper" onSubmit={submit}>
      {children}
      <label>{currentLabel} <input name="current" type="password" autoComplete="current-password" required /></label>
      <NewPassword />
      {error && <p className="alert" role="alert">{error}</p>}
      <button className="btn sun">Save password</button>
    </form>
  )
}

function FirstPassword({ me, onDone, onLogout }) {
  return (
    <div className="login-page">
      <div>
        <ChangePassword currentLabel="Temporary password" onDone={onDone}>
          <p className="hand">welcome, {me.username}</p>
          <h1>Choose your password</h1>
          <p className="section-note">The owner gave you a temporary one. Pick your own to continue.</p>
        </ChangePassword>
        <button className="link logout center" onClick={() => api('/staff/logout', { method: 'POST' }).finally(onLogout)}>Log out</button>
      </div>
    </div>
  )
}

function Account({ me }) {
  const [saved, setSaved] = useState(false)
  return (
    <div className="account">
      {saved && <p className="notice" role="status">Password changed. Your other devices were logged out.</p>}
      <ChangePassword onDone={() => setSaved(true)}>
        <h3>Change my password</h3>
      </ChangePassword>
      {me.role === 'owner' && <RecoveryCodes />}
    </div>
  )
}

function RecoveryCodes() {
  const [left, setLeft] = useState(null)
  const [codes, setCodes] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => { api('/staff/recovery-codes').then(r => setLeft(r.left), () => {}) }, [])

  async function generate(event) {
    event.preventDefault()
    setError('')
    const form = event.target
    try {
      const result = await api('/staff/recovery-codes', { method: 'POST', body: Object.fromEntries(new FormData(form)) })
      form.reset()
      setCodes(result.codes)
      setLeft(result.codes.length)
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <form className="login paper" onSubmit={generate}>
      <h3>Recovery codes</h3>
      <p className="section-note">
        Use one if you forget your password. Each works once.{left !== null && ` You have ${left} left.`}
      </p>
      {codes && <>
        <ul className="codes">{codes.map(c => <li key={c}>{c}</li>)}</ul>
        <p className="alert">Write these down or print them now. They are not shown again. Anyone who has one can take over this account.</p>
      </>}
      <label>Current password <input name="current" type="password" autoComplete="current-password" required /></label>
      {error && <p className="alert" role="alert">{error}</p>}
      <button className="btn">{left ? 'Replace with new codes' : 'Create codes'}</button>
    </form>
  )
}

const screens = {
  'New order': CirclePlus, Payments: CreditCard, Kitchen: ChefHat, Ready: HandPlatter,
  Delivered: CircleCheck, Bills: ReceiptText, Menu: Utensils, Dashboard: ChartColumn,
  Billing: BadgeIndianRupee, Hours: Clock, QR: QrCode, Users: UsersRound, Account: UserRound,
}
const navigation = {
  Orders: ['New order', 'Payments', 'Kitchen', 'Ready', 'Delivered', 'Bills'],
  Manage: ['Menu', 'Dashboard', 'Billing', 'Hours', 'QR', 'Users', 'Account'],
}
const labels = { Dashboard: 'Sales', QR: 'Menu QR', Menu: 'Edit menu', Billing: 'Billing settings' }

function StaffNav({ tabs, tab, counts, names, onSelect, onLogout }) {
  const [more, setMore] = useState(false)
  const primary = navigation.Orders.slice(0, 4).filter(t => tabs.includes(t))
  const button = t => {
    const Icon = screens[t]
    return (
      <button key={t} aria-current={t === tab ? 'page' : undefined} onClick={() => { setMore(false); onSelect(t) }}>
        <Icon size={20} />
        {names[t] || t}
        {counts[t] > 0 && <span className="count">{counts[t]}</span>}
      </button>
    )
  }
  const links = <>
    {Object.entries(navigation).map(([group, entries]) => (
      <div className="nav-group" key={group}>
        <h2>{group}</h2>
        {entries.filter(t => tabs.includes(t)).map(button)}
      </div>
    ))}
    <button className="logout" onClick={onLogout}><LogOut size={18} />Log out</button>
  </>
  return <>
    <nav className="staff-nav" aria-label="Staff screens"><Brand />{links}</nav>
    <nav className="mobile-nav" aria-label="Staff screens">
      {primary.map(button)}
      <button aria-current={!primary.includes(tab) ? 'page' : undefined} onClick={() => setMore(true)}>
        <Ellipsis size={20} />More
      </button>
    </nav>
    {more && <Sheet label="Staff screens" onClose={() => setMore(false)}>
      <div className="sheet-title"><Brand />
        <button className="icon-btn" aria-label="Close navigation" onClick={() => setMore(false)}><X /></button>
      </div>
      <nav className="all-links">{links}</nav>
    </Sheet>}
  </>
}

function Dashboard({ me, onLogout }) {
  // The server enforces these; the screen only shows what each role can use.
  const manager = me.role === 'owner' || me.role === 'manager'
  const cashier = me.role === 'cashier'
  const cooks = manager || me.role === 'kitchen'
  const tabs = manager ? ['Payments', 'New order', 'Kitchen', 'Ready', 'Delivered', 'Bills', 'Menu', 'Dashboard', 'Billing', 'Hours', 'QR']
    : cashier ? ['New order', 'Payments', 'Kitchen', 'Ready', 'Delivered', 'Bills'] : ['Kitchen', 'Delivered']
  // The kitchen calls the list of finished orders "Ready for Pickup"; the cashier's Delivered means handed over.
  const names = me.role === 'kitchen' ? { ...labels, Delivered: 'Ready for Pickup' } : labels
  if (me.role === 'owner') tabs.push('Users')
  tabs.push('Account')
  // Keep unfinished orders when the cashier briefly checks another screen.
  const [cart, setCart] = useState([])
  const [note, setNote] = useState('')
  const [tab, setTab] = useState(tabs[0])
  const [orders, setOrders] = useState([])
  const [error, setError] = useState('')
  const [ask, setAsk] = useState(null)
  const [receipt, setReceipt] = useState(null) // the order whose bill is open
  const [qrOrder, setQrOrder] = useState(null) // the order whose payment QR is open
  const canBill = manager || cashier
  const seen = useRef(null)

  function handle(err) {
    if (err.status === 401) onLogout()
    else setError(err.message)
  }

  async function refresh() {
    try {
      const next = await api('/staff/orders')
      setOrders(next)
      // Beep for new work: payments and pickups for the cashier, payments for the manager,
      // orders to cook for the kitchen.
      const watched = cashier ? ['awaiting_payment', 'ready'] : manager ? ['awaiting_payment'] : ['cooking']
      // An order this person just typed in at the counter is not news to them.
      const ids = next.filter(o => watched.includes(o.status) && o.source !== 'counter').map(o => `${o.id}:${o.status}`)
      if (seen.current && ids.some(id => !seen.current.has(id))) beep()
      seen.current = new Set(ids)
    } catch (err) {
      handle(err)
    }
  }
  useLive('/api/staff/events', refresh)

  async function move(order, action, body) {
    setError('')
    let done = true
    try {
      await api(`/staff/orders/${order.id}/${action}`, { method: 'POST', body })
    } catch (err) {
      done = false
      handle(err)
    }
    refresh()
    return done
  }

  const by = status => orders.filter(o => o.status === status)
  const counts = { Payments: by('awaiting_payment').length, Kitchen: by('cooking').length, Ready: by('ready').length }

  const enable = (order, method) => setAsk({
    title: `Received ${rupees(order.totalPaise)} by ${method === 'upi' ? 'UPI' : method}?`,
    text: `Token ${order.token} goes to the kitchen as soon as you confirm.`,
    yes: 'Yes, start cooking',
    // Once payment is confirmed the bill is ready to print.
    onYes: async () => { if (await move(order, 'enable', { method }) && canBill) setReceipt(order.id) },
  })
  const markReady = order => setAsk({
    title: `Token ${order.token} is ready?`,
    text: 'The customer is told to collect it, and the cashier sees it under Ready.',
    yes: 'Yes, it is ready',
    onYes: () => move(order, 'ready'),
  })
  const cancel = order => setAsk({
    title: `Cancel token ${order.token}?`,
    text: order.status === 'awaiting_payment' ? '' : 'This order is already paid. Cancelling does not refund the money.',
    yes: 'Cancel order',
    danger: true,
    onYes: () => move(order, 'cancel'),
  })

  // Cancelling an unpaid order the cashier is changing: no need to ask again.
  const cancelNow = order => move(order, 'cancel')

  const paymentActions = (order, { qr = true } = {}) => <>
    {qr && order.upi && <button className="btn" onClick={() => setQrOrder(order)}>Show payment QR</button>}
    <strong>How did the customer pay?</strong>
    <div className="payment-options">
      <button className="btn" onClick={() => enable(order, 'cash')}><Banknote size={22} />Cash</button>
      <button className="btn" onClick={() => enable(order, 'card')}><CreditCard size={22} />Card</button>
      <button className="btn" onClick={() => enable(order, 'upi')}><Smartphone size={22} />UPI</button>
    </div>
    {order.status === 'awaiting_payment' && <button className="link" onClick={() => cancel(order)}>Cancel order</button>}
  </>

  function select(next) {
    setTab(next)
    setError('')
    window.scrollTo(0, 0)
  }

  return (
    <div className="staff" onClick={unlockSound}>
      <StaffNav tabs={tabs} tab={tab} counts={counts} names={names} onSelect={select}
        onLogout={() => api('/staff/logout', { method: 'POST' }).finally(onLogout)} />
      <main className="board">
        <header className="board-title">
          <h1>{names[tab] || tab}<Spark /></h1>
          <button className="identity" aria-label={`Open account for ${me.username}`} onClick={() => select('Account')}>
            <UserRound size={18} /> <span>{me.username}</span><b>{ROLES[me.role]}</b>
          </button>
        </header>
        {error && <p className="alert" role="alert">{error}</p>}
        {canBill && Object.hasOwn(counts, tab) && (
          <nav className="queue" aria-label="Order queues">
            {Object.entries(counts).map(([name, count]) => {
              const Icon = screens[name]
              return <button key={name} className={name.toLowerCase()} aria-current={tab === name ? 'page' : undefined}
                onClick={() => select(name)}>
                <Icon size={26} /><span>{name === 'Payments' ? 'To pay' : name === 'Kitchen' ? 'Cooking' : 'Ready'}</span>
                <b>{count}</b>
              </button>
            })}
          </nav>
        )}
        {tab === 'Payments' && <>
          <p className="payment-tip"><ShieldCheck size={21} />Check UPI payments on the café’s app or soundbox. Never accept a screenshot.</p>
          <Tickets orders={by('awaiting_payment')} empty="No payments waiting" icon={CreditCard} startOrder={() => select('New order')} showMoney since="createdAt" actions={paymentActions} />
          {by('expired').length > 0 && <>
            <h2>Recently expired</h2>
            <Tickets orders={by('expired')} showMoney since="createdAt" actions={paymentActions} />
          </>}
        </>}
        {tab === 'New order' && <Counter draft={{ cart, setCart, note, setNote }} orders={orders} refresh={refresh} actions={paymentActions} onCancel={cancelNow} onError={handle} />}
        {tab === 'Kitchen' && <Tickets orders={by('cooking')} empty="No orders to cook" icon={ChefHat} since="updatedAt" lateAfter={15} actions={o => <>
          {cooks
            ? <button className="btn sun wide" onClick={() => markReady(o)}>Mark ready</button>
            : <p className="waiting-note">Being cooked</p>}
          {canBill && <button className="btn" onClick={() => setReceipt(o.id)}>Print bill</button>}
          {manager && <button className="link" onClick={() => cancel(o)}>Cancel order</button>}
        </>} />}
        {tab === 'Ready' && <Tickets orders={by('ready')} empty="No orders waiting for pickup" icon={HandPlatter} since="updatedAt" actions={o => <>
          <button className="btn green wide" onClick={() => move(o, 'collected')}>Mark as delivered</button>
          {canBill && <button className="btn" onClick={() => setReceipt(o.id)}>Print bill</button>}
        </>} />}
        {tab === 'Delivered' && <Delivered orders={me.role === 'kitchen' ? orders.filter(o => o.status !== 'cooking') : by('collected')} kitchen={me.role === 'kitchen'} />}
        {tab === 'Bills' && <Bills onError={handle} onPrint={setReceipt} />}
        {tab === 'Billing' && <BillingSettings onError={handle} />}
        {tab === 'Menu' && <MenuManager manager={manager} onError={handle} />}
        {tab === 'Dashboard' && <SalesDashboard onError={handle} />}
        {tab === 'Hours' && <Hours onError={handle} />}
        {tab === 'QR' && <OrderQr />}
        {tab === 'Users' && <Users onError={handle} />}
        {tab === 'Account' && <Account me={me} />}
      </main>
      <Confirm ask={ask} onClose={() => setAsk(null)} />
      {qrOrder && orders.some(o => o.id === qrOrder.id && o.upi) && <QrSheet order={orders.find(o => o.id === qrOrder.id)} onClose={() => setQrOrder(null)} />}
      {receipt && <ReceiptSheet orderId={receipt} onClose={() => setReceipt(null)} onError={handle} />}
    </div>
  )
}

const ROLES = { owner: 'Owner', manager: 'Manager', cashier: 'Cashier', kitchen: 'Kitchen' }

function Users({ onError }) {
  const [users, setUsers] = useState([])
  const [message, setMessage] = useState('')
  const [problem, setProblem] = useState('')
  const [ask, setAsk] = useState(null)
  const [resetting, setResetting] = useState(null)
  const load = () => api('/staff/users').then(setUsers, onError)
  useEffect(() => { load() }, [])

  async function send(path, options, done) {
    setMessage('')
    setProblem('')
    try {
      await api(path, options)
      setMessage(done)
      load()
      return true
    } catch (err) {
      if (err.status === 401) onError(err)
      else setProblem(err.message)
      return false
    }
  }

  async function add(event) {
    event.preventDefault()
    const form = event.target
    const body = Object.fromEntries(new FormData(form))
    if (await send('/staff/users', { method: 'POST', body }, `${body.username} can now log in, and will choose their own password.`)) form.reset()
  }

  async function reset(event, user) {
    event.preventDefault()
    const body = Object.fromEntries(new FormData(event.target))
    if (await send(`/staff/users/${user.id}/password`, { method: 'POST', body }, `Temporary password saved for ${user.username}.`)) setResetting(null)
  }

  const remove = user => setAsk({
    title: `Remove ${user.username}?`,
    text: 'They are logged out at once and can no longer log in.',
    yes: 'Remove user',
    danger: true,
    onYes: () => send(`/staff/users/${user.id}`, { method: 'DELETE' }, `${user.username} was removed.`),
  })

  return (
    <div className="menu-admin">
      {message && <p className="notice" role="status">{message}</p>}
      {problem && <p className="alert" role="alert">{problem}</p>}
      <form className="add-dish paper" onSubmit={add}>
        <label>Username <input name="username" autoComplete="off" minLength={3} maxLength={30} required /></label>
        <label>Temporary password <input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={200} required /></label>
        <label>Role
          <select name="role" defaultValue="kitchen">
            <option value="manager">Manager</option>
            <option value="cashier">Cashier</option>
            <option value="kitchen">Kitchen</option>
          </select>
        </label>
        <button className="btn sun">Add user</button>
      </form>
      <p className="hint">Passwords need at least 10 characters. Cashiers take payments and hand orders over; kitchen staff cook; managers also run the menu, hours and sales figures.</p>
      <section className="paper admin-section">
        <h3 className="label">Who can log in</h3>
        <ul>
          {users.map(u => (
            <li key={u.id} className="admin-dish">
              <span className="dish-name">{u.username} <small className="role">{ROLES[u.role]}</small></span>
              {u.role !== 'owner' && resetting !== u.id && <>
                <button className="link" onClick={() => setResetting(u.id)}>Reset password</button>
                <button className="link" onClick={() => remove(u)}>Remove</button>
              </>}
              {resetting === u.id && (
                <form className="price" onSubmit={e => reset(e, u)}>
                  <input name="password" type="password" autoComplete="new-password" placeholder="Temporary password" aria-label={`Temporary password for ${u.username}`} minLength={10} maxLength={200} required autoFocus />
                  <button className="btn sun small">Save</button>
                  <button type="button" className="link" onClick={() => setResetting(null)}>Cancel</button>
                </form>
              )}
            </li>
          ))}
        </ul>
      </section>
      <Confirm ask={ask} onClose={() => setAsk(null)} />
    </div>
  )
}

/** Handed-over orders, newest first, each with the time it was handed over. */
function Delivered({ orders, kitchen }) {
  // For the kitchen, "delivered" means finished cooking: the moment it tapped Mark ready.
  // For the cashier, manager and owner it means handed over to the customer.
  const at = o => (kitchen ? o.readyAt : o.deliveredAt)
  const list = [...orders].sort((a, b) => at(b) - at(a))
  if (!list.length) return <div className="empty"><p className="hand">{kitchen ? 'nothing finished yet' : 'nothing handed over yet'}</p></div>
  return (
    <>
      <p className="hint">{kitchen ? 'Orders you finished cooking in the last 24 hours, newest first.' : 'Orders handed over in the last 24 hours, newest first.'}</p>
      <ul className="delivered paper">
        {list.map(o => (
          <li key={o.id}>
            <b className="delivered-token">Token {o.token}</b>
            <span className="delivered-items">{o.items.map(i => `${i.qty}× ${i.name}`).join(', ')}</span>
            <span className="delivered-time">{kitchen ? 'Ready for Pickup' : 'Delivered'} at {clockTime(at(o))}</span>
          </li>
        ))}
      </ul>
    </>
  )
}

const clockTime = ms => new Date(ms).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour12: false })

function Tickets({ orders, empty, icon: Icon, startOrder, actions, showMoney, since, lateAfter }) {
  const now = useNow()
  if (!orders.length) return empty ? (
    <div className="empty paper">
      <Icon size={40} /><h3>{empty}</h3>
      {startOrder && <button className="btn sun" onClick={startOrder}><CirclePlus size={19} />New order</button>}
    </div>
  ) : null
  // Newest first, by the time this screen counts from.
  const list = [...orders].sort((a, b) => b[since] - a[since])
  return (
    <div className="tickets">
      {list.map(o => {
        const minutes = Math.max(0, Math.floor((now - o[since]) / 60_000))
        return (
          <article key={o.id} className={`ticket paper ${o.status} ${lateAfter && minutes >= lateAfter ? 'late' : ''}`}>
            <header>
              <span className="ticket-token"><small>Token</small>{o.token}</span>
              <span className="ticket-meta">
                <b>{minutes === 0 ? 'just now' : `${minutes} min`}</b>
                <small>{o.shortId}</small>
              </span>
            </header>
            {o.source === 'counter' && o.status === 'awaiting_payment' && <p className="pay-chip">Entered at the counter by {o.placedBy}</p>}
            {o.payChoice && o.status === 'awaiting_payment' && (
              <p className="pay-chip">{o.payChoice === 'counter' ? 'Paying at counter' : 'Says paying by UPI'}</p>
            )}
            <ul>
              {o.items.map((i, n) => (
                <li key={n}><b>{i.qty}×</b><span>{i.name}{i.addons.length > 0 && <small>{i.addons.join(', ')}</small>}</span></li>
              ))}
            </ul>
            {o.note && <p className="kitchen-note">{o.note}</p>}
            {showMoney && <p className="ticket-total">{rupees(o.totalPaise)}</p>}
            <div className="ticket-actions">{actions(o)}</div>
          </article>
        )
      })}
    </div>
  )
}

function MenuManager({ manager, onError }) {
  const [menu, setMenu] = useState([])
  const [search, setSearch] = useState('')
  const [section, setSection] = useState('')
  const [adding, setAdding] = useState(false)
  const [rules, setRules] = useState(null)
  const [bySales, setBySales] = useState(false)
  const load = () => api('/staff/menu').then(setMenu, onError)
  useEffect(() => { load(); api('/staff/menu-rules').then(setRules, onError) }, [])

  async function change(dish, body) {
    try {
      await api(`/staff/dishes/${dish.id}`, { method: 'PATCH', body })
    } catch (err) {
      onError(err)
    }
    load()
  }

  async function add(event) {
    event.preventDefault()
    const form = event.target
    const data = Object.fromEntries(new FormData(form))
    try {
      await api('/staff/dishes', {
        method: 'POST',
        body: {
          sectionId: Number(data.sectionId), name: data.name, price: data.price ? Number(data.price) : null, veg: data.veg === 'on',
          isNew: data.isNew === 'on', newDays: Number(data.newDays) || undefined,
        },
      })
      form.reset()
      setAdding(false)
      load()
    } catch (err) {
      onError(err)
    }
  }

  const query = search.trim().toLowerCase()
  const shown = menu
    .filter(s => !section || String(s.id) === section)
    .map(s => ({ ...s, dishes: s.dishes.filter(d => !query || d.name.toLowerCase().includes(query)) }))
    .map(s => bySales ? { ...s, dishes: [...s.dishes].sort((a, b) => b.sold - a.sold) } : s)
    .filter(s => s.dishes.length)
  const outCount = menu.flatMap(s => s.dishes).filter(d => !d.inStock && !d.removed).length

  return (
    <div className="menu-admin">
      <div className="admin-tools">
        <input type="search" placeholder="Search dishes" aria-label="Search dishes" value={search} onChange={e => setSearch(e.target.value)} />
        <select aria-label="Show section" value={section} onChange={e => setSection(e.target.value)}>
          <option value="">All sections</option>
          {menu.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select aria-label="Order dishes" value={bySales ? 'sales' : 'menu'} onChange={e => setBySales(e.target.value === 'sales')}>
          <option value="menu">Menu order</option>
          <option value="sales">Most sold first</option>
        </select>
        {manager && <button className="btn sun" onClick={() => setAdding(!adding)}>{adding ? 'Close' : '+ Add dish'}</button>}
      </div>
      {rules && <MenuRules rules={rules} onSaved={() => { api('/staff/menu-rules').then(setRules, onError); load() }} onError={onError} />}
      {outCount > 0 && <p className="hint">{outCount} dish{outCount === 1 ? ' is' : 'es are'} out of stock.</p>}
      {adding && (
        <form className="add-dish paper" onSubmit={add}>
          <label>Section
            <select name="sectionId" required defaultValue={section || undefined}>
              {menu.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label>Name <input name="name" maxLength={80} required /></label>
          <label>Price ₹ <input name="price" type="number" min="1" step="1" /></label>
          <label className="check"><input name="veg" type="checkbox" /> Vegetarian</label>
          <label className="check"><input name="isNew" type="checkbox" defaultChecked /> Show as New for</label>
          <label><input name="newDays" type="number" min="1" max="60" step="1" defaultValue={rules?.newDays ?? 14} aria-label="Days to show New" style={{ width: 70 }} /> days</label>
          <button className="btn sun">Add dish</button>
        </form>
      )}
      {shown.map(s => (
        <section key={s.id} className="paper admin-section">
          <h3 className="label">{s.name}</h3>
          <ul>
            {s.dishes.map(d => (
              <li key={d.id} className={`admin-dish ${d.removed ? 'removed' : d.inStock ? '' : 'out'}`}>
                <VegMark veg={d.veg} />
                <span className="dish-name">
                  {d.name}
                  {d.hot && <span className="flag hot">🔥 Hot</span>}
                  {d.isNew && <span className="flag new">New</span>}
                  <small className="sold">{d.sold} sold in {rules?.windowDays ?? 7} days</small>
                </span>
                {manager && !d.removed && (d.isNew
                  ? <button className="link" onClick={() => change(d, { newDays: 0 })}>Clear New</button>
                  : <button className="link" onClick={() => change(d, { newDays: rules?.newDays ?? 14 })}>Mark as New</button>)}
                {manager && !d.removed && <PriceBox dish={d} onSave={price => change(d, { price })} />}
                {!d.removed && (
                  <button className="switch" role="switch" aria-checked={d.inStock} aria-label={`${d.name} available`}
                    onClick={() => change(d, { inStock: !d.inStock })}>
                    <span className="knob" />
                    <span>{d.inStock ? 'Available' : 'Out of stock'}</span>
                  </button>
                )}
                {manager && (
                  <button className="link" onClick={() => change(d, { removed: !d.removed })}>{d.removed ? 'Restore' : 'Remove'}</button>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

/** How "hot" is decided, and how long the New badge lasts. */
function MenuRules({ rules, onSaved, onError }) {
  const [form, setForm] = useState(rules)
  const [message, setMessage] = useState('')
  const [problem, setProblem] = useState('')
  useEffect(() => setForm(rules), [rules])
  const number = key => ({ type: 'number', min: 1, step: 1, value: form[key], required: true, onChange: e => setForm(f => ({ ...f, [key]: Number(e.target.value) })) })

  async function save(event) {
    event.preventDefault()
    setMessage('')
    setProblem('')
    try {
      await api('/staff/menu-rules', { method: 'PUT', body: form })
      setMessage('Saved.')
      onSaved()
    } catch (err) {
      if (err.status === 401) onError(err)
      else setProblem(err.message)
    }
  }

  return (
    <details className="paper rules">
      <summary>Hot items and New badge rules</summary>
      <form onSubmit={save}>
        <label className="check"><input type="checkbox" checked={form.hotEnabled} onChange={e => setForm(f => ({ ...f, hotEnabled: e.target.checked }))} /> Show the best sellers of each category first, marked Hot</label>
        <div className="fields">
          <label>Count the last (days) <input {...number('windowDays')} max={30} /></label>
          <label>Hot after at least (sold) <input {...number('minSold')} max={1000} /></label>
          <label>Hot dishes per category <input {...number('perSection')} max={10} /></label>
          <label>New badge lasts (days) <input {...number('newDays')} max={60} /></label>
        </div>
        {message && <p className="notice" role="status">{message}</p>}
        {problem && <p className="alert" role="alert">{problem}</p>}
        <button className="btn sun small">Save rules</button>
      </form>
    </details>
  )
}

function PriceBox({ dish, onSave }) {
  const current = dish.pricePaise === null ? '' : String(dish.pricePaise / 100)
  const [value, setValue] = useState(current)
  useEffect(() => setValue(current), [current])
  return (
    <form className="price" onSubmit={e => { e.preventDefault(); onSave(value === '' ? null : Number(value)) }}>
      <span>₹</span>
      <input type="number" min="1" step="1" value={value} placeholder="—" aria-label={`Price of ${dish.name}`} onChange={e => setValue(e.target.value)} />
      {value !== current && <button className="btn sun small">Save</button>}
    </form>
  )
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const OVERRIDES = [['auto', 'Follow the hours'], ['open', 'Open now'], ['paused', 'Pause ordering']]

function Hours({ onError }) {
  const [saved, setSaved] = useState(null)
  const [draft, setDraft] = useState(null)
  const [message, setMessage] = useState('')
  const load = () => api('/staff/schedule').then(next => {
    setSaved(next)
    setDraft({ hours: next.hours, stockReset: next.stockReset })
  }, onError)
  useEffect(() => { load() }, [])
  if (!draft) return <div className="empty"><p className="hand">checking the clock…</p></div>

  async function send(path, options, done) {
    setMessage('')
    try {
      await api(path, options)
      setMessage(done)
      await load()
    } catch (err) {
      onError(err)
    }
  }
  const setDay = (index, change) => setDraft(d => ({ ...d, hours: d.hours.map((h, i) => i === index ? { ...h, ...change } : h) }))
  const copyMonday = () => setDraft(d => ({ ...d, hours: d.hours.map(() => ({ ...d.hours[0] })) }))

  return (
    <div className="menu-admin">
      {message && <p className="notice" role="status">{message}</p>}
      <section className="paper admin-section">
        <h3 className="label">Right now</h3>
        <p className={`ordering-now ${saved.status.open ? 'on' : ''}`}>
          {saved.status.open ? 'Online ordering is open.' : saved.status.message}
        </p>
        <div className="row start">
          {OVERRIDES.map(([mode, name]) => (
            <button key={mode} className={`btn ${saved.override === mode ? 'sun' : ''}`} aria-pressed={saved.override === mode}
              onClick={() => send('/staff/schedule/override', { method: 'POST', body: { mode } }, 'Saved.')}>{name}</button>
          ))}
        </div>
        <p className="section-note">"Open now" and "Pause" last until midnight. Then the hours below take over again.</p>
      </section>
      <form onSubmit={e => { e.preventDefault(); send('/staff/schedule', { method: 'PUT', body: draft }, 'Hours saved.') }}>
        <section className="paper admin-section">
          <h3 className="label">Opening hours</h3>
          <ul>
            {draft.hours.map((h, i) => (
              <li key={WEEKDAYS[i]} className="admin-dish">
                <span className="dish-name">{WEEKDAYS[i]}</span>
                <label className="check"><input type="checkbox" checked={!h.closed} onChange={e => setDay(i, { closed: !e.target.checked })} /> Open</label>
                <input type="time" aria-label={`${WEEKDAYS[i]} opens`} value={h.open} disabled={h.closed} required onChange={e => setDay(i, { open: e.target.value })} />
                <span>to</span>
                <input type="time" aria-label={`${WEEKDAYS[i]} closes`} value={h.close} disabled={h.closed} required onChange={e => setDay(i, { close: e.target.value })} />
              </li>
            ))}
          </ul>
          <button type="button" className="link" onClick={copyMonday}>Use Monday's hours for every day</button>
          <p className="section-note">A closing time earlier than the opening time runs past midnight.</p>
        </section>
        <section className="paper admin-section">
          <h3 className="label">Morning stock reset</h3>
          <div className="admin-dish">
            <label className="check dish-name">
              <input type="checkbox" checked={draft.stockReset.enabled}
                onChange={e => setDraft(d => ({ ...d, stockReset: { ...d.stockReset, enabled: e.target.checked } }))} />
              Make out-of-stock dishes available again each day
            </label>
            <input type="time" aria-label="Reset time" value={draft.stockReset.time} required
              onChange={e => setDraft(d => ({ ...d, stockReset: { ...d.stockReset, time: e.target.value } }))} />
          </div>
          <p className="section-note">Removed dishes stay removed. To keep a dish off the menu for several days, use Remove on the Menu tab.</p>
        </section>
        <button className="btn sun wide">Save hours</button>
      </form>
    </div>
  )
}

function OrderQr() {
  const [qr, setQr] = useState('')
  const url = window.location.origin
  useEffect(() => { QRCode.toDataURL(url, { width: 640, margin: 1, color: { dark: '#0f1a12' } }).then(setQr) }, [url])
  return (
    <div className="poster paper">
      <img className="logo big" src="/img/logo.jpg" alt="" width="84" height="84" />
      <p className="poster-brand">Chai Sutta <span className="hand">Chronicles</span></p>
      <h2>Scan to order</h2>
      {qr && <img src={qr} alt={`QR code for ${url}`} width="320" height="320" />}
      <p className="hand">order, pay, and we'll call your token</p>
      <p className="fine">{url}</p>
      <button className="btn sun no-print" onClick={() => window.print()}>Print</button>
    </div>
  )
}
