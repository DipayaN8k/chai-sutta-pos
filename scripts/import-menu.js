// Turns the website's assets/js/menu-book-data.js into server/menu-seed.json.
// It reads the file as text and never runs it.
// Usage: node scripts/import-menu.js path/to/menu-book-data.js
import { readFileSync, writeFileSync } from 'node:fs'

// Add-ons are printed as notes on the menu, so they are listed here by section name.
const ADDONS = {
  'Iced coffee': [['Ice cream', 30], ['Coffee boba', 50]],
  'Milkshakes': [['Mango boba', 60], ['Strawberry boba', 60], ['Ice cream', 30]],
  'Thukpa': [['Egg', 20], ['Chicken', 30], ['Mushroom', 25]],
  'Soup': [['Egg', 20], ['Mushroom', 25], ['Corn', 25], ['Chicken', 30]],
  'Fried chicken': [['BBQ sauce toss', 30], ['Chilli garlic toss', 30], ['Butter garlic toss', 40], ['Cheese spread', 49]],
  'Pizza': [['Peri peri flavour', 0], ['BBQ flavour', 0], ['Tandoori flavour', 0], ['Extra cheese', 79], ['Extra chicken', 30], ['Extra topping', 30]],
  'Burgers': [['Extra cheese', 25], ['Extra patty', 60]],
  'Non-veg Indo-Chinese combo': [['Extra egg', 15], ['Extra chicken', 30], ['Extra prawn', 40]],
}

const source = process.argv[2]
if (!source) {
  console.error('Usage: node scripts/import-menu.js path/to/menu-book-data.js')
  process.exit(1)
}

const text = (line, key) => {
  const m = line.match(new RegExp(`\\b${key}:\\s*"((?:[^"\\\\]|\\\\.)*)"`))
  return m ? JSON.parse(`"${m[1]}"`) : null
}

const sections = []
let page = null
for (const line of readFileSync(source, 'utf8').split(/\r?\n/)) {
  if (/^\s*no:\s*\d+/.test(line)) page = text(line, 'title')
  else if (/^\s*\{\s*n:/.test(line)) {
    const price = line.match(/\bp:\s*(\d+|null)/)[1]
    sections.at(-1).dishes.push({
      name: text(line, 'n'),
      price: price === 'null' ? null : Number(price),
      veg: /\bv:\s*true/.test(line),
      description: text(line, 'd'),
      flag: text(line, 'flag'),
    })
  } else if (/^\s*\{\s*name:/.test(line)) {
    const name = text(line, 'name')
    sections.push({
      page, name, note: text(line, 'note'), dishes: [],
      addons: (ADDONS[name] || []).map(([n, p]) => ({ name: n, price: p })),
    })
  }
}

writeFileSync(new URL('../server/menu-seed.json', import.meta.url), JSON.stringify({ sections }, null, 1))
const dishes = sections.flatMap(s => s.dishes)
console.log(`${sections.length} sections, ${dishes.length} dishes, ${dishes.filter(d => d.price === null).length} without a price`)
