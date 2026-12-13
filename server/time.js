// The cafe's clock. Days are written YYYY-MM-DD and weekdays run Monday (0) to Sunday (6).
const format = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})

export function cafeTime(now = Date.now()) {
  const p = Object.fromEntries(format.formatToParts(now).map(part => [part.type, part.value]))
  return { day: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) }
}

export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)
export const weekday = day => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7
export const isDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') && addDays(value, 0) === value
