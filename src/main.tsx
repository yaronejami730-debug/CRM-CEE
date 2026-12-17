import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import App from './App'
import BarriereErreur from './ui/BarriereErreur'
import { startSync } from './offline/outbox'
import './fonts.css'
import './theme.css'
import { installerEcranFixe } from './lib/ecranFixe'
import { recharger } from './lib/recharger'
import { VERSION_ICI, purgerCachePerime, quoiFaire, signalerOnglet, versionEnLigne } from './lib/version'
installerEcranFixe()

// Aperçu du questionnaire (dev uniquement) : lu ici, avant toute redirection qui effacerait le paramètre. Voir apercuPhases dans checklist/engine.ts
if (import.meta.env.DEV) {
  try {
    const q = new URLSearchParams(window.location.search).get('apercu')
    if (q !== null) localStorage.setItem('apercu', q === '1' ? '1' : '0')
  } catch { /* stockage indisponible */ }
}

// Nouvelle version du CRM : détectée toute seule (toutes les 5 minutes) mais JAMAIS appliquée d'office en cours de travail — un rechargement automatique
// en pleine saisie, dans tous les onglets à la fois, remettait tout le monde sur « Chargement… ». Un bandeau propose de mettre à jour.
// 10/12/2026 (audit) : ce bandeau ne s'affichait JAMAIS (skipWaiting dans vite.config.ts : la nouvelle version n'attendait pas) ;
// skipWaiting retiré, la nouvelle version attend le clic « Mettre à jour » (ou l'arrière-plan pour /saisie) et les anciens morceaux restent servis.
const occupe = () => !!(window as unknown as { __saisieOccupe?: boolean }).__saisieOccupe
/** Bandeau « Nouvelle version disponible » (un seul à la fois) */
function bandeauMaj(): void {
  if (document.getElementById('maj-bandeau')) return
  const b = document.createElement('div')
  b.id = 'maj-bandeau'; b.setAttribute('role', 'status')
  // 11/12/2026 (audit A6) : au-dessus de la barre d'onglets du téléphone (58 px + zone sûre), et un bouton pour le fermer
  b.style.cssText = 'position:fixed;left:50%;bottom:calc(74px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:9999;background:#17171A;color:#fff;padding:10px 14px;border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.25);display:flex;gap:12px;align-items:center;font:14px system-ui;max-width:calc(100vw - 24px)'
  b.innerHTML = '<span>Nouvelle version disponible.</span>'
  const btn = document.createElement('button')
  btn.textContent = 'Mettre à jour'; btn.className = 'btn primary'
  // 16/12/2026 : recharger() au lieu de updateSW(true), qui restait sur « Mise à jour… » quand le service worker ne répondait pas
  btn.onclick = () => { btn.disabled = true; btn.textContent = 'Mise à jour…'; void recharger() }
  const fermer = document.createElement('button')
  fermer.textContent = '✕'; fermer.setAttribute('aria-label', 'Fermer'); fermer.style.cssText = 'background:none;border:0;color:#fff;font-size:16px;cursor:pointer;padding:0 2px'
  fermer.onclick = () => b.remove()
  b.appendChild(btn); b.appendChild(fermer); document.body.appendChild(b)
}
registerSW({
  immediate: true,
  onRegisteredSW(_url, reg) { if (reg) setInterval(() => { void reg.update().catch(() => undefined) }, 5 * 60 * 1000) },
  onNeedRefresh() {
    // App de saisie (28/11/2026) : mise à jour appliquée toute seule quand l'app passe en arrière-plan et qu'aucun formulaire
    // n'est en cours (sinon Noam gardait l'ancienne version des jours entiers). Jamais pendant une saisie.
    if (location.pathname.startsWith('/saisie')) {
      const essayer = () => { if (document.hidden && !occupe()) void recharger() }
      document.addEventListener('visibilitychange', essayer)
    }
    bandeauMaj()
  },
})
// 16/12/2026 : contrôle de version SANS le service worker (voir lib/version.ts). À l'ouverture de la page, une version périmée se recharge
// toute seule, une fois par version (rien n'a encore été saisi). Ensuite (toutes les 5 minutes et au retour sur l'onglet) : bandeau
// seulement, sauf l'app de saisie en arrière-plan et sans formulaire en cours, qui se met à jour seule comme avant.
signalerOnglet()
const CLE_MAJ = 'maj-auto'
let controle = false, dernierControle = 0
async function controlerVersion(ouverture: boolean): Promise<void> {
  if (import.meta.env.DEV || controle) return
  controle = true; dernierControle = Date.now()
  try {
    const enLigne = await versionEnLigne()
    let deja: string | null = null, stockage = true
    try { deja = sessionStorage.getItem(CLE_MAJ) } catch { stockage = false }
    const auto = ouverture || (location.pathname.startsWith('/saisie') && document.hidden)
    const quoi = quoiFaire(enLigne, VERSION_ICI, deja, !auto || !stockage || occupe())
    if (quoi === 'rien') {
      // page confirmée à jour par le réseau (jamais hors ligne : le cache est alors tout ce qu'il reste) : un cache d'une autre version est vidé
      if (ouverture && enLigne && enLigne === VERSION_ICI) setTimeout(() => { void purgerCachePerime() }, 8000)
      return
    }
    if (quoi === 'recharger' && enLigne) {
      try { sessionStorage.setItem(CLE_MAJ, enLigne) } catch { bandeauMaj(); return }
      if (await recharger(true)) return
    }
    bandeauMaj()
  } finally { controle = false }
}
void controlerVersion(true)
setInterval(() => { void controlerVersion(false) }, 5 * 60 * 1000)
document.addEventListener('visibilitychange', () => { if (Date.now() - dernierControle > 60_000) void controlerVersion(false) })
// Nouvelle version déployée pendant que la page est ouverte : un morceau de code introuvable relance l'application une fois, au lieu d'un écran vide.
// 10/12/2026 (audit) : jamais pendant une saisie (formulaire en cours, app /saisie) ; sinon, ou si le rechargement vient d'avoir lieu,
// l'erreur remonte à la barrière d'erreur (« Une nouvelle version est disponible · Recharger ») au lieu d'un écran blanc.
window.addEventListener('vite:preloadError', (e) => {
  if ((window as unknown as { __saisieOccupe?: boolean }).__saisieOccupe) return
  try { const last = Number(sessionStorage.getItem('reload-chunk') ?? 0); if (Date.now() - last < 60_000) return; sessionStorage.setItem('reload-chunk', String(Date.now())) } catch { /* stockage indisponible */ }
  e.preventDefault()
  void recharger()   // 11/12/2026 : active la version en attente avant de recharger (sinon même ancienne version)
})
startSync()
// 11/12/2026 : signal pour public/demarrage.js (filet de secours « page blanche » d'app.html, saisie.html et tech.html)
;(window as unknown as { __appDemarree?: boolean }).__appDemarree = true
createRoot(document.getElementById('root')!).render(<BarriereErreur page><App /></BarriereErreur>)
