// Only use the server's merchant details and total for a payable URI.
export function paymentOptions(order, demo, agent) {
  const android = /android/i.test(agent)
  const ios = /iphone|ipad|ipod/i.test(agent)
  const params = order.upi
  const preview = !params && !!demo
  const payload = params ? `upi://pay?${params}` : preview
    ? `DEMO ONLY - Chai Sutta Chronicles\nToken ${order.token}\nINR ${(order.totalPaise / 100).toFixed(2)}\nNo payment requested`
    : null
  function app(packageName, scheme) {
    if (!params) return null
    if (android) return `intent://pay?${params}#Intent;scheme=upi;package=${packageName};end`
    return ios ? `${scheme}?${params}` : null
  }
  return { payload, preview, apps: [
    { name: 'GPay', href: app('com.google.android.apps.nbu.paisa.user', 'gpay://upi/pay') },
    { name: 'Paytm', href: app('net.one97.paytm', 'paytmmp://pay') },
    { name: 'Other UPI', href: params && (android || ios) ? payload : null },
  ] }
}
