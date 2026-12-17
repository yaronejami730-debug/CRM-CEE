export interface Fix { lat: number; lng: number; accuracy: number }

// Le délai natif (option timeout) ne couvre PAS l'attente de la réponse à la demande d'autorisation : tant que
// l'utilisateur n'a pas répondu, aucun callback n'est appelé. D'où un délai de sécurité côté application,
// pour qu'une action (créer un dossier, valider une étape, signer…) ne reste jamais bloquée sur le GPS.
export function getFix(timeout = 8000): Promise<Fix | null> {
  return new Promise((res) => {
    if (!navigator.geolocation) return res(null)
    const hard = setTimeout(() => res(null), timeout + 500)
    navigator.geolocation.getCurrentPosition(
      (p) => { clearTimeout(hard); res({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }) },
      () => { clearTimeout(hard); res(null) },
      { enableHighAccuracy: true, timeout, maximumAge: 15000 })
  })
}

// Déclenche la demande d'autorisation à l'ouverture de l'application (et pas au milieu d'une action),
// au plus une fois par semaine et par appareil : sinon le navigateur qui ne retient pas le choix (iPhone) la redemande à chaque rechargement.
const WARM_KEY = 'geo.warmup', WARM_EVERY_MS = 7 * 24 * 3600 * 1000
export async function warmUpGeolocation() {
  try {
    const last = Number(localStorage.getItem(WARM_KEY) ?? 0)
    if (Date.now() - last < WARM_EVERY_MS) return
    const p = await navigator.permissions?.query({ name: 'geolocation' as PermissionName })
    if (p && p.state === 'prompt') { localStorage.setItem(WARM_KEY, String(Date.now())); void getFix(1500) }
  } catch { /* navigateur sans API permissions ou stockage indisponible */ }
}
