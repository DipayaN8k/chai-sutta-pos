import { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { api, beep, rupees, unlockSound, useLive } from './lib.js'
import { Brand, Confirm, VegMark, useNow } from './ui.jsx'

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
      <form className="login paper" onSubmit={submit}>
        <img className="logo big" src="/img/logo.jpg" alt="Chai Sutta Chronicles" width="84" height="84" />
        <p className="hand">behind the counter</p>
        <h1>Staff login</h1>
        <label>Username <input name="username" autoComplete="username" required /></label>
        <label>Password <input name="password" type="password" autoComplete="current-password" required /></label>
        {needCode && <label>6-digit code <input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus required /></label>}
        {notice && <p className="notice" role="status">{notice}</p>}
        {error && <p className="alert" role="alert">{error}</p>}
        <button className="btn sun">Log in</button>
        <button type="button" className="link" onClick={() => setForgot(true)}>Forgot your password?</button>
      </form>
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

function Dashboard({ me, onLogout }) {
  const manager = me.role !== 'kitchen' // the owner can do everything a manager can
  const tabs = manager ? ['Payments', 'Kitchen', 'Ready', 'Menu', 'Reports', 'Hours', 'QR'] : ['Kitchen', 'Ready', 'Menu']
  if (me.role === 'owner') tabs.push('Users')
  tabs.push('Account')
  const [tab, setTab] = useState(tabs[0])
  const [orders, setOrders] = useState([])
  const [error, setError] = useState('')
  const [ask, setAsk] = useState(null)
  const seen = useRef(null)

  function handle(err) {
    if (err.status === 401) onLogout()
    else setError(err.message)
  }

  async function refresh() {
    try {
      const next = await api('/staff/orders')
      setOrders(next)
      // Beep for new work: unpaid orders for the manager, orders to cook for the kitchen.
      const watched = manager ? 'awaiting_payment' : 'cooking'
      const ids = next.filter(o => o.status === watched).map(o => o.id)
      if (seen.current && ids.some(id => !seen.current.has(id))) beep()
      seen.current = new Set(ids)
    } catch (err) {
      handle(err)
    }
  }
  useLive('/api/staff/events', refresh)

  async function move(order, action, body) {
    setError('')
    try {
      await api(`/staff/orders/${order.id}/${action}`, { method: 'POST', body })
    } catch (err) {
      handle(err)
    }
    refresh()
  }

  const by = status => orders.filter(o => o.status === status)
  const counts = { Payments: by('awaiting_payment').length, Kitchen: by('cooking').length, Ready: by('ready').length }

  const enable = (order, method) => setAsk({
    title: `Received ${rupees(order.totalPaise)} by ${method === 'upi' ? 'UPI' : method}?`,
    text: `Token ${order.token} goes to the kitchen as soon as you confirm.`,
    yes: 'Yes, start cooking',
    onYes: () => move(order, 'enable', { method }),
  })
  const cancel = order => setAsk({
    title: `Cancel token ${order.token}?`,
    text: order.status === 'awaiting_payment' ? '' : 'This order is already paid. Cancelling does not refund the money.',
    yes: 'Cancel order',
    danger: true,
    onYes: () => move(order, 'cancel'),
  })

  const paymentActions = order => <>
    <button className="btn sun wide" onClick={() => enable(order, 'upi')}>Paid by UPI</button>
    <div className="split">
      <button className="btn" onClick={() => enable(order, 'cash')}>Cash</button>
      <button className="btn" onClick={() => enable(order, 'card')}>Card</button>
    </div>
    {order.status === 'awaiting_payment' && <button className="link" onClick={() => cancel(order)}>Cancel order</button>}
  </>

  return (
    <div className="staff" onClick={unlockSound}>
      <header className="topbar">
        <Brand sub={ROLES[me.role]} />
        <nav className="seg" aria-label="Screens">
          {tabs.map(t => (
            <button key={t} className={t === tab ? 'on' : ''} onClick={() => setTab(t)}>
              {t}{counts[t] > 0 && <span className="count">{counts[t]}</span>}
            </button>
          ))}
        </nav>
        <button className="link logout" onClick={() => api('/staff/logout', { method: 'POST' }).finally(onLogout)}>
          Log out {me.username}
        </button>
      </header>
      {error && <p className="alert" role="alert">{error}</p>}

      <main className="board">
        {tab === 'Payments' && <>
          <p className="hint">Check the money on the soundbox or the café's UPI app. Never accept a customer's screenshot.</p>
          <Tickets orders={by('awaiting_payment')} empty="no one waiting to pay" showMoney since="createdAt" actions={paymentActions} />
          {by('expired').length > 0 && <>
            <h2>Recently expired</h2>
            <Tickets orders={by('expired')} showMoney since="createdAt" actions={paymentActions} />
          </>}
        </>}
        {tab === 'Kitchen' && <Tickets orders={by('cooking')} empty="nothing on the stove" since="updatedAt" lateAfter={15} actions={o => <>
          <button className="btn sun wide" onClick={() => move(o, 'ready')}>Mark ready</button>
          {manager && <button className="link" onClick={() => cancel(o)}>Cancel order</button>}
        </>} />}
        {tab === 'Ready' && <Tickets orders={by('ready')} empty="nothing waiting for pickup" since="updatedAt" actions={o =>
          <button className="btn green wide" onClick={() => move(o, 'collected')}>Collected</button>} />}
        {tab === 'Menu' && <MenuManager manager={manager} onError={handle} />}
        {tab === 'Reports' && <Reports onError={handle} />}
        {tab === 'Hours' && <Hours onError={handle} />}
        {tab === 'QR' && <OrderQr />}
        {tab === 'Users' && <Users onError={handle} />}
        {tab === 'Account' && <Account me={me} />}
      </main>
      <Confirm ask={ask} onClose={() => setAsk(null)} />
    </div>
  )
}

const ROLES = { owner: 'Owner', manager: 'Manager', kitchen: 'Kitchen' }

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
            <option value="kitchen">Kitchen</option>
          </select>
        </label>
        <button className="btn sun">Add user</button>
      </form>
      <p className="hint">Passwords need at least 10 characters. Managers take payments and edit the menu; kitchen staff cook and switch stock.</p>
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

function Tickets({ orders, empty, actions, showMoney, since, lateAfter }) {
  const now = useNow()
  if (!orders.length) return empty ? <div className="empty"><p className="hand">{empty}</p></div> : null
  return (
    <div className="tickets">
      {orders.map(o => {
        const minutes = Math.max(0, Math.floor((now - o[since]) / 60_000))
        return (
          <article key={o.id} className={`ticket paper ${o.status} ${lateAfter && minutes >= lateAfter ? 'late' : ''}`}>
            <header>
              <span className="ticket-token">{o.token}</span>
              <span className="ticket-meta">
                <b>{minutes === 0 ? 'just now' : `${minutes} min`}</b>
                <small>{o.shortId}</small>
              </span>
            </header>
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
  const load = () => api('/staff/menu').then(setMenu, onError)
  useEffect(() => { load() }, [])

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
        body: { sectionId: Number(data.sectionId), name: data.name, price: data.price ? Number(data.price) : null, veg: data.veg === 'on' },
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
        {manager && <button className="btn sun" onClick={() => setAdding(!adding)}>{adding ? 'Close' : '+ Add dish'}</button>}
      </div>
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
                <span className="dish-name">{d.name}</span>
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

const METHOD = { upi: 'UPI', cash: 'Cash', card: 'Card' }

const PERIODS = [['day', 'End of day'], ['week', 'Week'], ['2weeks', 'Last 2 weeks'], ['month', 'Month']]

function Downloads({ today, onError }) {
  const [date, setDate] = useState(today)
  const [files, setFiles] = useState([])
  useEffect(() => { api('/staff/reports/files').then(setFiles, onError) }, [])
  return (
    <>
      <section className="paper admin-section download">
        <h3 className="label">Download a spreadsheet</h3>
        <label className="pick">Date <input type="date" value={date} max={today} onChange={e => setDate(e.target.value || today)} /></label>
        <div className="row">
          {PERIODS.map(([key, name]) => (
            <a key={key} className="btn" href={`/api/staff/reports/download?period=${key}&date=${date}`} download>{name}</a>
          ))}
        </div>
        <p className="section-note">Week means Monday to Sunday, and month the whole calendar month, around the date. Last 2 weeks ends on it.</p>
      </section>
      <section className="paper admin-section">
        <h3 className="label">Saved automatically</h3>
        {files.length === 0 && <p className="section-note">Nothing yet. A day's report is saved half an hour after closing.</p>}
        <ul>
          {files.slice(0, 40).map(name => (
            <li key={name} className="admin-dish">
              <span className="dish-name">{name.replace('report-', '').replace('.xlsx', '').replace('_to_', ' to ').replace('2weeks-', 'Last 2 weeks, ').replace('day-', 'Day, ').replace('week-', 'Week, ').replace('month-', 'Month, ')}</span>
              <a className="link" href={`/api/staff/reports/files/${name}`} download>Download</a>
            </li>
          ))}
        </ul>
      </section>
    </>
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

function Reports({ onError }) {
  const [report, setReport] = useState(null)
  useEffect(() => { api('/staff/report').then(setReport, onError) }, [])
  if (!report) return <div className="empty"><p className="hand">adding it up…</p></div>
  const { orders, totalPaise } = report.totals
  const most = Math.max(1, ...report.topDishes.map(d => d.qty))
  return (
    <div className="today">
      <p className="hint">{new Date(`${report.day}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      <div className="stats">
        <div className="stat paper"><span>Takings</span><b>{rupees(totalPaise)}</b></div>
        <div className="stat paper"><span>Paid orders</span><b>{orders}</b></div>
        <div className="stat paper"><span>Average order</span><b>{rupees(orders ? Math.round(totalPaise / orders) : 0)}</b></div>
        {report.byMethod.map(m => (
          <div key={m.method} className="stat paper"><span>{METHOD[m.method]} · {m.orders}</span><b>{rupees(m.totalPaise)}</b></div>
        ))}
      </div>
      {report.topDishes.length > 0 && (
        <section className="paper admin-section">
          <h3 className="label">Most ordered</h3>
          <ul className="bars">
            {report.topDishes.map(d => (
              <li key={d.name}>
                <span>{d.name}</span>
                <span className="bar"><i style={{ width: `${(d.qty / most) * 100}%` }} /></span>
                <b>{d.qty}</b>
              </li>
            ))}
          </ul>
        </section>
      )}
      {report.notPaid.map(n => <p key={n.status} className="hint">{n.orders} {n.status}</p>)}
      <Downloads today={report.day} onError={onError} />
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
