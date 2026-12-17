// Web app du lien /saisie (23/11/2026) : installation sur l'écran d'accueil, temps réel (WebSocket Supabase Realtime) et notifications Web Push.
// - Installation : chaque lien a son propre manifeste (/saisie/<jeton>/manifest.webmanifest, start_url « ./ ») : l'icône ouvre directement ce lien.
// - Temps réel : canal « broadcast » au nom secret (remis par la fonction après le code). Il ne transporte que l'identifiant du dossier ;
//   la page relit ensuite les messages par la fonction (code d'accès obligatoire). Sur iPhone, le WebSocket se coupe quand l'app passe en
//   arrière-plan : la page relit aussi au retour au premier plan, et la notification push prend le relais quand l'app est fermée.
// - Notifications : Web Push standard (VAPID) via le service worker de l'application (public/push-sw.js). iPhone : iOS 16.4 ou plus,
//   et uniquement depuis l'app installée sur l'écran d'accueil (exigence d'Apple).

/** URL avec « / » final (portée du manifeste) et manifeste propre au lien */
export function preparerWebApp(): () => void {
  if (/^\/saisie\/[^/]+$/.test(location.pathname)) history.replaceState(history.state, '', `${location.pathname}/${location.search}`)
  const ajouts: HTMLElement[] = []
  const lien = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')
  const ancien = lien?.getAttribute('href') ?? null
  if (lien) lien.setAttribute('href', 'manifest.webmanifest')
  else { const l = document.createElement('link'); l.rel = 'manifest'; l.href = 'manifest.webmanifest'; document.head.appendChild(l); ajouts.push(l) }
  for (const [n, v] of [['apple-mobile-web-app-capable', 'yes'], ['mobile-web-app-capable', 'yes'], ['apple-mobile-web-app-title', 'EPB Dossiers'], ['apple-mobile-web-app-status-bar-style', 'default']]) {
    const m = document.createElement('meta'); m.name = n; m.content = v; document.head.appendChild(m); ajouts.push(m)
  }
  return () => { ajouts.forEach((x) => x.remove()); if (lien && ancien) lien.setAttribute('href', ancien) }
}

export const installee = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
export const iPhone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
export const pushPossible = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

/** Écoute le canal temps réel ; renvoie la fonction pour se désabonner */
export function ecouterMessages(canal: string, surMessage: (dossierId: string) => void): () => void {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined, cle = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
  if (!canal || !url || !cle) return () => undefined
  let fini = false, fermer = () => undefined as unknown
  void import('@supabase/supabase-js').then(({ createClient }) => {
    if (fini) return
    const c = createClient(url, cle, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
    const ch = c.channel(canal).on('broadcast', { event: 'message' }, ({ payload }) => { const id = (payload as { dossier_id?: string } | null)?.dossier_id; if (id) surMessage(id) }).subscribe()
    fermer = () => { void c.removeChannel(ch) }
  })
  return () => { fini = true; fermer() }
}

const b64uVersOctets = (s: string) => { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)) }

/** Consigne d'installation sur iPhone / iPad. iOS 26 (barre compacte) : « Partager » est derrière « ⋯ ». */
export const CONSIGNE_IPHONE = 'Dans Safari, touchez ⋯ (ou Partager ⬆︎) en bas de l’écran, puis « Sur l’écran d’accueil ». Laissez « Ouvrir comme app web » activé et ouvrez l’app depuis l’icône.'
export const android = () => /Android|HuaweiBrowser|HarmonyOS/i.test(navigator.userAgent)
/** Huawei / Honor sans services Google : le navigateur expose PushManager mais l'abonnement échoue (pas de service de push) */
export const huawei = () => /HuaweiBrowser|HMSCore|HarmonyOS|;\s*(HUAWEI|HONOR)/i.test(navigator.userAgent)

// Installation sur Android (Chrome, Edge, Samsung Internet) : le navigateur propose l'installation par « beforeinstallprompt ».
// On garde l'invitation pour l'afficher au bon moment (bouton « Installer l'app », geste de l'utilisateur).
type InviteInstall = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
let invite: InviteInstall | null = null
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); invite = e as InviteInstall; window.dispatchEvent(new Event('install-dispo')) })
  window.addEventListener('appinstalled', () => { invite = null; window.dispatchEvent(new Event('install-dispo')) })
}
export const installable = () => !!invite
/** Ouvre la fenêtre d'installation du navigateur (à appeler dans un clic) */
export async function installer(): Promise<boolean> {
  const i = invite; if (!i) return false
  invite = null
  await i.prompt()
  const choix = await i.userChoice.catch(() => null)
  window.dispatchEvent(new Event('install-dispo'))
  return choix?.outcome === 'accepted'
}

/** Demande l'autorisation puis abonne ce téléphone ; renvoie l'abonnement à transmettre au serveur.
 *  `repli` : phrase ajoutée quand le téléphone ne peut pas recevoir de notification (ex. « Vous serez prévenu par e-mail. »). */
export async function abonnerPush(vapid: string, repli = ''): Promise<PushSubscriptionJSON> {
  const fin = repli ? ` ${repli}` : ''
  if (!pushPossible()) {
    if (iPhone() && !installee()) throw new Error(`Installez d’abord l’app sur l’écran d’accueil. ${CONSIGNE_IPHONE}`)
    throw new Error(iPhone() ? `Notifications impossibles sur cette version d’iOS (16.4 minimum : Réglages → Général → Mise à jour logicielle).${fin}` : `Ce navigateur ne gère pas les notifications.${fin}`)
  }
  if (!vapid) throw new Error('Notifications pas encore disponibles.')
  const perm = await Notification.requestPermission()   // premier « await » du clic : le geste de l'utilisateur est encore valable
  if (perm !== 'granted') throw new Error(/iPhone|iPad|Android/i.test(navigator.userAgent)
    ? `Notifications refusées. Autorisez-les dans les réglages du téléphone (Notifications → cette app → Autoriser).${fin}`
    : 'Notifications bloquées sur cet ordinateur. Safari : menu Safari → Réglages → Sites web → Notifications → choisir « Autoriser » pour ce site, puis recliquez ici.')
  let minuterie = 0
  const reg = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, ko) => { minuterie = window.setTimeout(() => ko(new Error('Service de notification indisponible : rechargez la page puis réessayez.')), 8000) }),
  ]).finally(() => window.clearTimeout(minuterie))
  try {
    const sub = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uVersOctets(vapid) })
    return sub.toJSON()
  } catch {
    // Huawei sans services Google, navigateur sans service de push : message clair au lieu de l'erreur brute en anglais
    throw new Error(huawei()
      ? `Ce téléphone Huawei n’a pas les services Google : les notifications ne peuvent pas y arriver.${fin}`
      : `Ce téléphone ne peut pas recevoir les notifications (service de notification indisponible).${fin}`)
  }
}
