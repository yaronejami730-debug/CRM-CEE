// Alertes de la web app du lien /saisie (23/11/2026, SQL 80 et 81). Pour tout dossier, chaque événement :
//   1. est gardé dans saisie_alertes (liste « À faire » de l'app : rien n'est perdu si le téléphone ne sonne pas) ;
//   2. part en notification Web Push (RFC 8291 / 8292, clés VAPID) vers les téléphones qui ont installé l'app ;
//   3. part par e-mail à l'adresse d'alerte réglée dans l'app (saisie_reglage.alerte_email).
// Un échec d'un canal n'empêche jamais les autres, et jamais l'action d'origine (envoi d'une photo, d'un message…).
// Secrets : VAPID_KEYS (paire JWK, JSON), SAISIE_TOKEN, PORTAL_BASE_URL, BREVO_API_KEY, BREVO_SENDER_EMAIL, BREVO_SENDER_NAME.
import * as webpush from 'jsr:@negrel/webpush@0.5.0'
import { emailLayout } from './email-layout.ts'

/** Clés VAPID : le secret VAPID_KEYS est le JSON des deux clés (JWK), en clair ou en base64 (plus sûr à poser en secret : pas de guillemets) */
function lireCles(brut: string): webpush.ExportedVapidKeys {
  let v: unknown
  try { v = JSON.parse(brut) } catch { v = JSON.parse(atob(brut.trim())) }
  if (typeof v === 'string') v = JSON.parse(v)
  return v as webpush.ExportedVapidKeys
}

import type { TypeAlerte } from './alerte-texte.ts'
import type { NotifSaisie } from './notifs-saisie-texte.ts'
import { circonstancesOk } from './circonstances-regle.ts'
import { texteSuspendue } from './agenda-suspendue.ts'
import { avantCeMatin, debutAttente, fenetre, heureFr, horsHeures, rappelleLeSoir } from './horaires-leads.ts'
export type { TypeAlerte }

/** `frein` (secondes) : au plus une alerte de ce type par dossier sur cette durée (ex. plusieurs photos envoyées d'affilée = une seule alerte)
 *  09/12/2026 : ne fait plus QUE la ligne de la cloche (saisie_alertes). Plus aucune notification du téléphone d'ici : les notifications
 *  de la saisie sont désormais les 10 de notifs-saisie.ts (demande du propriétaire). Les appelants ne changent pas. */
export async function alerterLienSaisie(env: (k: string) => string, url: string, H: Record<string, string>, dossierId: string, type: TypeAlerte, texte: string, frein = 0, _sansEmail = false): Promise<{ push: number; email: boolean }> {
  const rien = { push: 0, email: false }
  if (!env('SAISIE_TOKEN')) return rien
  if (frein > 0) {
    const h = await fetch(`${url}/rest/v1/rpc/portal_hit`, { method: 'POST', headers: H, body: JSON.stringify({ p_bucket: `saisie-alerte:${dossierId}:${type}`, p_limit: 1, p_window_s: frein }) })
    if (h.ok && (await h.json()) !== true) return rien
  }
  // La liste « À faire » (cloche de l'app) : inchangée
  await fetch(`${url}/rest/v1/saisie_alertes`, { method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ dossier_id: dossierId, type, texte: texte.slice(0, 300) }) }).catch(() => undefined)
  // E-mail : COUPÉ le 26/11/2026 (notification seulement) ; notification du téléphone : voir notifs-saisie.ts (09/12/2026)
  return rien
}

/** Envoi Web Push vers les abonnements choisis (`filtre` : condition PostgREST sur saisie_push.origine). Abonnements périmés retirés. */
export async function envoyerPush(env: (k: string) => string, url: string, H: Record<string, string>, filtre: string, contenu: Record<string, unknown>, ttl: number): Promise<number> {
  const cles = env('VAPID_KEYS')
  if (!cles) return 0
  const s = await fetch(`${url}/rest/v1/saisie_push?select=endpoint,p256dh,auth&${filtre}&limit=300`, { headers: H })
  const abos = s.ok ? ((await s.json()) as { endpoint: string; p256dh: string; auth: string }[]) : []
  if (!abos.length) return 0
  let n = 0
  try {
    const serveur = await webpush.ApplicationServer.new({ contactInformation: `mailto:${env('BREVO_SENDER_EMAIL') || 'contact@express-parebrise.fr'}`, vapidKeys: await webpush.importVapidKeys(lireCles(cles), { extractable: false }) })
    const texte = JSON.stringify(contenu)
    const morts: string[] = []
    await Promise.all(abos.map(async (x) => {
      try { await serveur.subscribe({ endpoint: x.endpoint, keys: { p256dh: x.p256dh, auth: x.auth } }).pushTextMessage(texte, { ttl, urgency: webpush.Urgency.High }); n++ }
      catch (e) { const st = (e as { response?: Response }).response?.status; if (st === 404 || st === 410) morts.push(x.endpoint); else console.log(JSON.stringify({ erreur: 'web-push', status: st ?? 'reseau' })) }
    }))
    for (const m of morts) await fetch(`${url}/rest/v1/saisie_push?endpoint=eq.${encodeURIComponent(m)}`, { method: 'DELETE', headers: H }).catch(() => undefined)
  } catch { console.log(JSON.stringify({ erreur: 'web-push-cles' })) }
  return n
}

/** 09/12/2026 : notification des téléphones de la SAISIE (abonnements « saisie » et « tous ») : pastille de couleur dans le titre
 *  (l'iPhone ignore l'icône), icône /notif/<type>.png, adresse qui ouvre exactement ce dont on parle. */
export async function pousserSaisie(env: (k: string) => string, url: string, H: Record<string, string>, n: NotifSaisie, ttl = 86400): Promise<number> {
  const jeton = env('SAISIE_TOKEN')
  if (!jeton) return 0
  return envoyerPush(env, url, H, 'origine=in.(saisie,tous)', { title: n.titre, body: n.corps, icon: n.icon, url: `/saisie/${jeton}/${n.page}`, tag: n.tag }, ttl)
}

/** Notification groupée du bureau, sans dossier (26/11/2026).
 *  09/12/2026 : `crm` (adresse dans le CRM) → les ordinateurs / téléphones du CRM (origine « crm ») reçoivent l'ANCIEN texte, inchangé ;
 *  `saisie` → les téléphones de la saisie reçoivent la NOUVELLE notification (aucune si absente). `page` n'est plus utilisé. */
export async function pousserBureau(env: (k: string) => string, url: string, H: Record<string, string>, o: { titre: string; corps: string; page?: string; tag: string; crm?: string; saisie?: NotifSaisie | null }): Promise<number> {
  let n = 0
  // 09/12/2026 : le CRM (le gérant) ne gère pas les leads → plus AUCUNE notification de lead côté CRM (la saisie garde les siennes)
  if (o.crm && !o.crm.startsWith('/crm/leads')) n += await envoyerPush(env, url, H, 'origine=eq.crm', { title: o.titre, body: o.corps, url: o.crm, tag: o.tag }, 86400)
  if (o.saisie) n += await pousserSaisie(env, url, H, o.saisie)
  return n
}

// 09/12/2026 : relancesLeads, alertesPosesSuspendues et alertesRappelsLeads ne notifient plus QUE le CRM (pousserBureau sans `saisie`).
/** Leads de pub pas encore ouverts (26/11/2026) : notification à 5, 15, 30 et 60 min après leur arrivée, puis toutes les 30 min.
 *  « Ouvert » = quelqu'un a appuyé sur Appeler, Créer le dossier, Pas de réponse ou Pas intéressé. Appelé chaque minute (fonction rappels).
 *  02/12/2026 : horaires (voir horaires-leads.ts) : journée normale ; soirée (20-22 h) selon l'habitude de rappeler le soir ;
 *  nuit (22-8 h) : AUCUNE notification ; à 8 h, un résumé détaillé des leads de la nuit (heure de chaque demande) à rappeler en priorité,
 *  puis relances normales (attente comptée depuis 8 h). */
export async function relancesLeads(env: (k: string) => string, url: string, H: Record<string, string>, now = new Date()): Promise<number> {
  const f = fenetre(now)
  const r = await fetch(`${url}/rest/v1/leads?kind=eq.client&source=not.in.(%22Rappel%20manuel%22,%22Retour%20terrain%20du%20technicien%22)&ouvert_at=is.null&dossier_id=is.null&do_not_contact=eq.false&statut=eq.Nouveau&relance_n=lt.12&created_at=gt.${encodeURIComponent(new Date(now.getTime() - 36 * 3600_000).toISOString())}&select=id,created_at,relance_n,relance_at,contact_prenom,contact_nom,telephone,email,plaque,source&limit=50`, { headers: H })
  if (!r.ok) return 0
  type L = { id: string; created_at: string; relance_n: number; relance_at: string | null; contact_prenom: string | null; contact_nom: string | null; telephone: string | null; email: string | null; plaque: string | null; source: string | null }
  const leads = (await r.json()) as L[]
  const qui = (l: L) => [l.contact_prenom, l.contact_nom].filter(Boolean).join(' ') || l.telephone || l.email || l.plaque || 'Un contact'
  const src = (l: L) => (l.source || 'pub').replace(/^LeadGold\s*·\s*/, '')

  // ===== Nuit (22 h – 8 h) : RIEN. Personne ne rappelle la nuit : aucune notification. =====
  if (f === 'nuit') return 0

  // ===== 8 h : UN résumé détaillé des leads arrivés hier soir / cette nuit, pas encore rappelés, « à rappeler en priorité » =====
  if (f === 'jour') {
    const veille = leads.filter((l) => l.relance_n === 0 && avantCeMatin(new Date(l.created_at), now))
    if (veille.length) {
      const h = await fetch(`${url}/rest/v1/rpc/portal_hit`, { method: 'POST', headers: H, body: JSON.stringify({ p_bucket: 'leads-matin', p_limit: 1, p_window_s: 14 * 3600 }) })
      if (h.ok && (await h.json()) === true) {
        await fetch(`${url}/rest/v1/leads?id=in.(${veille.map((l) => l.id).join(',')})&relance_n=eq.0`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ relance_n: 1, relance_at: now.toISOString() }) })
        const tri = [...veille].sort((a, b) => a.created_at.localeCompare(b.created_at))
        const lignes = tri.slice(0, 8).map((l) => `• ${heureFr(new Date(l.created_at))} : ${qui(l)} (${src(l)})`)
        if (tri.length > 8) lignes.push(`• et ${tri.length - 8} autre(s)`)
        await pousserBureau(env, url, H, { titre: `☀️ ${tri.length} lead${tri.length > 1 ? 's' : ''} de la nuit à rappeler en priorité`, corps: lignes.join('\n'), page: '?v=leads', tag: 'leads-matin', crm: '/crm/leads' }).catch(() => 0)
        return tri.length
      }
    }
  }

  // ===== Soirée : le bureau rappelle-t-il le soir ? =====
  let soirSansRelance = false
  if (f === 'soiree') {
    const hist = await fetch(`${url}/rest/v1/leads?kind=eq.client&source=not.in.(%22Rappel%20manuel%22,%22Retour%20terrain%20du%20technicien%22)&created_at=gt.${encodeURIComponent(new Date(now.getTime() - 30 * 86400_000).toISOString())}&select=created_at,ouvert_at&limit=1000`, { headers: H })
    soirSansRelance = !rappelleLeSoir(hist.ok ? ((await hist.json()) as { created_at: string; ouvert_at: string | null }[]) : []).oui
  }

  // 28/11/2026 : 5 min, 15 min, 30 min, 1 h, puis toutes les 30 min tant que personne n'a appelé
  const DELAI = [5, 15, 30, 60, 90, 120, 150, 180, 240, 300, 360, 420], ECART = [0, 10, 15, 30, 30, 30, 30, 30, 60, 60, 60, 60]
  let n = 0
  for (const l of leads) {
    const cree = new Date(l.created_at), nuit = horsHeures(cree)
    const age = (now.getTime() - debutAttente(cree).getTime()) / 60_000   // un lead de la nuit compte depuis 8 h
    if (age < 0) continue
    // relance_at posé la nuit = « annoncé dans le résumé » : ne bloque pas la 1re relance du matin
    const depuis = l.relance_at && !(nuit && l.relance_n === 0) ? (now.getTime() - new Date(l.relance_at).getTime()) / 60_000 : Infinity
    if (age < DELAI[l.relance_n]! || depuis < ECART[l.relance_n]!) continue
    if (soirSansRelance && l.relance_n >= 1) continue   // le soir, sans habitude de rappeler : une seule annonce
    const ok = await fetch(`${url}/rest/v1/leads?id=eq.${l.id}&relance_n=eq.${l.relance_n}&ouvert_at=is.null`, { method: 'PATCH', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify({ relance_n: l.relance_n + 1, relance_at: now.toISOString() }) })
    if (!ok.ok || !((await ok.json()) as unknown[]).length) continue   // déjà fait par un autre passage
    const attente = age < 60 ? `${Math.round(age)} min` : `${Math.floor(age / 60)} h ${Math.round(age % 60)}`
    const veille = avantCeMatin(cree, now)   // demande d'hier soir ou de cette nuit, pas encore rappelée
    const [titre, corps] = veille && !nuit ? [`☀️ Lead d’hier soir à rappeler · ${src(l)}`, `${qui(l)} a fait une demande hier à ${heureFr(cree)} et n’a pas été rappelé. Rappelez-le ce matin.`]
      : nuit && l.relance_n === 0 ? [`☀️ Lead de la nuit à rappeler · ${src(l)}`, `${qui(l)} a fait une demande cette nuit à ${heureFr(cree)}. Rappelez-le ce matin.`]
      : soirSansRelance ? [`🌆 Nouveau lead ce soir · ${src(l)}`, `${qui(l)} vient de faire une demande (${heureFr(cree)}). À rappeler ce soir si possible, sinon demain matin.`]
      : nuit ? [`🚨 Lead de la nuit toujours pas appelé · ${src(l)}`, `${qui(l)} (demande cette nuit à ${heureFr(cree)}) attend depuis 8 h. Appelez-le.`]
      : l.relance_n === 0 ? [`⚠️ Lead pas appelé · ${src(l)}`, `${qui(l)} attend depuis 5 min. Appelez tout de suite !`]
      : l.relance_n === 1 ? [`🚨 15 min sans appel · ${src(l)}`, `${qui(l)} attend depuis 15 min : il est peut-être déjà parti ailleurs. Appelez maintenant.`]
      : [`🚨 Toujours pas appelé · ${src(l)}`, `${qui(l)} attend depuis ${attente}. Il risque d’aller chez un concurrent : appelez-le.`]
    await pousserBureau(env, url, H, { titre, corps, page: '?v=leads', tag: `lead-${l.id}`, crm: '/crm/leads' }).catch(() => 0)
    n++
  }
  return n
}

/** Relances du bureau toutes les 2 heures (26/11/2026) : dossiers avec avis d’impôt + attestation pas encore envoyés à Réseau Glace,
 *  clients acceptés par l'assurance pas encore appelés pour fixer l'intervention, leads de pub pas encore appelés.
 *  Une ligne « À traiter » par dossier dans la cloche (l'ancienne est remplacée) + UNE notification qui résume tout. */
export async function relancesBureau(env: (k: string) => string, url: string, H: Record<string, string>): Promise<{ dossiers: number; leads: number } | null> {
  if (fenetre(new Date()) === 'nuit') return null   // 02/12/2026 : pas de résumé « à traiter » la nuit (22 h – 8 h)
  const h = await fetch(`${url}/rest/v1/rpc/portal_hit`, { method: 'POST', headers: H, body: JSON.stringify({ p_bucket: 'saisie-relance-2h', p_limit: 1, p_window_s: 7080 }) })
  if (!h.ok || (await h.json()) !== true) return null
  const [r, l] = await Promise.all([
    fetch(`${url}/rest/v1/rpc/saisie_a_relancer`, { method: 'POST', headers: H, body: '{}' }),
    fetch(`${url}/rest/v1/leads?kind=eq.client&dossier_id=is.null&do_not_contact=eq.false&statut=eq.Nouveau&source=neq.Saisie%20manuelle&created_at=lt.${encodeURIComponent(new Date(Date.now() - 2 * 3600_000).toISOString())}&select=id&limit=500`, { headers: H }),
  ])
  const liste = r.ok ? ((await r.json()) as { dossier_id: string; quoi: 'rg_a_envoyer' | 'a_appeler'; numero: string | null; client: string | null }[]) : []
  const leads = l.ok ? ((await l.json()) as { id: string }[]).length : 0
  if (!liste.length && !leads) return { dossiers: 0, leads: 0 }
  const TEXTE = { rg_a_envoyer: 'Avis d’impôt et attestation reçues : dossier à envoyer à Réseau Glace.', a_appeler: 'Accepté par l’assurance : appeler le client pour fixer l’intervention.' }
  for (const x of liste) {
    await fetch(`${url}/rest/v1/saisie_alertes?dossier_id=eq.${x.dossier_id}&type=eq.suivi&vu_at=is.null`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ vu_at: new Date().toISOString() }) }).catch(() => undefined)
    await fetch(`${url}/rest/v1/saisie_alertes`, { method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ dossier_id: x.dossier_id, type: 'suivi', texte: TEXTE[x.quoi] }) }).catch(() => undefined)
  }
  const rg = liste.filter((x) => x.quoi === 'rg_a_envoyer').length, ap = liste.length - rg
  const lignes = [rg ? `📄 ${rg} dossier${rg > 1 ? 's' : ''} à envoyer à Réseau Glace` : '', ap ? `📞 ${ap} client${ap > 1 ? 's' : ''} accepté${ap > 1 ? 's' : ''} à appeler pour l’intervention` : '', leads ? `📣 ${leads} lead${leads > 1 ? 's' : ''} pas encore appelé${leads > 1 ? 's' : ''}` : ''].filter(Boolean)
  const total = liste.length + leads
  // 09/12/2026 : plus de notification « ⏰ N choses à traiter » (ni saisie ni CRM : sans `crm` ni `saisie`, pousserBureau n'envoie rien)
  await pousserBureau(env, url, H, { titre: `⏰ ${total} chose${total > 1 ? 's' : ''} à traiter`, corps: lignes.join('\n'), page: liste.length ? '?v=dossiers&f=a_traiter' : '?v=leads', tag: 'relance-2h' })
  return { dossiers: liste.length, leads }
}

// 09/12/2026 : « État du jour » supprimé (remplacé par « ⚪ N clients : documents pas reçus » à 9 h, notifs-saisie.ts).

/** Notification d'essai (bouton « Envoyer une notification test » de l'app) : vers tous les téléphones abonnés et l'adresse d'alerte */
export async function alerteTest(env: (k: string) => string, url: string, H: Record<string, string>): Promise<{ telephones: number; push: number; email: boolean; detail: string }> {
  const jeton = env('SAISIE_TOKEN'), cles = env('VAPID_KEYS'), sender = env('BREVO_SENDER_EMAIL'), bkey = env('BREVO_API_KEY'), base = env('PORTAL_BASE_URL').replace(/\/+$/, '')
  const [s, rg] = await Promise.all([fetch(`${url}/rest/v1/saisie_push?select=endpoint,p256dh,auth&origine=in.(saisie,tous)&limit=200`, { headers: H }), fetch(`${url}/rest/v1/saisie_reglage?select=alerte_email&limit=1`, { headers: H })])
  const abos = s.ok ? ((await s.json()) as { endpoint: string; p256dh: string; auth: string }[]) : []
  const dest = rg.ok ? ((await rg.json()) as { alerte_email: string | null }[])[0]?.alerte_email ?? '' : ''
  let push = 0, detail = !s.ok ? 'base non prête (SQL 80)' : !cles ? 'clés absentes' : !abos.length ? 'aucun téléphone abonné' : ''
  if (cles && abos.length) {
    try {
      const serveur = await webpush.ApplicationServer.new({ contactInformation: `mailto:${sender || 'contact@express-parebrise.fr'}`, vapidKeys: await webpush.importVapidKeys(lireCles(cles), { extractable: false }) })
      const contenu = JSON.stringify({ title: 'Eco Habitat', body: 'Notification test : tout fonctionne ✓', url: `/saisie/${jeton}/`, tag: 'test' })
      await Promise.all(abos.map(async (x) => {
        try { await serveur.subscribe({ endpoint: x.endpoint, keys: { p256dh: x.p256dh, auth: x.auth } }).pushTextMessage(contenu, { ttl: 600, urgency: webpush.Urgency.High }); push++ }
        catch (e) { const st = (e as { response?: Response }).response?.status; detail = `refus du service de notification (${st ?? 'réseau'})`
          if (st === 404 || st === 410 || x.endpoint.includes('/TEST-a-supprimer-')) await fetch(`${url}/rest/v1/saisie_push?endpoint=eq.${encodeURIComponent(x.endpoint)}`, { method: 'DELETE', headers: H }).catch(() => undefined)
          console.log(JSON.stringify({ erreur: 'web-push-test', status: st ?? 'reseau' })) }
      }))
    } catch { detail = 'clés illisibles' }
  }
  let email = false
  if (dest && bkey && sender) {
    const m = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': bkey, 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: { name: env('BREVO_SENDER_NAME') || 'Eco Habitat', email: sender }, to: [{ email: dest }], subject: 'Alerte test · Eco Habitat',
        htmlContent: emailLayout({ baseUrl: base, title: 'Alerte test', preheader: 'Les alertes par e-mail fonctionnent', body: '<p style="margin:0;font-size:16px">Les alertes par e-mail fonctionnent ✓</p>' }),
        textContent: 'Les alertes par e-mail fonctionnent.', tags: ['alerte-saisie-test'] }) }).catch(() => null)
    email = !!m?.ok
  }
  return { telephones: abos.length, push, email, detail }
}

/** Circonstances manquantes (02/12/2026, demande du propriétaire) : dossiers « Attente documents » ou « À envoyer à Réseau Glace »
 *  dont les circonstances ne sont pas écrites (moins d'une vraie phrase) → toutes les 2 heures, une notification à la saisie
 *  « les circonstances n'ont pas été écrites, c'est très important » + une ligne « À faire » par dossier. Jamais la nuit (22 h – 8 h).
 *  Appelé par relance-lien (toutes les 10 minutes), freiné à une fois toutes les 2 heures. */
export const CIRC_TEXTE = 'Circonstances pas écrites (ou trop vagues) : écrivez les vraies circonstances du sinistre, c’est très important.'
export const circonstancesManquent = (t: string | null | undefined) => !circonstancesOk(t)   // vides OU pas de vraies circonstances
export async function relancesCirconstances(env: (k: string) => string, url: string, H: Record<string, string>, now = new Date()): Promise<number | null> {
  if (fenetre(now) === 'nuit') return null
  const r = await fetch(`${url}/rest/v1/dossiers?etape_bureau=in.(attente_documents,attente_verif_rg)&purged_at=is.null&select=id,numero,client_prenom,client_nom,contexte_sinistre&limit=500`, { headers: H })
  if (!r.ok) return null
  const liste = ((await r.json()) as { id: string; numero: string | null; client_prenom: string | null; client_nom: string | null; contexte_sinistre: string | null }[])
    .filter((d) => circonstancesManquent(d.contexte_sinistre))
  if (!liste.length) return 0
  const h = await fetch(`${url}/rest/v1/rpc/portal_hit`, { method: 'POST', headers: H, body: JSON.stringify({ p_bucket: 'saisie-circonstances-2h', p_limit: 1, p_window_s: 7080 }) })
  if (!h.ok || (await h.json()) !== true) return null
  for (const d of liste) {
    await fetch(`${url}/rest/v1/saisie_alertes?dossier_id=eq.${d.id}&type=eq.relance&vu_at=is.null&texte=eq.${encodeURIComponent(CIRC_TEXTE)}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ vu_at: now.toISOString() }) }).catch(() => undefined)
    await fetch(`${url}/rest/v1/saisie_alertes`, { method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ dossier_id: d.id, type: 'relance', texte: CIRC_TEXTE }) }).catch(() => undefined)
  }
  const nom = (d: (typeof liste)[number]) => [d.client_prenom, d.client_nom].filter(Boolean).join(' ') || 'Client'
  const un = liste.length === 1 ? liste[0]! : null
  // 09/12/2026 : plus de notification des circonstances (sans `crm` ni `saisie`, pousserBureau n'envoie rien) ; les lignes « À faire » restent
  await pousserBureau(env, url, H, {
    titre: un ? `✍️ Circonstances à écrire : ${nom(un)}` : `✍️ ${liste.length} dossiers sans circonstances`,
    corps: un ? `Les circonstances n’ont pas été écrites${un.numero ? ` (${un.numero})` : ''}. Veuillez écrire les circonstances, c’est très important.`
      : `Les circonstances n’ont pas été écrites pour : ${liste.slice(0, 6).map((d) => `${nom(d)}${d.numero ? ` (${d.numero})` : ''}`).join(', ')}${liste.length > 6 ? '…' : ''}. Veuillez les écrire, c’est très important.`,
    page: un ? `?v=fiche&id=${un.id}` : '?v=dossiers', tag: 'circonstances-2h',
  })
  return liste.length
}

// ===== 02/12/2026 : pose prévue mais suspendue =====
// Une pose suspendue n'envoie RIEN au client (sa date d'intervention est vidée). Le bureau, lui, est prévenu : la veille de la date
// qui était prévue (et le matin même si rien n'a bougé), une notification « prévue demain mais suspendue : qu'est-ce qu'on fait ? ».
// Une seule alerte par dossier et par jour (pose_suspendue_alerte = date du jour), jamais la nuit.
export async function alertesPosesSuspendues(env: (k: string) => string, url: string, H: Record<string, string>, now = new Date()): Promise<number | null> {
  if (fenetre(now) === 'nuit') return null
  const jour = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(d)
  const auj = jour(now), demain = jour(new Date(now.getTime() + 86400_000))
  const r = await fetch(`${url}/rest/v1/dossiers?pose_suspendue_at=not.is.null&purged_at=is.null&pose_suspendue_date=in.(${auj},${demain})&select=id,numero,client_prenom,client_nom,pose_suspendue_date,pose_suspendue_heure,pose_suspendue_raison,pose_suspendue_note,pose_suspendue_alerte&limit=100`, { headers: H })
  if (!r.ok) return null
  type S = { id: string; numero: string | null; client_prenom: string | null; client_nom: string | null; pose_suspendue_date: string; pose_suspendue_heure: string | null; pose_suspendue_raison: string | null; pose_suspendue_note: string | null; pose_suspendue_alerte: string | null }
  let n = 0
  for (const d of (await r.json()) as S[]) {
    if (d.pose_suspendue_alerte === auj) continue
    // réservation d'abord (une seule alerte même si deux passages se croisent)
    const pr = await fetch(`${url}/rest/v1/dossiers?id=eq.${d.id}&or=(pose_suspendue_alerte.is.null,pose_suspendue_alerte.neq.${auj})`, { method: 'PATCH', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify({ pose_suspendue_alerte: auj }) })
    if (!pr.ok || !((await pr.json()) as unknown[]).length) continue
    const client = [d.client_prenom, d.client_nom].filter(Boolean).join(' ') || 'Client'
    const t = texteSuspendue({ client, numero: d.numero, quand: d.pose_suspendue_date.slice(0, 10) === auj ? 'aujourd’hui' : 'demain', heure: d.pose_suspendue_heure, raison: d.pose_suspendue_raison, note: d.pose_suspendue_note })
    await fetch(`${url}/rest/v1/saisie_alertes`, { method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ dossier_id: d.id, type: 'relance', texte: t.corps }) }).catch(() => undefined)
    await pousserBureau(env, url, H, { titre: t.titre, corps: t.corps, page: `?v=fiche&id=${d.id}`, tag: `suspendue-${d.id}`, crm: `/dossiers/${d.id}` }).catch(() => undefined)
    n++
  }
  return n
}

// ===== 02/12/2026 : lead « À rappeler » à une date et une heure choisies =====
// À l'heure prévue (tâche « rappels », chaque minute), le bureau reçoit « 📅 À rappeler maintenant : Nom ». Une seule fois par rendez-vous
// de rappel (changer l'heure en reprogramme un nouveau). Rappel manqué de plus de 6 h (serveur arrêté…) : on ne le sort pas.
export async function alertesRappelsLeads(env: (k: string) => string, url: string, H: Record<string, string>, now = new Date()): Promise<number> {
  const depuis = new Date(now.getTime() - 6 * 3600_000).toISOString()
  const r = await fetch(`${url}/rest/v1/leads?kind=eq.client&etat=eq.rappeler&dossier_id=is.null&do_not_contact=eq.false&next_callback_at=lte.${now.toISOString()}&next_callback_at=gte.${depuis}&select=id,contact_prenom,contact_nom,telephone,vehicule,dommage,next_callback_at&limit=50`, { headers: H })
  if (!r.ok) return 0
  let n = 0
  for (const l of (await r.json()) as { id: string; contact_prenom: string | null; contact_nom: string | null; telephone: string | null; vehicule: string | null; dommage: string | null; next_callback_at: string }[]) {
    const h = await fetch(`${url}/rest/v1/rpc/portal_hit`, { method: 'POST', headers: H, body: JSON.stringify({ p_bucket: `lead-rappel:${l.id}:${l.next_callback_at}`, p_limit: 1, p_window_s: 7 * 86400 }) })
    if (!h.ok || (await h.json()) !== true) continue
    const nom = [l.contact_prenom, l.contact_nom].filter(Boolean).join(' ') || l.telephone || 'Lead'
    await pousserBureau(env, url, H, {
      titre: `📅 À rappeler maintenant : ${nom}`,
      corps: `Rappel prévu à ${heureFr(new Date(l.next_callback_at))}${l.telephone ? ` · ${l.telephone}` : ''}${l.vehicule ? ` · ${l.vehicule}` : ''}${l.dommage ? ` · ${l.dommage}` : ''}`,
      page: '?v=leads', tag: `lead-rappel-${l.id}`, crm: '/crm/leads',
    }).catch(() => 0)
    n++
  }
  return n
}
