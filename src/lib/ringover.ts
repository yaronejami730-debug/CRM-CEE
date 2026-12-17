// « Appeler » sur ordinateur (28/11/2026) : ouvre Ringover dans un onglet du navigateur (app.ringover.com) avec le numéro du client
// prêt à composer. Ringover web écoute le message { action: 'dial', number } (le même que ses extensions de navigateur / CRM).
// L'onglet Ringover est réutilisé d'un appel à l'autre (onglet nommé « ringover »). Sur téléphone : lien tel: habituel.
const RINGOVER = 'https://app.ringover.com/'
let onglet: Window | null = null
let ouvertLe = 0

export const surOrdinateur = () => typeof window !== 'undefined' && window.matchMedia('(min-width: 900px) and (pointer: fine)').matches

/** Numéro au format international sans « + » (33612345678) */
export function numeroRingover(tel: string | null | undefined): string | null {
  const d = (tel ?? '').replace(/\D/g, '')
  if (/^0[1-9]\d{8}$/.test(d)) return `33${d.slice(1)}`
  if (/^33[1-9]\d{8}$/.test(d)) return d
  if (/^0033[1-9]\d{8}$/.test(d)) return d.slice(2)
  return d.length >= 8 ? d : null
}

/** Petit message en bas de l'écran (5 s) */
export function bandeau(texte: string, erreur = false) {
  document.getElementById('ro-bandeau')?.remove()
  const b = document.createElement('div')
  b.id = 'ro-bandeau'; b.setAttribute('role', 'status'); b.textContent = texte
  b.style.cssText = `position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:9999;max-width:min(560px,92vw);padding:12px 16px;border-radius:12px;font:600 14px Manrope,system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.18);background:${erreur ? '#fef2f2' : '#17171A'};color:${erreur ? '#991b1b' : '#fff'};border:1px solid ${erreur ? '#fecaca' : '#17171A'}`
  document.body.appendChild(b); window.setTimeout(() => b.remove(), erreur ? 9000 : 6000)
}

export type Lanceur = (numero: string) => Promise<{ ok?: boolean; error?: string; droit?: boolean }>

/** À appeler dans le clic sur « Appeler ». Sur ordinateur : appel Ringover en deux temps (votre Ringover sonne, vous décrochez,
 *  le client est appelé) via `lancer` (serveur) ; sinon onglet Ringover web. Renvoie true si on s'en charge (le lien tel: est alors annulé). */
export function appelerRingover(tel: string | null | undefined, lancer?: Lanceur): boolean {
  if (!surOrdinateur()) {
    // téléphone : appel normal (ou Ringover s'il est l'app d'appel par défaut de l'iPhone) + numéro copié, à coller dans Ringover
    const n = numeroRingover(tel)
    if (n) void navigator.clipboard?.writeText(`0${n.slice(2)}`.replace(/^033/, '0')).then(() => bandeau('Numéro copié : vous pouvez aussi le coller dans Ringover.')).catch(() => undefined)
    return false
  }
  const n = numeroRingover(tel)
  if (!n) return false
  if (lancer) {
    bandeau('📞 Appel en préparation…')
    void lancer(`+${n}`).then((r) => {
      if (r.ok) bandeau('📞 Votre Ringover sonne : décrochez, le client est appelé tout de suite.')
      else bandeau(r.droit ? 'Ringover refuse l’appel : dans Ringover › Développeur, donnez à la clé API le droit « Appels (écriture) ».' : (r.error ?? 'Appel Ringover impossible.'), true)
    }).catch(() => bandeau('Appel Ringover impossible. Réessayez.', true))
    return true
  }
  let neuf = false
  if (!onglet || onglet.closed) {
    onglet = window.open(RINGOVER, 'ringover')
    neuf = true; ouvertLe = Date.now()
  } else onglet.focus()
  if (!onglet) return false   // fenêtre bloquée : le lien tel: prend le relais
  // Ringover met quelques secondes à démarrer dans un nouvel onglet ; le message part une seule fois (sinon 2 appels)
  const attente = neuf ? 7000 : Math.max(0, 7000 - (Date.now() - ouvertLe))
  const w = onglet
  window.setTimeout(() => { try { w.postMessage({ action: 'dial', number: `+${n}` }, RINGOVER.slice(0, -1)) } catch { /* onglet fermé */ } }, attente)
  return true
}

/** Lanceur du CRM (personnel connecté) : fonction crm-outils */
export async function lancerAppelCrm(numero: string): Promise<{ ok?: boolean; error?: string; droit?: boolean }> {
  const { supabase } = await import('../supabase')
  const { data } = await supabase.auth.getSession()
  const r = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/crm-outils`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token ?? ''}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY }, body: JSON.stringify({ action: 'appeler', numero }) })
  const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string; droit?: boolean }
  return r.ok ? { ok: true } : { ok: false, error: j.error, droit: j.droit }
}
