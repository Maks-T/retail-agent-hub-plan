// Служба уведомлений: работает и при закрытой вкладке. Страницы и данные не кэширует.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
self.addEventListener('push', (e) => {
  let m = {}
  try { m = e.data.json() } catch {}
  e.waitUntil(self.registration.showNotification(m.title || 'Vistegra', { body: m.body || '', tag: m.tag, icon: '/icon-192.png?v=2', data: { url: m.url || '/' } }))
})
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const url = new URL(e.notification.data?.url || '/', self.location.origin)
  if (url.origin !== self.location.origin) return
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window' })
    // открытую вкладку не перезагружаем: в ней может быть несохранённый текст
    const c = all.find((x) => x.focused) || all.find((x) => x.visibilityState === 'visible') || all[0]
    if (!c) return self.clients.openWindow(url.href)
    c.postMessage({ go: url.hash })
    return c.focus()
  })())
})
