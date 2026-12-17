// 16/12/2026 (propriétaire : « je recharge, ça ne marche pas », Safari resté des jours sur une ancienne version après chaque mise en ligne).
// Constat dans son Safari : registration.update() ET unregister() du service worker ne répondaient jamais. Tout ce qui les attendait
// (bouton « Recharger », bandeau « Mettre à jour ») restait donc bloqué, et la page continuait d'être servie par l'ancien cache.
// On ne dépend plus du service worker pour savoir qu'une nouvelle version existe : chaque construction écrit /version.json
// (vite.config.ts, jamais mis en cache) et grave le même identifiant dans le code. Si les deux diffèrent, la page est périmée.

declare const __BUILD_ID__: string

/** Identifiant de la version qui tourne dans cette page (vide en test) */
export const VERSION_ICI: string = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : ''

/** « 16/12 à 14:33 » : date de construction, affichée sur l'écran du code et dans les messages d'erreur (pour savoir d'un coup d'œil
 *  quelle version un appareil a réellement chargée). Vide si inconnue. */
export function versionLisible(v: string = VERSION_ICI): string {
  const t = Number(v)
  if (!/^\d{10,16}$/.test(v) || !Number.isFinite(t)) return ''
  try { return new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(t)).replace(/[,\s]+/, ' à ') } catch { return '' }
}

const attendre = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** Attend une promesse `ms` millisecondes au plus : `undefined` si elle n'a pas répondu (jamais d'attente sans fin) */
export function auPlus<T>(p: Promise<T> | undefined, ms: number): Promise<T | undefined> {
  if (!p) return Promise.resolve(undefined)
  return Promise.race([p.catch(() => undefined), attendre(ms).then(() => undefined)])
}

/** Que faire selon la version en ligne. `sansAuto` : saisie en cours, page ouverte depuis longtemps, stockage indisponible…
 *  → jamais de rechargement d'office, seulement le bandeau. `dejaTente` : version pour laquelle cet onglet s'est déjà rechargé tout seul
 *  (un seul essai par version, sinon boucle de rechargements si la page reste périmée). */
export function quoiFaire(enLigne: string | null, ici: string, dejaTente: string | null, sansAuto: boolean): 'rien' | 'recharger' | 'bandeau' {
  if (!enLigne || !ici || enLigne === ici) return 'rien'
  return sansAuto || dejaTente === enLigne ? 'bandeau' : 'recharger'
}

/** Version en ligne, lue sur le réseau (jamais le cache). `null` : hors ligne, réponse illisible ou trop lente → on ne fait rien. */
export async function versionEnLigne(ms = 6000): Promise<string | null> {
  try {
    const c = new AbortController()
    const t = setTimeout(() => c.abort(), ms)
    try {
      const r = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store', signal: c.signal })
      if (!r.ok) return null
      const j = (await r.json()) as { v?: unknown }
      return typeof j.v === 'string' && /^\d{10,16}$/.test(j.v) ? j.v : null
    } finally { clearTimeout(t) }
  } catch { return null }
}

/** Vide le Cache Storage (pages et code gardés par le service worker). Jamais IndexedDB ni localStorage : la file d'envoi hors ligne et les
 *  sessions restent. Le service worker n'est PAS désinscrit (ça couperait les notifications, et dans Safari l'appel peut ne jamais répondre) :
 *  cache vide, il relit simplement tout sur le réseau. */
export async function viderCaches(): Promise<void> {
  try { if ('caches' in window) await Promise.all((await caches.keys()).map((k) => caches.delete(k))) } catch { /* rien */ }
}

/** Chaque onglet garde un verrou partagé tant qu'il vit : sert à savoir si d'autres onglets de l'application sont ouverts. */
export function signalerOnglet(): void {
  try { void navigator.locks?.request('epb-onglet', { mode: 'shared' }, () => new Promise<void>(() => { /* jusqu'à la fermeture de l'onglet */ })) } catch { /* rien */ }
}

/** D'autres onglets de l'application sont-ils ouverts ? (activer d'office une nouvelle version les rechargerait en pleine saisie) */
export async function autresOnglets(): Promise<boolean> {
  try {
    const e = await auPlus(navigator.locks?.query(), 1500)
    return (e?.held ?? []).filter((l) => l.name === 'epb-onglet').length > 1
  } catch { return false }
}

/** Le cache du service worker vient-il d'une AUTRE version que la page ? (page relue sur le réseau, ou service worker qui n'arrive plus à se
 *  mettre à jour) → on le vide, pour que la prochaine ouverture de /crm ne ressorte pas l'ancienne version. Rien si une mise à jour est en cours. */
export async function purgerCachePerime(): Promise<boolean> {
  try {
    if (!('caches' in window) || !navigator.serviceWorker) return false
    const moi = Array.from(document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')).map((s) => new URL(s.src).pathname).find((p) => /^\/assets\/main-[^/]+\.js$/.test(p))
    if (!moi) return false
    const reg = await auPlus(navigator.serviceWorker.getRegistration(), 2000)
    if (!reg || reg.installing || reg.waiting) return false
    let vide = false
    for (const nom of await caches.keys()) {
      if (!nom.startsWith('workbox-precache')) continue
      const chemins = (await (await caches.open(nom)).keys()).map((k) => new URL(k.url).pathname)
      // un AUTRE code principal y est rangé et pas le nôtre : ce cache est celui d'une autre version
      if (!chemins.includes(moi) && chemins.some((p) => /^\/assets\/main-[^/]+\.js$/.test(p))) { await caches.delete(nom); vide = true }
    }
    return vide
  } catch { return false }
}
