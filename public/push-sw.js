// Notifications Web Push de la web app du lien /saisie (23/11/2026). Chargé par le service worker de l'application (workbox importScripts).
self.addEventListener('push', (event) => {
  let d = {}
  try { d = event.data ? event.data.json() : {} } catch { d = { body: event.data ? event.data.text() : '' } }
  // badge : silhouette blanche sur fond transparent (Android n'en garde que la transparence) ;
  // les pages ouvertes sont prévenues tout de suite (la cloche se relit sans attendre son cycle de 10 s)
  event.waitUntil(Promise.all([
    self.registration.showNotification(d.title || 'Eco Habitat', {
      body: typeof d.body === 'string' ? d.body : 'Nouveau message',   // 09/12/2026 : corps vide permis (« 🟠 Nouveau lead »)
      icon: typeof d.icon === 'string' && /^\/notif\/[a-z-]+\.png$/.test(d.icon) ? d.icon : '/eh2-icon-192.png',   // 09/12/2026 : logo de couleur selon le type (saisie)
      badge: '/eh2-badge-96.png', tag: d.tag || 'saisie', renotify: true, data: { url: d.url || '/' },
    }),
    self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then((cs) => cs.forEach((c) => c.postMessage({ type: 'push', url: d.url || '/' }))).catch(() => undefined),
  ]))
})
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const cible = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin)
  if (cible.origin !== self.location.origin) return
  event.waitUntil((async () => {
    const fenetres = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const deja = fenetres.find((c) => new URL(c.url).pathname.startsWith(cible.pathname.split('?')[0]))
    // 11/12/2026 (audit A7) : navigate() échoue sur une fenêtre pas encore contrôlée par ce service worker → on ouvre la fiche dans une fenêtre
    if (deja) { await deja.focus().catch(() => undefined); return deja.navigate(cible.href).catch(() => self.clients.openWindow(cible.href)) }
    return self.clients.openWindow(cible.href)
  })())
})
