import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronRight, LayoutGrid, Plus, Search, SearchX, X } from 'lucide-react'
import { MenuArt, Spark } from './MenuArt.jsx'
import { rupees } from './lib.js'
import { AddonPicker, Quantity, Sheet, VegMark } from './ui.jsx'

const pictures = {
  'Chai & Coffee': 'drink-kesar-chai',
  'Cold Drinks': 'drink-cold-coffee',
  'Sandwiches, Wraps & Burgers': 'food-sandwich',
  'Pizza & Garlic Bread': 'food-pizza-cheese',
  'Momo & Fried': 'food-steam-momo',
  'Saucy Starters': 'food-chilli-chicken-dry',
  'Bao & Pasta': 'food-bao',
  'Maggi, Wai Wai & Dessert': 'food-brownie',
}

// The current menu has no dietary field on extras, only on the base dishes.
const isVegExtra = extra => extra.veg ?? !['egg', 'chicken'].includes(extra.name.trim().toLowerCase())

function Dish({ dish, addons, qty, canOrder, counter, onAdd, onChange, onPick }) {
  const plain = !addons.length
  const available = canOrder && dish.inStock && dish.pricePaise !== null
  return (
    <li className={`dish${dish.inStock ? '' : ' out'}${qty ? ' selected' : ''}`}>
      <MenuArt name={dish.name} />
      <div className="dish-info">
        <span className="dish-name"><VegMark veg={dish.veg} />{dish.name}</span>
        {(dish.hot || dish.isNew || dish.flag) && (
          <span className="flags">
            {dish.hot && <span className="flag hot">Hot</span>}
            {dish.isNew && <span className="flag new">New</span>}
            {dish.flag && <span className={`flag ${dish.flag.toLowerCase().replaceAll(' ', '-')}`}>{dish.flag}</span>}
          </span>
        )}
        {!counter && dish.description && <span className="dish-desc">{dish.description}</span>}
        <span className="dish-price">
          {dish.pricePaise === null ? (counter ? 'No price set' : 'Ask at counter') : rupees(dish.pricePaise)}
        </span>
      </div>
      {!dish.inStock && <span className="soldout">Sold out</span>}
      {available && (plain && qty > 0
        ? <Quantity name={dish.name} qty={qty} onChange={delta => onChange(`${dish.id}:`, delta)} />
        : <button className="add" aria-label={`Add ${dish.name}`}
            onClick={() => plain ? onAdd(dish.id) : onPick({ dish, addons })}>
            <Plus size={18} /> Add{qty > 0 && <span className="count">{qty}</span>}
          </button>)}
    </li>
  )
}

export default function Catalogue({ menu, cart, onAdd, onChange, canOrder = true, counter = false, extras = '' }) {
  const [search, setSearch] = useState('')
  const [vegOnly, setVegOnly] = useState(false)
  const [picking, setPicking] = useState(null)
  const [showCategories, setShowCategories] = useState(false)
  const [current, setCurrent] = useState(0)
  const tools = useRef(null)
  const results = useRef(null)
  const strip = useRef(null)
  const query = search.trim().toLowerCase()
  const pages = []
  for (const section of menu) {
    const dishes = section.dishes.filter(d => (!vegOnly || d.veg) && d.name.toLowerCase().includes(query))
    if (!dishes.length) continue
    if (pages.at(-1)?.name !== section.page) pages.push({ name: section.page, sections: [], count: 0 })
    const page = pages.at(-1)
    const addons = vegOnly ? section.addons.filter(isVegExtra) : section.addons
    page.sections.push({ ...section, dishes, addons })
    page.count += dishes.length
  }

  // Use the actual height of the sticky controls so headings stay visible at any text size.
  useLayoutEffect(() => {
    const bar = tools.current
    const anchors = [...results.current.children]
    let offset
    const update = () => {
      const active = anchors.findLastIndex(el => el.getBoundingClientRect().top <= offset + 8)
      setCurrent(Math.max(0, active))
    }
    const measure = () => {
      offset = parseFloat(getComputedStyle(bar).top) + bar.offsetHeight + 10
      results.current.style.setProperty('--anchor', offset + 'px')
      update()
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(bar)
    window.addEventListener('scroll', update, { passive: true })
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', update)
    }
  }, [query, vegOnly, menu])

  // Reveal the active category without moving the page or animating the strip.
  useLayoutEffect(() => {
    const row = strip.current
    const item = row?.children[current]
    if (!item || !row.clientWidth) return
    const left = item.offsetLeft
    const right = left + item.offsetWidth
    if (left < row.scrollLeft || right > row.scrollLeft + row.clientWidth) {
      row.scrollLeft = Math.max(0, left - 5)
    }
  }, [current, query, vegOnly])

  function filter(text, veg) {
    if (tools.current.getBoundingClientRect().top <= parseFloat(getComputedStyle(tools.current).top) + 1) {
      results.current.scrollIntoView()
    }
    setSearch(text)
    setVegOnly(veg)
    setCurrent(0)
  }

  function jump(index) {
    setShowCategories(false)
    results.current.children[index]?.scrollIntoView()
    setCurrent(index)
  }

  const categories = (
    <nav className="category-list" aria-label="Menu categories">
      {pages.map((page, index) => (
        <button key={page.name} aria-current={current === index ? 'location' : undefined} onClick={() => jump(index)}>
          <img width="42" height="42" src={`/img/${pictures[page.name] || 'logo'}.jpg`} alt="" />
          <span>{page.name}</span>
          {current === index && <ChevronRight size={18} />}
        </button>
      ))}
    </nav>
  )

  return (
    <div className="catalogue">
      {!counter && <aside className="category-rail">
        <h2><LayoutGrid size={21} /> Categories</h2>
        {categories}
        {!pages.length && <p className="section-note">No matches</p>}
      </aside>}
      <div className="menu-content">
        <div className="tools" ref={tools}>
          <div className="search-box">
            <Search size={20} />
            <input type="search" placeholder="Search the menu" aria-label="Search dishes and drinks"
              value={search} onChange={e => filter(e.target.value, vegOnly)} />
            {search && <button className="icon-btn" aria-label="Clear search" onClick={() => filter('', vegOnly)}><X size={19} /></button>}
          </div>
          <button className="veg-toggle" role="switch" aria-label="Veg only" aria-checked={vegOnly} onClick={() => filter(search, !vegOnly)}>
            <VegMark veg /> Veg only <span className="switch" />
          </button>
          <div className="quick-categories">
            <button className="category-button" disabled={!pages.length} aria-label="All categories" onClick={() => setShowCategories(true)}>
              <LayoutGrid size={19} />
            </button>
            <nav ref={strip} aria-label="Jump to category">
              {pages.map((page, index) => (
                <button key={page.name} aria-current={current === index ? 'location' : undefined} onClick={() => jump(index)}>
                  <img src={`/img/${pictures[page.name] || 'logo'}.jpg`} alt="" width="30" height="30" />
                  {page.name}
                </button>
              ))}
            </nav>
          </div>
        </div>
        <div ref={results} className="results">
          {pages.map(page => (
            <div key={page.name} className="menu-page">
              <div className="menu-section-title">
                <div className="menu-heading">
                  <Spark /><h2>{page.name}</h2><span>{page.count} {page.count === 1 ? 'item' : 'items'}</span>
                </div>
                {extras && page === pages[0] && <small className="price-note">+ {extras}</small>}
              </div>
              {page.sections.map(section => (
                <section key={section.id}>
                  {(page.sections.length > 1 || query || vegOnly) && section.name !== page.name && <h3>{section.name}</h3>}
                  {section.note && <p className="section-note">{section.note}</p>}
                  <ul className="dish-grid">
                    {section.dishes.map(dish => (
                      <Dish key={dish.id} dish={dish} addons={section.addons} counter={counter}
                        qty={cart.reduce((qty, l) => l.dishId === dish.id ? qty + l.qty : qty, 0)}
                        canOrder={canOrder} onAdd={onAdd} onChange={onChange} onPick={setPicking} />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          ))}
        </div>
        {!pages.length && <div className="empty">
          <SearchX size={34} /><h3>No matching items</h3>
          <button className="btn" onClick={() => filter('', false)}>Show full menu</button>
        </div>}
      </div>
      {showCategories && <Sheet label="Categories" onClose={() => setShowCategories(false)}>
        <div className="sheet-title"><h3>Categories</h3>
          <button className="icon-btn" aria-label="Close categories" onClick={() => setShowCategories(false)}><X /></button>
        </div>
        {categories}
      </Sheet>}
      {picking && canOrder && <AddonPicker {...picking} onClose={() => setPicking(null)}
        onAdd={ids => { onAdd(picking.dish.id, ids); setPicking(null) }} />}
    </div>
  )
}
