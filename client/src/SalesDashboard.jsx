// Sales figures for the owner and managers: a day, a week, the last two weeks or a month.
import { useEffect, useState } from 'react'
import { api, rupees } from './lib.js'

const PERIODS = [['day', 'Day', 'day'], ['week', 'Week', 'week'], ['2weeks', 'Last 2 weeks', '2 weeks'], ['month', 'Month', 'month']]
const METHOD = { upi: 'UPI', cash: 'Cash', card: 'Card' }

const dateOf = day => new Date(`${day}T00:00:00Z`)
const show = (day, options) => dateOf(day).toLocaleDateString('en-IN', { timeZone: 'UTC', ...options })
const shortDay = day => show(day, { day: 'numeric', month: 'short' })
const iso = date => date.toISOString().slice(0, 10)
const clock = hour => `${hour % 12 || 12} ${hour < 12 ? 'am' : 'pm'}`

/** Moves the chosen date one period back or forward. */
function step(period, date, direction) {
  const next = dateOf(date)
  if (period === 'month') next.setUTCMonth(next.getUTCMonth() + direction, 1)
  else next.setUTCDate(next.getUTCDate() + direction * { day: 1, week: 7, '2weeks': 14 }[period])
  return iso(next)
}

export default function SalesDashboard({ onError }) {
  const [period, setPeriod] = useState('week')
  const [date, setDate] = useState(null) // null = today
  const [stats, setStats] = useState(null)
  const today = stats?.today || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  const chosen = date || today

  useEffect(() => {
    let current = true
    const load = () => api(`/staff/stats?period=${period}&date=${chosen}`).then(next => current && setStats(next), onError)
    load()
    const timer = setInterval(load, 60_000)
    return () => { current = false; clearInterval(timer) }
  }, [period, chosen])

  const name = PERIODS.find(p => p[0] === period)[2]
  const ready = stats && stats.period === period

  return (
    <div className="today">
      <div className="filter-row">
        <div className="seg" role="group" aria-label="Period">
          {PERIODS.map(([key, label]) => (
            <button key={key} className={period === key ? 'on' : ''} aria-pressed={period === key} onClick={() => setPeriod(key)}>{label}</button>
          ))}
        </div>
        <div className="date-nav">
          <button className="btn small" aria-label={`Previous ${name}`} onClick={() => setDate(step(period, chosen, -1))}>‹</button>
          <input type="date" aria-label="Date" value={chosen} max={today} onChange={e => setDate(e.target.value || null)} />
          <button className="btn small" aria-label={`Next ${name}`} disabled={!ready || stats.to >= today}
            onClick={() => { const next = step(period, chosen, 1); setDate(next >= today ? null : next) }}>›</button>
        </div>
      </div>

      {!ready ? <div className="empty"><p className="hand">adding it up…</p></div> : <Figures stats={stats} name={name} />}
    </div>
  )
}

function Change({ now, before, label }) {
  if (!before) return <small className="change">No sales in the {label} before</small>
  const percent = Math.round((now - before) / before * 100)
  const up = percent >= 0
  return <small className={`change ${up ? 'up' : 'down'}`}>{up ? '▲' : '▼'} {Math.abs(percent)}% on the {label} before</small>
}

function Figures({ stats, name }) {
  const { period, from, to, orders, totalPaise, previous } = stats
  const single = period === 'day'
  const hourly = fillHours(stats.hours)

  return (
    <>
      <p className="hint range">
        {single ? show(from, { weekday: 'long', day: 'numeric', month: 'long' }) : `${shortDay(from)} to ${shortDay(to)}`}
        {stats.today >= from && stats.today < to && ' · still running'}
      </p>
      <div className="stats">
        <div className="stat paper"><span>Takings</span><b>{rupees(totalPaise)}</b><Change now={totalPaise} before={previous.totalPaise} label={name} /></div>
        <div className="stat paper"><span>Paid orders</span><b>{orders}</b><Change now={orders} before={previous.orders} label={name} /></div>
        <div className="stat paper"><span>Average order</span><b>{rupees(orders ? Math.round(totalPaise / orders) : 0)}</b></div>
        <div className="stat paper"><span>Refunds to check</span><b>{rupees(stats.refunds.totalPaise)}</b>
          <small className="change">{stats.refunds.orders} cancelled after payment</small></div>
      </div>

      {orders === 0 ? <div className="empty"><p className="hand">no sales in this period</p></div> : <>
        {!single && (
          <Columns title="Takings by day" bars={stats.days.map(d => ({
            key: d.day, value: d.totalPaise / 100, axis: period === 'week' ? show(d.day, { weekday: 'short' }) : String(dateOf(d.day).getUTCDate()),
            text: `${show(d.day, { weekday: 'short', day: 'numeric', month: 'short' })}: ${rupees(d.totalPaise)}, ${d.orders} order${d.orders === 1 ? '' : 's'}`,
          }))} money />
        )}
        <Columns title={single ? 'Takings by hour' : 'Busiest hours (orders)'} money={single} bars={hourly.map(h => ({
          key: h.hour, value: single ? h.totalPaise / 100 : h.orders, axis: clock(h.hour),
          text: `${clock(h.hour)} to ${clock((h.hour + 1) % 24)}: ${h.orders} order${h.orders === 1 ? '' : 's'}, ${rupees(h.totalPaise)}`,
        }))} />
        <Rows title="Top dishes" rows={stats.dishes.map(d => ({ key: d.name, label: d.name, value: d.qty, text: `${d.qty} sold · ${rupees(d.salesPaise)}` }))} />
        <Rows title="How customers paid" rows={stats.methods.map(m => ({ key: m.method, label: METHOD[m.method], value: m.totalPaise, text: `${rupees(m.totalPaise)} · ${m.orders}` }))} />
        {!single && <DayTable days={stats.days} />}
      </>}
      {stats.unpaid.map(u => <p key={u.status} className="hint">{u.orders} order{u.orders === 1 ? '' : 's'} {u.status} before payment</p>)}

      <p className="download-row">
        <a className="btn sun" href={`/api/staff/reports/download?period=${period}&date=${period === '2weeks' ? to : from}`} download>Download this as a spreadsheet</a>
      </p>
      <SavedFiles />
    </>
  )
}

/** Every hour between the first and last sale, so quiet hours show as gaps. */
function fillHours(hours) {
  if (!hours.length) return []
  const byHour = new Map(hours.map(h => [h.hour, h]))
  const first = hours[0].hour
  return Array.from({ length: hours.at(-1).hour - first + 1 }, (_, i) => byHour.get(first + i) || { hour: first + i, orders: 0, totalPaise: 0 })
}

/** A round number at or above the largest value, so the gridlines read easily. */
function roundUp(value) {
  const unit = 10 ** Math.floor(Math.log10(value || 1))
  return [1, 2, 4, 5, 10].map(n => n * unit).find(n => n >= value) || value
}

function Columns({ title, bars, money }) {
  const [picked, setPicked] = useState(null)
  const largest = Math.max(...bars.map(b => b.value), 1)
  const top = Math.max(roundUp(largest), money ? 10 : 2)
  const tick = v => money ? `₹${v >= 1000 ? `${+(v / 1000).toFixed(1)}k` : +v.toFixed(0)}` : +v.toFixed(1)
  const every = Math.ceil(bars.length / 8) // axis labels that do not collide
  const selected = bars.find(b => b.key === picked)

  return (
    <section className="paper admin-section chart">
      <h3 className="label">{title}</h3>
      <p className="readout" aria-live="polite">{selected ? selected.text : 'Point at or tap a bar for its figures.'}</p>
      <div className="plot">
        <div className="grid" aria-hidden="true">{[1, 0.5, 0].map(f => <span key={f}><i>{tick(top * f)}</i></span>)}</div>
        <div className="columns">
          {bars.map((b, i) => (
            <button key={b.key} className={`column ${picked === b.key ? 'on' : ''}`} aria-label={b.text}
              onMouseEnter={() => setPicked(b.key)} onFocus={() => setPicked(b.key)} onClick={() => setPicked(b.key)}>
              <span className="track"><i style={{ height: `${b.value / top * 100}%` }} /></span>
              <small>{i % every === 0 ? b.axis : ''}</small>
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}

function Rows({ title, rows }) {
  if (!rows.length) return null
  const largest = Math.max(...rows.map(r => r.value), 1)
  return (
    <section className="paper admin-section">
      <h3 className="label">{title}</h3>
      <ul className="bars">
        {rows.map(r => (
          <li key={r.key}>
            <span>{r.label}</span>
            <span className="bar"><i style={{ width: `${r.value / largest * 100}%` }} /></span>
            <b>{r.text}</b>
          </li>
        ))}
      </ul>
    </section>
  )
}

function DayTable({ days }) {
  return (
    <details className="paper day-table">
      <summary>Daily figures as a table</summary>
      <table>
        <thead><tr><th>Date</th><th>Orders</th><th>Takings</th></tr></thead>
        <tbody>
          {days.map(d => <tr key={d.day}><td>{show(d.day, { weekday: 'short', day: 'numeric', month: 'short' })}</td><td>{d.orders}</td><td>{rupees(d.totalPaise)}</td></tr>)}
        </tbody>
      </table>
    </details>
  )
}

function SavedFiles() {
  const [files, setFiles] = useState([])
  useEffect(() => { api('/staff/reports/files').then(setFiles, () => {}) }, [])
  const title = name => name.replace('report-', '').replace('.xlsx', '').replace('_to_', ' to ')
    .replace('2weeks-', 'Last 2 weeks, ').replace('day-', 'Day, ').replace('week-', 'Week, ').replace('month-', 'Month, ')
  return (
    <details className="paper day-table">
      <summary>Reports saved automatically ({files.length})</summary>
      {files.length === 0 && <p className="section-note">Nothing yet. A day's report is saved half an hour after closing.</p>}
      <ul>
        {files.slice(0, 40).map(name => (
          <li key={name} className="admin-dish">
            <span className="dish-name">{title(name)}</span>
            <a className="link" href={`/api/staff/reports/files/${name}`} download>Download</a>
          </li>
        ))}
      </ul>
    </details>
  )
}
