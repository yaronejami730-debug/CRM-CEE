// « Rédiger » les circonstances du sinistre : appelée par l'interne connecté (opérateur ou super administrateur) depuis le formulaire du dossier.
// Authentification comme client-reset : jeton vérifié via /auth/v1/user, is_staff() = true, dossier visible par RLS.
// Lit avec la clé de service UNIQUEMENT vitrage, date_sinistre, marque, modele (aucune donnée client), appelle OpenAI (store: false)
// et renvoie { phrase }. N'écrit rien en base : l'opérateur relit, modifie et enregistre lui-même. Limite : 60 appels / heure / utilisateur.
// Secrets : OPENAI_API_KEY (obligatoire), OPENAI_MODEL (facultatif). Journaux : codes d'erreur seulement.
import { buildRequest, cleanNotes, cleanTags, MAX_BODY_BYTES, parseResponse } from './lib.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Max-Age': '86400', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const INDISPO = { error: 'Rédaction indisponible' }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), anon = env('SUPABASE_ANON_KEY'), svc = env('SUPABASE_SERVICE_ROLE_KEY'), key = env('OPENAI_API_KEY')
  if (!url || !anon || !svc) return json(503, { error: 'Fonction non configurée.' })
  const auth = req.headers.get('authorization') ?? ''
  if (!/^Bearer\s+\S+$/.test(auth)) return json(401, { error: 'Non connecté.' })
  let body: { dossier_id?: string; tags?: unknown; notes?: unknown } = {}
  try { body = JSON.parse(await req.text().then((t) => (t.length > MAX_BODY_BYTES ? '' : t))) } catch { return json(400, { error: 'Requête invalide.' }) }
  const id = body.dossier_id ?? ''
  if (!UUID.test(id)) return json(400, { error: 'Dossier invalide.' })
  const tags = cleanTags(body.tags), notes = cleanNotes(body.notes)

  const user = { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' }
  const who = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: auth } })
  if (!who.ok) return json(401, { error: 'Session invalide.' })
  const caller = (await who.json()) as { id?: string }
  if (!caller.id) return json(401, { error: 'Session invalide.' })
  const st = await fetch(`${url}/rest/v1/rpc/is_staff`, { method: 'POST', headers: user, body: '{}' })
  if (!st.ok || (await st.json()) !== true) return json(403, { error: 'Réservé à l’équipe interne.' })
  // Le dossier doit être visible de l'appelant (RLS)
  const vis = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}&select=id`, { headers: user })
  if (!vis.ok || ((await vis.json()) as unknown[]).length !== 1) return json(404, { error: 'Dossier introuvable.' })
  if (!key) return json(503, INDISPO)

  const S = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
  const hit = await fetch(`${url}/rest/v1/rpc/portal_hit`, { method: 'POST', headers: S, body: JSON.stringify({ p_bucket: `ia-circ:${caller.id}`, p_limit: 60, p_window_s: 3600 }) })
  if (!hit.ok || (await hit.json()) !== true) return json(429, { error: 'Trop de rédactions. Réessayez dans quelques minutes.' })

  // Lecture minimale ; si la colonne vitrage n'est pas encore en base (migration 41 non appliquée), on lit sans elle
  type Row = { vitrage?: string | null; date_sinistre: string | null; marque: string | null; modele: string | null }
  let row: Row | null = null
  for (const cols of ['vitrage,date_sinistre,marque,modele', 'date_sinistre,marque,modele']) {
    const r = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}&select=${cols}`, { headers: S })
    if (r.ok) { row = ((await r.json()) as Row[])[0] ?? null; break }
  }
  if (!row) return json(404, { error: 'Dossier introuvable.' })

  try {
    const r = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(buildRequest(env('OPENAI_MODEL') || 'gpt-6.1-terra', { ...row, tags, notes })) })
    if (!r.ok) { console.log(JSON.stringify({ erreur: 'openai', status: r.status })); return json(503, INDISPO) }
    const phrase = parseResponse(await r.json())
    if (!phrase) return json(503, INDISPO)
    return json(200, { phrase })
  } catch { console.log(JSON.stringify({ erreur: 'circonstance' })); return json(503, INDISPO) }
})
