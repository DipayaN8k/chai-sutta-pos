import { useEffect, useRef, useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import { rupees } from './lib.js'

export function Brand({ sub }) {
  return (
    <div className="brand">
      <img className="logo" src="/img/logo.jpg" alt="" width="46" height="46" />
      <span className="brand-words">
        <span className="brand-top">Chai Sutta</span>
        <span className="brand-hand">Chronicles</span>
        {sub && <span className="brand-sub">{sub}</span>}
      </span>
    </div>
  )
}

export function Sheet({ label, onClose, children }) {
  const ref = useRef(null)
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog ref={ref} aria-label={label} onCancel={e => { e.preventDefault(); onClose() }}
      onClick={event => event.target === event.currentTarget && onClose()}>
      <div className="sheet">{children}</div>
    </dialog>
  )
}

export function Quantity({ name, qty, onChange }) {
  return <div className="stepper">
    <button aria-label={`One less ${name}`} onClick={() => onChange(-1)}><Minus size={18} /></button>
    <span aria-live="polite">{qty}</span>
    <button aria-label={`One more ${name}`} disabled={qty >= 20} onClick={() => onChange(1)}><Plus size={18} /></button>
  </div>
}

export function Confirm({ ask, onClose }) {
  if (!ask) return null
  return (
    <Sheet label={ask.title} onClose={onClose}>
      <h3>{ask.title}</h3>
      {ask.text && <p className="confirm-text">{ask.text}</p>}
      <div className="sheet-actions">
        <button className="btn" onClick={onClose}>Go back</button>
        <button className={`btn ${ask.danger ? 'danger' : 'sun'}`} onClick={() => { onClose(); ask.onYes() }}>{ask.yes}</button>
      </div>
    </Sheet>
  )
}

/** Re-renders on a timer so "3 min ago" stays right. */
export function useNow(every = 30_000) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every)
    return () => clearInterval(timer)
  }, [every])
  return now
}

export const VegMark = ({ veg }) => (
  <span className={`vmark ${veg ? 'veg' : 'nonveg'}`} role="img" aria-label={veg ? 'Vegetarian' : 'Non-vegetarian'} />
)

/** Pick add-ons for a dish that has them. Used by the customer menu and the cashier's order screen. */
export function AddonPicker({ dish, addons, onAdd, onClose }) {
  const [chosen, setChosen] = useState([])
  const extra = addons.filter(a => chosen.includes(a.id)).reduce((sum, a) => sum + a.pricePaise, 0)
  return (
    <Sheet label={`Add-ons for ${dish.name}`} onClose={onClose}>
      <p className="hand">Optional extras</p>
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
