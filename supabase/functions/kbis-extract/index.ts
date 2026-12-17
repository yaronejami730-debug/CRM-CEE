// « Lire le Kbis » à la création d'un partenaire technicien : le CRM envoie la photo ou le PDF du Kbis, l'IA (OpenAI) le lit et renvoie
// société, SIRET, adresse et dirigeant pour pré-remplir le formulaire. Le Kbis n'est ni stocké ni journalisé. Réservé au personnel (is_staff).
// Secrets : OPENAI_API_KEY, OPENAI_MODEL (facultatif). Limite : 30 lectures par heure et par utilisateur.
import { parseResponse } from '../client-portal/extract.ts'
import { MESSAGE_ECHEC, lireErreurOpenAI, raisonEchec } from '../doc-extract/lib.ts'
import { buildKbisRequest, nettoyerKbis, parseKbisRequest } from './lib.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Max-Age': '86400', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Cache-Control': 'no-store', 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), anon = env('SUPABASE_ANON_KEY'), svc = env('SUPABASE_SERVICE_ROLE_KEY'), key = env('OPENAI_API_KEY')
  if (!url || !anon || !svc) return json(503, { error: 'Fonction non configurée.' })
  if (!key) return json(503, { error: 'La lecture automatique n’est pas configurée (clé OpenAI absente).' })
  const auth = req.headers.get('authorization') ?? ''
  if (!/^Bearer\s+\S+$/.test(auth)) return json(401, { error: 'Non connecté.' })
  const user = { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' }
  const staff = await fetch(`${url}/rest/v1/rpc/is_staff`, { method: 'POST', headers: user, body: '{}' })
  if (!staff.ok || (await staff.json()) !== true) return json(403, { error: 'Accès refusé.' })
  const me = await fetch(`${url}/auth/v1/user`, { headers: user }).then((r) => r.ok ? r.json() : null).catch(() => null) as { id?: string } | null
  const hit = await fetch(`${url}/rest/v1/rpc/portal_hit`, { method: 'POST', headers: { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_bucket: `ai-kbis:${me?.id ?? 'x'}`, p_limit: 30, p_window_s: 3600 }) })
  if (hit.ok && (await hit.json()) === false) return json(429, { error: 'Trop de lectures. Réessaie dans une heure.' })

  const q = parseKbisRequest(await req.text())
  if (!q.ok) return json(400, { error: q.error })
  const o = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(buildKbisRequest(env('OPENAI_MODEL') || 'gpt-6.1-terra', q.mime, q.b64)) })
  if (!o.ok) {
    const raison = raisonEchec(o.status, await lireErreurOpenAI(o, env('OPENAI_MODEL') || 'gpt-6.1-terra'))
    console.log(JSON.stringify({ erreur: 'openai-kbis', status: o.status, raison }))
    return json(200, { ok: false, message: MESSAGE_ECHEC[raison] })
  }
  const k = nettoyerKbis(parseResponse(await o.json()))
  if (!k) return json(200, { ok: false, message: 'Le Kbis n’a pas pu être lu (photo trop floue ou document non reconnu).' })
  return json(200, { ok: true, kbis: k })
})
