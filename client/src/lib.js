import { useEffect, useRef } from 'react'

export async function api(path, { method = 'GET', body, keepalive } = {}) {
  const headers = method === 'GET' ? {} : { 'x-csc': '1', 'content-type': 'application/json' }
  const res = await fetch(`/api${path}`, {
    method, headers, keepalive, credentials: 'same-origin',
    body: body ? JSON.stringify(body) : undefined,
  })
  if (res.status === 204) return null
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), { status: res.status, needCode: data.needCode })
  return data
}

/** Calls refresh when the server says something changed, and every 15s in case the stream drops. */
export function useLive(url, refresh, enabled = true) {
  const latest = useRef(refresh)
  latest.current = refresh
  useEffect(() => {
    if (!enabled) return
    const run = () => latest.current()
    const source = new EventSource(url)
    source.addEventListener('orders', run)
    source.addEventListener('menu', run)
    source.addEventListener('open', run)
    const timer = setInterval(run, 15_000)
    document.addEventListener('visibilitychange', run)
    run()
    return () => {
      source.close()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', run)
    }
  }, [url, enabled])
}

export const rupees = paise =>
  `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`

let audio
/** Browsers only allow sound after a tap, so call this from a click first. */
export function unlockSound() {
  audio ??= new AudioContext()
  audio.resume()
}

export function beep() {
  navigator.vibrate?.([300, 150, 300])
  if (!audio || audio.state !== 'running') return
  for (const [delay, freq] of [[0, 880], [0.25, 1175], [0.5, 880]]) {
    const osc = audio.createOscillator()
    const gain = audio.createGain()
    osc.frequency.value = freq
    gain.gain.value = 0.3
    osc.connect(gain).connect(audio.destination)
    osc.start(audio.currentTime + delay)
    osc.stop(audio.currentTime + delay + 0.2)
  }
}
