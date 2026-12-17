// Relance « préparation de votre dossier » (e-mail 2) des demandes de rappel de la landing page.
// Appelée toutes les 5 minutes par pg_cron (pg_net) avec l'en-tête x-followup-secret = LEAD_FOLLOWUP_SECRET ; sans lui, rien ne se passe.
// Clé de service uniquement (jamais appelée par le navigateur).
// Déroulé : lead_followup_claim réserve atomiquement les leads échus (prep_mail_due_at <= now(), pas encore envoyé, e-mail présent, pas encore
// converti en dossier, statut encore ouvert, moins de LEAD_FOLLOWUP_MAX_ATTEMPTS essais, pas d'essai depuis moins de 10 min) ; puis, par lead :
// e-mail Brevo, lead_followup_result (succès : prep_mail_sent_at ; échec : erreur conservée, nouvel essai au passage suivant).
// Rien d'autre : ni dossier, ni lien, ni changement de statut du lead. ?dry=1 : liste les leads échus sans rien réserver ni envoyer.
// Journaux : identifiants de leads et compteurs seulement, jamais d'adresse e-mail.
import { brevoEmailPayload } from '../send-client-link/lib.ts'
import { buildLeadPrepEmail } from '../_shared/lead-followup.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const MAX_ATTEMPTS = 5, BATCH = 50

interface Claimed { id: string; email: string; prenom: string | null; assureur: string | null }

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), svc = env('SUPABASE_SERVICE_ROLE_KEY'), secret = env('LEAD_FOLLOWUP_SECRET')
  const base = env('PORTAL_BASE_URL'), bkey = env('BREVO_API_KEY'), sender = env('BREVO_SENDER_EMAIL')
  if (!url || !svc || !secret) return json(503, { error: 'Fonction non configurée.' })
  if (req.headers.get('x-followup-secret') !== secret) return json(401, { error: 'Non autorisé.' })
  const H = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
  const rpc = (fn: string, body: unknown) => fetch(`${url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: H, body: JSON.stringify(body) })

  if (new URL(req.url).searchParams.get('dry') === '1') {
    const r = await rpc('lead_followup_pending', { p_max_attempts: MAX_ATTEMPTS })
    return r.ok ? json(200, { dry: true, leads: await r.json() }) : json(502, { error: 'Lecture impossible.' })
  }
  if (!base || !bkey || !sender) return json(503, { error: 'Envoi non configuré (PORTAL_BASE_URL, BREVO_API_KEY, BREVO_SENDER_EMAIL).' })

  const c = await rpc('lead_followup_claim', { p_limit: BATCH, p_max_attempts: MAX_ATTEMPTS })
  if (!c.ok) return json(502, { error: 'Réservation impossible.' })
  const leads = (await c.json()) as Claimed[]

  let sent = 0, failed = 0
  for (const l of leads) {
    let ok = false, err = ''
    try {
      const mail = buildLeadPrepEmail({ prenom: l.prenom, assureur: l.assureur, baseUrl: base, at: new Date() })
      const m = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': bkey, 'Content-Type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ ...brevoEmailPayload({ senderName: env('BREVO_SENDER_NAME') || 'Eco Habitat', senderEmail: sender, to: l.email, toName: l.prenom, mail }), tags: ['lead-preparation'] }) })
      ok = m.ok; if (!ok) err = `brevo ${m.status}`
    } catch (e) { err = `${(e as Error).message}`.slice(0, 200) }
    // TODO SMS : sendSms({ to, text }) de _shared/lead-followup.ts n'est pas branché (aucun fournisseur) ; ne pas l'appeler avec de vraies données.
    const r = await rpc('lead_followup_result', { p_lead: l.id, p_ok: ok, p_error: ok ? null : err })
    if (!r.ok) console.log(JSON.stringify({ erreur: 'lead-followup-result', lead: l.id, status: r.status }))
    if (ok) sent++; else { failed++; console.log(JSON.stringify({ erreur: 'lead-followup-envoi', lead: l.id, detail: err })) }
  }
  console.log(JSON.stringify({ relance: leads.length, envoyes: sent, echecs: failed }))
  return json(200, { reserves: leads.length, envoyes: sent, echecs: failed })
})
