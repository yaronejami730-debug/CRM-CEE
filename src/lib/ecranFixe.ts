// Écran fixe (26/11/2026, demande du patron) : dans toutes les applications (CRM, saisie, technicien, calibreur, portail client),
// l'écran ne zoome plus, ne dézoome plus et ne glisse plus sur le côté. On fait seulement défiler la page de haut en bas.
// - balise viewport : maximum-scale=1, user-scalable=no (app.html, tech.html, saisie.html)
// - iPhone/Safari ignore parfois user-scalable=no : on bloque aussi le pincement (gesture*) et le double-tap (touch-action dans theme.css)
// - après un document choisi / l'appareil photo, iOS peut rester zoomé : on remet l'échelle à 1
export function installerEcranFixe() {
  if (typeof document === 'undefined') return
  const stop = (e: Event) => e.preventDefault()
  for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, stop, { passive: false })
  // pincement à deux doigts (navigateurs sans événements gesture*)
  document.addEventListener('touchmove', (e) => { if ((e as TouchEvent).touches.length > 1) e.preventDefault() }, { passive: false })
  const meta = document.querySelector('meta[name=viewport]')
  const recaler = () => {
    if (!meta) return
    const c = meta.getAttribute('content') ?? ''
    meta.setAttribute('content', c + ' '); meta.setAttribute('content', c)   // force iOS à revenir à l'échelle 1
    if (window.scrollX) window.scrollTo(0, window.scrollY)
  }
  window.addEventListener('focusout', () => window.setTimeout(recaler, 50))
  window.addEventListener('change', (e) => { if ((e.target as HTMLInputElement | null)?.type === 'file') window.setTimeout(recaler, 50) })
  document.addEventListener('visibilitychange', () => { if (!document.hidden) recaler() })
  window.visualViewport?.addEventListener('resize', () => { if ((window.visualViewport?.scale ?? 1) > 1.01) recaler() })
}
