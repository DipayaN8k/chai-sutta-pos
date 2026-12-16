import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/bricolage-grotesque'
import '@fontsource-variable/figtree'
import '@fontsource/anton/latin-400.css'
import '@fontsource/archivo-black/latin-400.css'
import '@fontsource/caveat/latin-700.css'
import Customer from './Customer.jsx'
import Staff from './Staff.jsx'
import './styles.css'

const isStaff = window.location.pathname.startsWith('/staff')
if (isStaff) document.title = 'Chai Sutta Chronicles · Staff'

createRoot(document.getElementById('root')).render(
  <StrictMode>{isStaff ? <Staff /> : <Customer />}</StrictMode>,
)
