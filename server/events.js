// Server-sent events. Messages carry no order data: they only say "fetch again",
// and the fetch is authorised like any other request.
export function createHub(maxPerIp) {
  const clients = new Set()
  const perIp = new Map()

  const ping = setInterval(() => {
    for (const c of clients) c.res.write(': ping\n\n')
  }, 25_000)
  ping.unref()

  return {
    open(req, res, meta) {
      const count = perIp.get(req.ip) || 0
      if (count >= maxPerIp) return res.status(429).end()
      perIp.set(req.ip, count + 1)

      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      })
      res.write('retry: 3000\n\n')
      const client = { res, ...meta }
      clients.add(client)
      req.on('close', () => {
        clients.delete(client)
        perIp.set(req.ip, perIp.get(req.ip) - 1)
        if (perIp.get(req.ip) <= 0) perIp.delete(req.ip)
      })
    },
    send(event, match) {
      for (const c of clients) if (match(c)) c.res.write(`event: ${event}\ndata: 1\n\n`)
    },
    closeStaff(sessionHash) {
      for (const c of clients) if (sessionHash && c.sessionHash === sessionHash) c.res.end()
    },
    closeAll() {
      clearInterval(ping)
      for (const c of clients) c.res.end()
    },
  }
}
