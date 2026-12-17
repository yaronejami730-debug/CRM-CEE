// 11/12/2026 (audit A5) : « Recharger » installe la nouvelle version. Le service worker est en mode « prompt » (sans skipWaiting) :
// une nouvelle version reste « en attente » tant qu'une fenêtre est ouverte, et un simple location.reload() ressert l'ancienne.
// On demande donc d'abord à la version en attente de s'activer (message SKIP_WAITING, géré par le service worker de vite-plugin-pwa),
// puis on recharge dès qu'elle a pris la main (ou au bout de 3 s au plus).
// 15/12/2026 (propriétaire : « je recharge, ça marche pas sur l'ordinateur ») : la nouvelle version n'était souvent pas encore repérée
// (contrôle toutes les 5 min) → reg.waiting vide → simple rechargement → ANCIENNE version encore servie, en boucle.
// Maintenant : on va chercher la nouvelle version tout de suite (reg.update), on attend qu'elle s'installe (8 s au plus) ; si rien,
// on retire l'ancien service worker et son cache de l'app (Cache Storage seulement : les données hors ligne sont dans IndexedDB,
// jamais effacées ici) puis on recharge depuis le réseau.

// 16/12/2026 (propriétaire : « ça ne marche toujours pas ») : dans son Safari, reg.update() et unregister() ne répondaient JAMAIS :
// « Recharger » attendait sans fin et ne rechargeait rien. Plus aucune attente sans limite (auPlus), le service worker n'est plus
// désinscrit (inutile : cache vidé, il relit tout sur le réseau ; et ça coupait les notifications), et si la version en attente ne
// prend pas la main, on vide le cache avant de recharger.
import { auPlus, autresOnglets, viderCaches } from './version'

const attendre = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function enAttente(reg: ServiceWorkerRegistration, ms: number): Promise<ServiceWorker | null> {
  const fin = Date.now() + ms
  while (Date.now() < fin) {
    if (reg.waiting) return reg.waiting
    if (!reg.installing) break   // installation échouée ou abandonnée : inutile d'attendre
    await attendre(250)
  }
  return reg.waiting
}

/** Installe la dernière version puis recharge la page.
 *  `prudent` (appel automatique, pas un clic) : si une nouvelle version attend et que d'autres onglets sont ouverts, on ne l'active pas
 *  (ils se rechargeraient tous en pleine saisie) : renvoie `false`, à l'appelant de proposer le bandeau « Mettre à jour ». */
export async function recharger(prudent = false): Promise<boolean> {
  try {
    const sw = navigator.serviceWorker
    const reg = sw ? await auPlus(sw.getRegistration(), 2000) : undefined
    if (sw && reg) {
      if (!reg.waiting && !reg.installing) await auPlus(reg.update(), 5000)
      if (reg.waiting || reg.installing) {
        if (prudent && (await autresOnglets())) return false
        const w = reg.waiting ?? (await enAttente(reg, 10_000))
        if (w) {
          let fait = false
          const go = () => { if (!fait) { fait = true; location.reload() } }
          sw.addEventListener('controllerchange', go)
          w.postMessage({ type: 'SKIP_WAITING' })
          // la nouvelle version n'a pas pris la main : on repart du réseau plutôt que de recharger la même ancienne page
          setTimeout(() => { if (!fait) void auPlus(viderCaches(), 4000).then(go) }, 4000)
          return true
        }
      }
      // Pas de nouvelle version repérable (ou service worker qui ne répond plus) : l'ancienne coquille en cache est celle qui pose
      // problème → on vide le cache de l'app et on repart du réseau
      if (navigator.onLine !== false) await auPlus(viderCaches(), 4000)
    }
  } catch { /* pas de service worker : simple rechargement */ }
  location.reload()
  return true
}
