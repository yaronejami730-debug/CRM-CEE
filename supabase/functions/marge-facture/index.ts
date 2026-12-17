// Onglet Marge du CRM (30/11/2026) : « Importer la facture assurance » → l'IA (OpenAI) lit les montants de la facture (HT, TVA, TTC,
// lignes, franchise) et les rend au CRM, qui les affiche pour vérification avant calcul. Rien n'est enregistré ici, le fichier n'est pas gardé.
// Réservé à l'administrateur (comme l'onglet Marge), sur un dossier qu'il voit. Secrets : OPENAI_API_KEY, OPENAI_MODEL (facultatif).
import { parseResponse } from '../client-portal/extract.ts'
import { MESSAGE_ECHEC, lireErreurOpenAI, raisonEchec } from '../doc-extract/lib.ts'
import { controles, lireCorps, requete, type Facture } from './lib.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Max-Age': '86400', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Cache-Control': 'no-store', 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), anon = env('SUPABASE_ANON_KEY'), key = env('OPENAI_API_KEY')
  if (!url || !anon) return json(503, { error: 'Fonction non configurée.' })
  if (!key) return json(503, { error: 'La lecture automatique n’est pas configurée (clé OpenAI absente).' })
  const auth = req.headers.get('authorization') ?? ''
  if (!/^Bearer\s+\S+$/.test(auth)) return json(401, { error: 'Non connecté.' })
  const user = { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' }
  const q = lireCorps(await req.text())
  if (!q.ok) return json(400, { error: 'Fichier invalide (PDF ou photo, 8 Mo maximum).' })
  const admin = await fetch(`${url}/rest/v1/rpc/is_admin`, { method: 'POST', headers: user, body: '{}' })
  if (!admin.ok || (await admin.json()) !== true) return json(403, { error: 'Accès refusé.' })
  const d = await fetch(`${url}/rest/v1/dossiers?id=eq.${q.dossier}&select=id`, { headers: user })
  if (!d.ok || !((await d.json()) as unknown[]).length) return json(404, { error: 'Dossier introuvable.' })

  const o = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(requete(env('OPENAI_MODEL') || 'gpt-6.1-terra', q.mime, q.b64)) })
  if (!o.ok) {
    const raison = raisonEchec(o.status, await lireErreurOpenAI(o, env('OPENAI_MODEL') || 'gpt-6.1-terra'))
    console.log(JSON.stringify({ erreur: 'openai', status: o.status, raison }))
    return json(200, { ok: false, message: MESSAGE_ECHEC[raison] })
  }
  const f = parseResponse(await o.json()) as Facture | null
  if (!f || !Array.isArray(f.lignes)) return json(200, { ok: false, message: 'Facture illisible : saisissez les montants à la main.' })
  return json(200, { ok: true, facture: f, controles: controles(f) })
})
