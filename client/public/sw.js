// Runs in the background, so "order ready" alerts arrive when the page is closed.
// It only shows alerts: it does not cache or intercept anything.
self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('push', event => {
  const data = event.data?.json() ?? {}
  event.waitUntil(self.registration.showNotification(data.title || 'Your order is ready', {
    body: data.body,
    tag: data.tag,
    icon: '/img/logo.jpg',
    badge: '/img/logo.jpg',
    vibrate: [300, 150, 300],
    requireInteraction: true,
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windows => {
    const open = windows.find(w => new URL(w.url).pathname === '/')
    return open ? open.focus() : self.clients.openWindow('/')
  }))
})
