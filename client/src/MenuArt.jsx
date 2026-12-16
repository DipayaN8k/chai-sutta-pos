// Rows match the artwork in each square sprite sheet. Using dish names keeps
// the images associated with the right items when prices, order or IDs change.
const sheets = {
  drinks: [
    'Milk Tea', 'Black Tea', 'Milk Coffee', 'Black Coffee',
    'Lemon Iced Tea', 'Peach Iced Tea', 'Mango Iced Tea', 'Orange Iced Tea',
    'Iced Americano', 'Classic Cold Coffee', 'Caramel Cold Coffee', 'Flat White Cold',
    'Mint Lime Fizz', 'Blue Lagoon', 'KitKat Shake', 'Strawberry Shake',
  ],
  counter: [
    'Mint Iced Tea', 'Strawberry Iced Tea', 'Fresh Lime Fizz', 'Sunrise Orange', 'Minty Mango Fizz',
    'Strawberry Mojito', 'Chocolate Shake', 'Oreo Shake', 'Brownie Shake', 'Mango Shake',
    'Veggie Cheese Sandwich', 'Egg Cheese Sandwich', 'Mushroom Cheese Sandwich', 'Paneer Cheese Sandwich', 'Masala Aaloo Sandwich',
    'Chicken Cheese Sandwich', 'Cheese Corn Wrap', 'Aaloo Vada Wrap', 'Mushroom Cheese Wrap', 'Chicken Cheese Wrap',
    'Cheese Vada Pav', 'Peri Peri Spicy Pav', 'Paneer Vada Pav', 'Chicken Vada Pav', 'Molten Choco Lava',
  ],
  food: [
    'Cheese Corn Sandwich', 'Paneer Cheese Wrap', 'Aaloo Tikki Burger', 'Fried Chicken Burger', 'Classic Vada Pav',
    'Margherita Pizza', 'Onion Pepper Pizza', 'BBQ Chicken Pizza', 'Classic Garlic Bread', 'Corn Cheese Garlic Bread',
    'Chicken Steam Momo', 'Chicken Fried Momo', 'Chilli Chicken Momo', 'Chicken Popcorn', 'Fried Wings (4 pcs)',
    'French Fries', 'Fish Finger (3 pcs)', 'Chilli Potato', 'Chilli Paneer (4 pcs)', 'Chilli Chicken (5 pcs)',
    'Chicken Popcorn Bao', 'Veg White Sauce Pasta', 'Veg Red Sauce Pasta', 'Plain Boil Maggi', 'Choco Brownie',
  ],
  kitchen: [
    'Golden Corn Pizza', 'Mushroom Pizza', 'Paneer Pizza', 'Peri Peri Chicken Pizza', 'Chicken Popper Pizza',
    'Cheese Garlic Bread', 'Mushroom Cheese Garlic Bread', 'Paneer Cheese Garlic Bread', 'Chicken Cheese Garlic Bread', 'Chicken Pan Fried Momo',
    '65 Chicken Momo', 'Butter Garlic Chicken Momo', 'Peri Peri French Fries', 'Crispy Babycorn Fries', 'Aaloo Vada (5 pcs)',
    'Fish Fry (1 pc)', 'Chicken Lollipop (4 pcs)', 'Crispy Chicken Fry', '65 Crispy Potato', 'Chilli Babycorn',
    '65 Crispy Babycorn', 'Chilli Mushroom', '65 Crispy Mushroom', 'Butter Garlic Mushroom', '65 Paneer (4 pcs)',
  ],
  bowls: [
    'Butter Garlic Paneer', '65 Chicken (5 pcs)', 'Butter Garlic Chicken', '65 Chicken Lollipop (3 pcs)',
    'Chilli Garlic Lollipop', 'BBQ Chicken Lollipop (3 pcs)', 'Babycorn Cracker Bao', 'Mushroom Cracker Bao',
    'Paneer Bao', 'BBQ Chicken Bao', 'Veg Mix Sauce Pasta', 'Chicken White Sauce Pasta',
    'Chicken Red Sauce Pasta', 'Chicken Mix Sauce Pasta', 'Fried Maggi', 'Fried Wai Wai',
  ],
}

const artwork = new Map()
for (const [sheet, names] of Object.entries(sheets)) {
  const columns = Math.sqrt(names.length)
  names.forEach((name, index) => {
    const x = index % columns
    const y = Math.floor(index / columns)
    const position = `${100 * x / (columns - 1)}% ${100 * y / (columns - 1)}%`
    artwork.set(name, {
      tint: index % 4,
      style: {
        backgroundImage: `url('/img/${sheet}-poster.webp')`,
        backgroundSize: columns * 100 + '%',
        backgroundPosition: position,
      },
    })
  })
}
artwork.set('Classic Boiled Wai Wai', artwork.get('Plain Boil Maggi'))

export function MenuArt({ name }) {
  const art = artwork.get(name)
  if (!art) return null
  return <span className={`menu-art tint-${art.tint}`} aria-hidden="true">
    <span style={art.style} />
  </span>
}

export function Spark() {
  return <svg className="spark" aria-hidden="true" viewBox="0 0 60 60" fill="currentColor">
    <path d="M24 2 35 1l-1 20 16-12 7 10-18 10 20 6-4 12-19-9 5 20-13 1-1-21-15 16-8-10 16-12L1 28l3-12 20 7Z"/>
  </svg>
}
