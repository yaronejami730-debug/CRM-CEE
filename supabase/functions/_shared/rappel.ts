// Rappels du client (24/11/2026, SQL 86) : programmation, annulation et envoi 15 minutes avant. Utilisé par la fonction « rappels »
// (CRM et tâche planifiée) et par « saisie-dossier » (lien /saisie). Un seul rappel à venir par dossier : en programmer un nouveau
// annule le précédent. E-mails par Brevo ; le bureau est prévenu dans la web app des dossiers (alerte « rappel »).
// Secrets : PORTAL_BASE_URL, BREVO_API_KEY, BREVO_SENDER_EMAIL, BREVO_SENDER_NAME (+ ceux de l'alerte : SAISIE_TOKEN, VAPID_KEYS).
import { mailConfirmation, mailRappel, quandFr, rappelUtile, type Mail } from './rappel-temps.ts'
import { alerterLienSaisie } from './alerte-saisie.ts'
import { notifRappelDossier } from './notifs-saisie.ts'

type Env = (k: string) => string
export interface Rappel { id: string; quand: string; cree_par_nom: string | null; confirmation_envoyee_at: string | null; confirmation_canal: string | null; rappel_envoye_at: string | null; annule_at: string | null; created_at: string }
const COLS = 'id,quand,cree_par_nom,confirmation_envoyee_at,confirmation_canal,rappel_envoye_at,annule_at,created_at'

async function envoyerMail(env: Env, to: string, nom: string | null, mail: Mail, tag: string): Promise<boolean> {
  const key = env('BREVO_API_KEY'), sender = env('BREVO_SENDER_EMAIL')
  if (!key || !sender) return false
  try {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': key, 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: { name: env('BREVO_SENDER_NAME') || 'Eco Habitat', email: sender }, to: [nom ? { email: to, name: nom } : { email: to }],
        subject: mail.subject, htmlContent: mail.html, textContent: mail.text, tags: [tag] }) })
    if (!r.ok) console.log(JSON.stringify({ erreur: 'rappel-brevo', status: r.status }))
    return r.ok
  } catch { return false }
}

/** Rappels à venir (et les 5 derniers passés) d'un dossier */
export async function listerRappels(url: string, H: Record<string, string>, dossierId: string): Promise<Rappel[]> {
  const r = await fetch(`${url}/rest/v1/rappels?dossier_id=eq.${dossierId}&annule_at=is.null&select=${COLS}&order=quand.desc&limit=6`, { headers: H })
  return r.ok ? ((await r.json()) as Rappel[]) : []
}

/** Programme un rappel : annule celui qui était prévu, enregistre, envoie la confirmation au client tout de suite. */
// 12/12/2026 : prevenir = false → rappel interne : rien n'est envoyé au client (ni confirmation ni e-mail 15 min avant), seul le bureau est prévenu
export async function programmerRappel(env: Env, url: string, H: Record<string, string>, o: { dossierId: string; quand: Date; source: 'crm' | 'saisie'; parId: string | null; parNom: string; prevenir?: boolean }):
  Promise<{ ok: true; rappel: Rappel; email: boolean; sansEmail: boolean; silencieux: boolean } | { ok: false; error: string; status: number }> {
  const prevenir = o.prevenir !== false
  const d = await fetch(`${url}/rest/v1/dossiers?id=eq.${o.dossierId}&purged_at=is.null&select=numero,client_prenom,client_nom,client_email,client_telephone`, { headers: H })
  const dos = d.ok ? ((await d.json()) as { numero: string | null; client_prenom: string | null; client_nom: string | null; client_email: string | null; client_telephone: string | null }[])[0] : undefined
  if (!dos) return { ok: false, error: 'Dossier introuvable.', status: 404 }
  const maintenant = new Date()
  // le rappel précédent encore à venir est remplacé
  await fetch(`${url}/rest/v1/rappels?dossier_id=eq.${o.dossierId}&annule_at=is.null&quand=gt.${maintenant.toISOString()}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ annule_at: maintenant.toISOString() }) })
  const ins = await fetch(`${url}/rest/v1/rappels?select=${COLS}`, { method: 'POST', headers: { ...H, Prefer: 'return=representation' },
    body: JSON.stringify({ dossier_id: o.dossierId, quand: o.quand.toISOString(), source: o.source, cree_par: o.parId, cree_par_nom: o.parNom.slice(0, 120),
      // programmé à moins de 20 minutes : la confirmation suffit, pas d'e-mail « dans 15 minutes »
      rappel_envoye_at: prevenir && rappelUtile(o.quand, maintenant) ? null : maintenant.toISOString() }) })
  if (!ins.ok) { console.log(JSON.stringify({ erreur: 'rappel-insert', status: ins.status })); return { ok: false, error: 'Les rappels ne sont pas encore activés (mise à jour de la base à faire).', status: 503 } }
  let rappel = ((await ins.json()) as Rappel[])[0]!
  const email = (dos.client_email ?? '').trim()
  let envoye = false
  if (email && prevenir) {
    const base = env('PORTAL_BASE_URL').replace(/\/+$/, '')
    envoye = await envoyerMail(env, email, dos.client_prenom, mailConfirmation({ prenom: dos.client_prenom, quand: o.quand, telephone: dos.client_telephone, numero: dos.numero, baseUrl: base }), 'rappel-confirmation')
    const u = await fetch(`${url}/rest/v1/rappels?id=eq.${rappel.id}&select=${COLS}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=representation' },
      body: JSON.stringify({ confirmation_envoyee_at: envoye ? new Date().toISOString() : null, confirmation_canal: envoye ? 'email' : 'echec' }) })
    if (u.ok) rappel = ((await u.json()) as Rappel[])[0] ?? rappel
  }
  return { ok: true, rappel, email: envoye, sansEmail: !email, silencieux: !prevenir }
}

/** 12/12/2026 : rappel d'un lead (pas de dossier) avec « Prévenir le client » : e-mail de confirmation seulement (pas d'e-mail 15 min avant). */
export async function confirmerRappelLead(env: Env, o: { email: string | null; prenom: string | null; telephone: string | null; quand: Date }): Promise<{ email: boolean; sansEmail: boolean }> {
  const email = (o.email ?? '').trim()
  if (!email) return { email: false, sansEmail: true }
  const base = env('PORTAL_BASE_URL').replace(/\/+$/, '')
  return { email: await envoyerMail(env, email, o.prenom, mailConfirmation({ prenom: o.prenom, quand: o.quand, telephone: o.telephone, baseUrl: base, sansRappelAvant: true }), 'rappel-lead-confirmation'), sansEmail: false }
}

export async function annulerRappel(url: string, H: Record<string, string>, dossierId: string, rappelId: string): Promise<boolean> {
  const r = await fetch(`${url}/rest/v1/rappels?id=eq.${rappelId}&dossier_id=eq.${dossierId}&annule_at=is.null`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ annule_at: new Date().toISOString() }) })
  return r.ok
}

/** Tâche planifiée (chaque minute) : 15 minutes avant, e-mail au client et alerte au bureau (web app des dossiers) */
export async function rappelsDus(env: Env, url: string, H: Record<string, string>): Promise<{ clients: number; bureau: number }> {
  const r = await fetch(`${url}/rest/v1/rpc/rappels_dus`, { method: 'POST', headers: H, body: '{}' })
  if (!r.ok) return { clients: 0, bureau: 0 }
  const dus = (await r.json()) as { id: string; dossier_id: string; quand: string; client_du: boolean; bureau_du: boolean; prenom: string | null; email: string | null; telephone: string | null; numero: string | null }[]
  const base = env('PORTAL_BASE_URL').replace(/\/+$/, '')
  let clients = 0, bureau = 0
  for (const x of dus) {
    const quand = new Date(x.quand), patch: Record<string, string> = {}
    // on marque AVANT d'envoyer : jamais deux e-mails, même si l'envoi suivant échoue
    if (x.client_du) patch.rappel_envoye_at = new Date().toISOString()
    if (x.bureau_du) patch.bureau_prevenu_at = new Date().toISOString()
    const m = await fetch(`${url}/rest/v1/rappels?id=eq.${x.id}&annule_at=is.null`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify(patch) })
    if (!m.ok) continue
    if (x.client_du && x.email?.trim() && await envoyerMail(env, x.email.trim(), x.prenom, mailRappel({ prenom: x.prenom, quand, telephone: x.telephone, numero: x.numero, baseUrl: base }), 'rappel-15min')) clients++
    if (x.bureau_du) {
      await alerterLienSaisie(env, url, H, x.dossier_id, 'rappel', `À rappeler ${quandFr(quand, new Date())}${x.telephone ? ` au ${x.telephone}` : ''}.`).catch(() => undefined)
      await notifRappelDossier(env, url, H, { rappelId: x.id, dossierId: x.dossier_id, quand }).catch(() => 0)   // 09/12/2026 : 🟢 Rappel client (saisie)
      bureau++
    }
  }
  return { clients, bureau }
}
