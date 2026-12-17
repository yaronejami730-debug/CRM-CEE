// Rappels du client (24/11/2026, SQL 86).
//  • POST { action: 'creer', dossier, quand } / { action: 'annuler', dossier, rappel } : personnel connecté du CRM (jeton vérifié ici).
//    Créer : le client reçoit tout de suite un e-mail de confirmation (« nous vous appellerons le … à … »).
//  • POST { action: 'tick' } avec l'en-tête x-rappels-secret : tâche planifiée chaque minute (SQL 86). 15 minutes avant l'appel,
//    e-mail au client et alerte au bureau dans la web app des dossiers. Notifie aussi les changements d'étape et de statut (SQL 90).
//  • POST { action: 'changements' } (même secret) : appelé tout de suite par le déclencheur de la base à chaque changement.
// Secrets : PORTAL_BASE_URL, BREVO_API_KEY, BREVO_SENDER_EMAIL, BREVO_SENDER_NAME, SAISIE_TOKEN, VAPID_KEYS. Aucune donnée personnelle dans les journaux.
import { annulerRappel, programmerRappel, rappelsDus } from '../_shared/rappel.ts'
import { validerQuand } from '../_shared/rappel-temps.ts'
import { notifierChangements } from '../_shared/changements.ts'
import { alertesRappelsLeads, relancesLeads } from '../_shared/alerte-saisie.ts'
import { notifsSaisieTick } from '../_shared/notifs-saisie.ts'
import { majDepenses } from '../_shared/pub-depenses.ts'
import { clotureAuto } from '../_shared/cloture-auto.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Max-Age': '86400', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const egal = (a: string, b: string) => { if (a.length !== b.length) return false; let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0 }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), anon = env('SUPABASE_ANON_KEY'), svc = env('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !anon || !svc) return json(503, { error: 'Fonction non configurée.' })
  const H = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
  let body: { action?: string; dossier?: string; quand?: string; rappel?: string; prevenir?: boolean }
  try { body = JSON.parse(await req.text().then((t) => (t.length > 2000 ? '' : t))) } catch { return json(400, { error: 'Requête invalide.' }) }

  try {
    if (body.action === 'tick' || body.action === 'changements') {
      const recu = req.headers.get('x-rappels-secret') ?? ''
      const rg = await fetch(`${url}/rest/v1/rappels_reglage?select=secret&limit=1`, { headers: H })
      const secret = rg.ok ? ((await rg.json()) as { secret: string }[])[0]?.secret ?? '' : ''
      if (!secret || !recu || !egal(recu, secret)) return json(401, { error: 'Accès refusé.' })
      // changements d'étape ou de statut → notification dans l'app des dossiers (SQL 90) ; « tick » : rattrapage chaque minute
      const changements = await notifierChangements(env, url, H).catch(() => 0)
      if (body.action === 'changements') return json(200, { ok: true, changements })
      const r = await rappelsDus(env, url, H)
      // leads de pub pas encore ouverts : notification à 5, 15, 30, 60 min (de 8 h à 22 h)
      // demandes LeadGold : récupérées toutes les 10 secondes par la tâche « leadgold-tirer » (SQL 126), plus ici
      await relancesLeads(env, url, H).catch(() => 0)
      await alertesRappelsLeads(env, url, H).catch(() => 0)   // 02/12/2026 : leads « À rappeler » à l'heure choisie
      // 09/12/2026 : les 2 fonctions ci-dessus ne notifient plus que le CRM ; la saisie a ses propres notifications (pas appelé, rappel 15 min avant,
      // résumé de 9 h, photos manquantes, intervention demain à 18 h)
      await notifsSaisieTick(env, url, H).catch(() => 0)
      // dépenses Meta / Google Ads (SQL 121) : une fois par heure
      await majDepenses(env, url, H).catch((e) => console.log(JSON.stringify({ pub: 'exception', e: String(e).slice(0, 120) })))
      // 30/11/2026 : intervention passée depuis 3 jours, toujours avant « Posé » → « Posé » (toutes les 30 min)
      await clotureAuto(url, H).catch(() => 0)
      // calibrages (SQL 95) : rapport à demander 15 min après l'heure prévue, alerte si personne ne l'a prise en 2 h
      await fetch(`${url}/functions/v1/technicien`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-rappels-secret': recu }, body: '{}' }).catch(() => undefined)
      if (r.clients || r.bureau || changements) console.log(JSON.stringify({ rappels: r, changements }))
      return json(200, { ok: true, ...r, changements })
    }

    if (body.action !== 'creer' && body.action !== 'annuler') return json(400, { error: 'Requête invalide.' })
    const auth = req.headers.get('authorization') ?? ''
    if (!/^Bearer\s+\S+$/.test(auth)) return json(401, { error: 'Non connecté.' })
    if (!UUID.test(body.dossier ?? '')) return json(400, { error: 'Requête invalide.' })
    const moi = { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' }
    const [u, st, dr] = await Promise.all([
      fetch(`${url}/auth/v1/user`, { headers: moi }),
      fetch(`${url}/rest/v1/rpc/is_staff`, { method: 'POST', headers: moi, body: '{}' }),
      fetch(`${url}/rest/v1/dossiers?id=eq.${body.dossier}&select=id`, { headers: moi }),   // droits de la base (RLS)
    ])
    const user = u.ok ? ((await u.json()) as { id?: string }) : {}
    if (!user.id || !st.ok || (await st.json()) !== true) return json(403, { error: 'Accès refusé.' })
    if (!dr.ok || ((await dr.json()) as unknown[]).length === 0) return json(404, { error: 'Dossier introuvable.' })

    if (body.action === 'annuler') {
      if (!UUID.test(body.rappel ?? '')) return json(400, { error: 'Requête invalide.' })
      return (await annulerRappel(url, H, body.dossier!, body.rappel!)) ? json(200, { ok: true }) : json(502, { error: 'Annulation impossible. Réessayez.' })
    }
    const e = validerQuand(body.quand)
    if (e) return json(400, { error: e })
    const p = await fetch(`${url}/rest/v1/profiles?id=eq.${user.id}&select=nom`, { headers: H })
    const nom = p.ok ? ((await p.json()) as { nom: string | null }[])[0]?.nom ?? 'Équipe' : 'Équipe'
    const r = await programmerRappel(env, url, H, { dossierId: body.dossier!, quand: new Date(body.quand!), source: 'crm', parId: user.id, parNom: nom || 'Équipe', prevenir: body.prevenir !== false })
    return r.ok ? json(200, r) : json(r.status, { error: r.error })
  } catch {
    console.log(JSON.stringify({ erreur: 'rappels' }))
    return json(500, { error: 'Une erreur est survenue. Réessayez.' })
  }
})
