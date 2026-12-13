import { useEffect, useState } from 'react'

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

/** A panel that slides up on phones and sits centred on larger screens. */
export function Sheet({ label, onClose, children }) {
  useEffect(() => {
    const onKey = event => event.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="overlay" onClick={event => event.target === event.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={label}>{children}</div>
    </div>
  )
}

export function Confirm({ ask, onClose }) {
  if (!ask) return null
  return (
    <Sheet label={ask.title} onClose={onClose}>
      <h3>{ask.title}</h3>
      {ask.text && <p className="confirm-text">{ask.text}</p>}
      <div className="sheet-actions">
        <button className="btn" onClick={onClose}>Go back</button>
        <button className={`btn ${ask.danger ? 'danger' : 'sun'}`} autoFocus onClick={() => { onClose(); ask.onYes() }}>{ask.yes}</button>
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
