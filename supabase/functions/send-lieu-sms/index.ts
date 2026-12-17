// SMS du lieu de rendez-vous au client, envoyé SEULEMENT après validation de l'équipe (clic « Valider et envoyer » du dossier).
// Appelée par l'interne connecté (opérateur ou super administrateur). Le numéro est celui du dossier, jamais celui de la requête ; le texte vient de
// l'écran (relu par l'équipe), limité à 300 caractères, avec la mention STOP exigée par AllMySMS. Un seul envoi par dossier (réservation atomique).
// Secrets : ALLMYSMS_LOGIN, ALLMYSMS_API_KEY, ALLMYSMS_SENDER (voir _shared/sms.ts). Sans eux : rien n'est envoyé et le dossier n'est pas marqué.
// Aucune donnée personnelle dans les journaux.
import { sendAllMySms, smsConfig, STOP_MENTION } from '../_shared/sms.ts'
import { normalizePhone } from '../send-client-link/lib.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Max-Age': '86400', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), anon = env('SUPABASE_ANON_KEY'), svc = env('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !anon || !svc) return json(503, { error: 'Fonction non configurée.' })
  const auth = req.headers.get('authorization') ?? ''
  if (!/^Bearer\s+\S+$/.test(auth)) return json(401, { error: 'Non connecté.' })
  const user = { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' }
  const admin = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json', Prefer: 'return=representation' }

  let id = '', texte = ''
  try { const b = JSON.parse(await req.text().then((t) => (t.length > 3000 ? '' : t))) as { dossier_id?: unknown; texte?: unknown }; id = String(b.dossier_id ?? ''); texte = String(b.texte ?? '').replace(/\s+/g, ' ').trim() }
  catch { return json(400, { error: 'Requête invalide.' }) }
  if (!UUID.test(id)) return json(400, { error: 'Dossier invalide.' })
  if (texte.length < 10 || texte.length > 300) return json(400, { error: 'Le SMS doit faire de 10 à 300 caractères.' })

  // Interne seulement (opérateur ou super administrateur), vérifié par la base avec le jeton de l'appelant
  const st = await fetch(`${url}/rest/v1/rpc/is_staff`, { method: 'POST', headers: user, body: '{}' })
  if (!st.ok || (await st.json()) !== true) return json(403, { error: 'Accès refusé.' })
  // Avec le jeton de l'appelant : lecture du dossier sous RLS
  const dr = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}&select=client_telephone,sms_lieu_envoye_at`, { headers: user })
  if (!dr.ok) return json(dr.status === 401 ? 401 : 403, { error: 'Accès refusé.' })
  const d = ((await dr.json()) as { client_telephone: string | null; sms_lieu_envoye_at: string | null }[])[0]
  if (!d) return json(404, { error: 'Dossier introuvable.' })
  if (d.sms_lieu_envoye_at) return json(200, { sent: false, reason: 'deja_envoye' })
  const to = normalizePhone(d.client_telephone)
  if (!to) return json(400, { error: 'Numéro de téléphone du client invalide.' })
  const cfg = smsConfig(env)
  if (!cfg) return json(200, { sent: false, reason: 'sms_non_configure' })

  // Réservation atomique (un seul SMS même si deux clics), puis envoi ; échec = réservation levée
  const claim = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}&sms_lieu_envoye_at=is.null`, { method: 'PATCH', headers: admin, body: JSON.stringify({ sms_lieu_envoye_at: new Date().toISOString(), sms_lieu_texte: texte }) })
  if (!claim.ok) return json(502, { error: 'Réservation impossible.' })
  if (!((await claim.json()) as unknown[]).length) return json(200, { sent: false, reason: 'deja_envoye' })
  if (!(await sendAllMySms(cfg, to, `${texte} ${STOP_MENTION}`))) {
    await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: admin, body: JSON.stringify({ sms_lieu_envoye_at: null }) }).catch(() => undefined)
    console.log(JSON.stringify({ erreur: 'send-lieu-sms', dossier: id }))
    return json(502, { error: 'Le SMS n’a pas pu partir. Réessaie.' })
  }
  await fetch(`${url}/rest/v1/audit_log`, { method: 'POST', headers: admin, body: JSON.stringify({ dossier_id: id, user_id: null, action: 'sms_lieu_envoye', details: {} }) }).catch(() => undefined)
  return json(200, { sent: true })
})
