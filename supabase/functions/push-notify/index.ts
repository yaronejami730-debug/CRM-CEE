// Notification push au technicien / au calibreur quand le bureau lui envoie un dossier. Appelée par le navigateur du bureau (opérateur ou super
// administrateur connecté) juste après « Envoyer au technicien / au calibreur ». Les destinataires viennent de la base (push_recipients), jamais de
// l'appelant : on ne peut notifier que le technicien affecté ou le calibreur du dossier, et seulement si le dossier lui a bien été envoyé.
// Secrets : SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (fournis) ; EXPO_ACCESS_TOKEN (facultatif, notifications sécurisées Expo).
// Aucune donnée personnelle dans les journaux.
import { alerterLienSaisie } from '../_shared/alerte-saisie.ts'
import { BATCH, EXPO_PUSH_URL, buildMessages, chunk, delivered, destinatairesKind, expiredTokens, parseReq, type Info } from './lib.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Max-Age': '86400', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), anon = env('SUPABASE_ANON_KEY'), svc = env('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !anon || !svc) return json(503, { error: 'Fonction non configurée.' })
  const auth = req.headers.get('authorization') ?? ''
  if (!/^Bearer\s+\S+$/.test(auth)) return json(401, { error: 'Non connecté.' })

  let body: unknown
  try { body = JSON.parse(await req.text().then((t) => (t.length > 1000 ? '' : t))) } catch { return json(400, { error: 'Requête invalide.' }) }
  const p = parseReq(body)
  if (!p.ok) return json(400, { error: p.error })

  // 1) L'appelant est du personnel interne (la base le dit, avec son propre jeton)
  const staff = await fetch(`${url}/rest/v1/rpc/is_staff`, { method: 'POST', headers: { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' }, body: '{}' })
  if (!staff.ok) return json(staff.status === 401 ? 401 : 403, { error: 'Accès refusé.' })
  if ((await staff.json()) !== true) return json(403, { error: 'Accès refusé.' })

  const H = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
  // 2) Anti-répétition : 5 notifications par dossier et par type toutes les 10 minutes
  const hit = await fetch(`${url}/rest/v1/rpc/portal_hit`, { method: 'POST', headers: H, body: JSON.stringify({ p_bucket: `push:${p.dossier_id}:${p.kind}`, p_limit: 5, p_window_s: 600 }) })
  if (hit.ok && (await hit.json()) !== true) return json(429, { error: 'Trop de notifications pour ce dossier. Réessaie dans quelques minutes.' })

  // 2 bis) Message du bureau sur un dossier créé par le lien /saisie : notification Web Push à la web app du lien (SQL 80)
  // (24/11/2026) la notification de l'app des dossiers part de la base pour tout message (SQL 91) : plus ici
  const webApp = 0

  // 3) Destinataires et contenu, lus par la base
  const rr = await fetch(`${url}/rest/v1/rpc/push_recipients`, { method: 'POST', headers: H, body: JSON.stringify({ p_dossier: p.dossier_id, p_kind: destinatairesKind(p.kind, p.pour) }) })   // 10/12/2026 : seul le destinataire du message
  if (!rr.ok) return json(502, { error: 'Destinataires illisibles.' })
  const r = (await rr.json()) as (Info & { tokens: string[] }) | null
  if (!r) return json(200, { sent: 0, web_app: webApp, reason: 'dossier_non_envoye' })
  const messages = buildMessages(p.kind, p.dossier_id, r, r.tokens)
  if (!messages.length) return json(200, { sent: 0, web_app: webApp, reason: 'aucun_telephone' })   // la personne n'a pas (encore) installé l'application

  // 4) Envoi par l'API Expo ; les jetons périmés sont retirés
  const eh: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' }
  if (env('EXPO_ACCESS_TOKEN')) eh.Authorization = `Bearer ${env('EXPO_ACCESS_TOKEN')}`
  let ok = 0
  const dead: string[] = []
  for (const part of chunk(messages, BATCH)) {
    const x = await fetch(EXPO_PUSH_URL, { method: 'POST', headers: eh, body: JSON.stringify(part) }).catch(() => null)
    if (!x?.ok) { console.log(JSON.stringify({ erreur: 'expo-push', status: x?.status ?? 'reseau' })); continue }
    const tickets = ((await x.json()) as { data?: unknown[] }).data ?? []
    ok += delivered(tickets as never[]); dead.push(...expiredTokens(part, tickets as never[]))
  }
  if (dead.length) await fetch(`${url}/rest/v1/push_tokens?token=in.(${dead.map((t) => `"${t}"`).join(',')})`, { method: 'DELETE', headers: H }).catch(() => undefined)
  return json(200, { sent: ok, phones: messages.length, web_app: webApp })
})
